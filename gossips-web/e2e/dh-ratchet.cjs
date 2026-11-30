/**
 * Сценарный тест личного конверта v=7 (Double Ratchet, DH-ротация корня).
 *
 * Покрывает:
 *  - v7-init: первое сообщение открывает сессию на обоих устройствах собеседника;
 *  - первый ответ пира ротирует корень на стороне инициатора;
 *  - несколько сообщений подряд от пира до ответа (цепочка вперёд);
 *  - чтение истории задом наперёд (страница новее первой): пропуски по
 *    индексу закрываются skipped-окном, все сообщения читаются;
 *  - ответ инициатора после ротации читается на всех устройствах пира;
 *  - после перезагрузки страницы история расшифровывается из IndexedDB.
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:dh-ratchet (из gossips-web).
 */
const { chromium } = require("playwright-core");

let failures = 0;
const check = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) failures++; };

const BASE = process.env.GOSSIPS_URL ?? "http://localhost:7100";

async function registerViaUi(page, u) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Регистрация" }).click();
  await page.locator("#register-username").fill(u);
  await page.locator("#register-password").fill("pass-12345");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(2000); // публикация ключа
}

async function loginViaUi(page, u) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Вход" }).click();
  await page.locator("#login-username").fill(u);
  await page.locator("#login-password").fill("pass-12345");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
}

async function openDialog(sender, peerName) {
  await sender.getByRole("button", { name: "Новый диалог" }).click();
  await sender.getByLabel("Имя пользователя").fill(peerName);
  await sender.getByRole("button", { name: "Начать диалог" }).click();
  await sender.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
}

async function send(sender, text) {
  await sender.getByPlaceholder("Сообщение…").fill(text);
  await sender.getByRole("button", { name: "Отправить" }).click();
  await sender.getByText(text).first().waitFor({ timeout: 8000 });
}

/** Открывает диалог с fromSidebarName у получателя и ждёт текст сообщения. */
async function receive(receiver, fromSidebarName, text) {
  await receiver.locator("aside").getByText(fromSidebarName, { exact: true }).first()
    .waitFor({ timeout: 10000 });
  await receiver.locator("aside").getByText(fromSidebarName, { exact: true }).first().click();
  return receiver.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
}

(async () => {
  const RUN = Date.now();
  const A = `ra-${RUN}`, B = `rb-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ca = await browser.newContext();
  const cb1 = await browser.newContext();
  const pa = await ca.newPage();
  const pb1 = await cb1.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb1, B);

  await openDialog(pa, B);
  await pa.waitForTimeout(1000);

  // B входит со ВТОРОГО устройства (чистый профиль)
  const cb2 = await browser.newContext();
  const pb2 = await cb2.newPage();
  await loginViaUi(pb2, B);

  // A шлёт v7-init — сессия открывается на обоих устройствах B
  await send(pa, "dh-msg-1");
  check("B устройство 1 расшифровало init", await receive(pb1, A, "dh-msg-1"));
  check("B устройство 2 расшифровало init", await receive(pb2, A, "dh-msg-1"));

  // B отвечает — у A первый ratchet пира
  await send(pb1, "dh-resp-1");
  check("A расшифровал первый ответ (ratchet пира)", await receive(pa, B, "dh-resp-1"));

  // A «уходит офлайн»: страница закрыта, live-доставки не будет — следующие
  // сообщения догоняются только из истории
  await pa.goto("about:blank");
  await send(pb1, "dh-resp-2");
  await send(pb1, "dh-resp-3");

  // A возвращается: страница истории приходит новее первой — индексы читаются
  // в обратном порядке, пропуск закрывается skipped-окном
  await pa.goto(BASE, { waitUntil: "networkidle" });
  await pa.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await pa.waitForTimeout(1500);
  check("A прочитал историю задом наперёд (resp-3)", await receive(pa, B, "dh-resp-3"));
  check("A прочитал resp-2 из skipped", await receive(pa, B, "dh-resp-2"));
  check("A перечитал resp-1 после возвращения", await receive(pa, B, "dh-resp-1"));

  // A отвечает после ротации своего корня — оба устройства B читают
  await send(pa, "dh-msg-2");
  check("B устройство 1 расшифровал ответ после ротации", await receive(pb1, A, "dh-msg-2"));
  check("B устройство 2 расшифровал ответ после ротации", await receive(pb2, A, "dh-msg-2"));

  // Перезагрузка у B: сессия и цепочки персистентны в IndexedDB
  await pb1.reload({ waitUntil: "networkidle" });
  await pb1.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await pb1.waitForTimeout(1500);
  check("B после перезагрузки читает историю из IDB", await receive(pb1, A, "dh-msg-2"));

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
