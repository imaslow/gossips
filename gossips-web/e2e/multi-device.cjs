/**
 * Сценарный тест мульти-девайса (pair-конверт v=3).
 *
 * Покрывает:
 *  - собеседник с двумя устройствами: сообщение расшифровывается на ОБОИХ;
 *  - сообщение, отправленное со второго устройства, читается и на первом
 *    (свои копии зашиваются на всю свою связку);
 *  - отзыв устройства: отозванное больше не расшифровывает, второе — по-прежнему.
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:multi-device (из gossips-web).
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
  await page.waitForTimeout(1500); // публикация/обновление ключа устройства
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
  const A = `ma-${RUN}`, B = `mb-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  // A и первое устройство B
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

  // в связке B два устройства
  await pb2.getByRole("button", { name: "Мои устройства" }).click();
  await pb2.getByText("Мои устройства").first().waitFor({ timeout: 10000 });
  await pb2.waitForTimeout(500);
  check("в связке B два устройства", (await pb2.getByTestId("device-entry").count()) === 2);
  await pb2.keyboard.press("Escape");

  // A шлёт сообщение — оно зашито под оба устройства B
  await send(pa, "md-msg-1");
  check("B устройство 1 расшифровало", await receive(pb1, A, "md-msg-1"));
  check("B устройство 2 расшифровало", await receive(pb2, A, "md-msg-1"));

  // B со второго устройства отвечает — своя копия зашита на всю связку B
  await send(pb2, "md-msg-2");
  check("A расшифровал ответ", await receive(pa, B, "md-msg-2"));
  check("B устройство 1 прочитало ответ со 2-го устройства", await receive(pb1, A, "md-msg-2"));

  // B отзывает первое устройство — оно перестаёт расшифровывать, второе продолжает
  await pb2.getByRole("button", { name: "Мои устройства" }).click();
  await pb2.getByTestId("revoke-device").click();
  await pb2.waitForTimeout(1000);
  await pb2.keyboard.press("Escape");

  await send(pa, "md-msg-3");
  check("B устройство 2 расшифровало после отзыва", await receive(pb2, A, "md-msg-3"));
  const stale = await pb1.getByText(/Не удалось расшифровать/).first()
    .waitFor({ timeout: 12000 }).then(() => true).catch(() => false);
  check("отозванное устройство B видит заглушку", stale);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
