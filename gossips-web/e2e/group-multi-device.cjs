/**
 * Сценарный тест группового конверта v=3 (мульти-девайс в группе).
 *
 * Покрывает:
 *  - участник с двумя устройствами: групповое сообщение расшифровывается на ОБОИХ
 *    (сеансовый ключ зашит на каждое устройство каждого участника);
 *  - ответ со второго устройства читается на первом (своя копия под всю связку);
 *  - одиночное устройство третьего участника читает оба сообщения.
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:group-multi-device (из gossips-web).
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

async function addContact(page, u) {
  await page.getByRole("button", { name: "Контакты" }).click();
  await page.getByPlaceholder("Добавить по имени…").fill(u);
  await page.getByRole("button", { name: "Добавить контакт" }).click();
  await page.locator("aside").getByText(u, { exact: true }).first().waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Чаты" }).click();
}

async function send(sender, text) {
  await sender.getByPlaceholder("Сообщение…").fill(text);
  await sender.getByRole("button", { name: "Отправить" }).click();
  await sender.getByText(text).first().waitFor({ timeout: 8000 });
}

/** Открывает диалог по имени в сайдбаре и ждёт текст сообщения. */
async function receive(receiver, sidebarName, text) {
  await receiver.locator("aside").getByText(sidebarName, { exact: true }).first()
    .waitFor({ timeout: 10000 });
  await receiver.locator("aside").getByText(sidebarName, { exact: true }).first().click();
  return receiver.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
}

(async () => {
  const RUN = Date.now();
  const A = `ga-${RUN}`, B = `gb-${RUN}`, C = `gc-${RUN}`;
  const GROUP = `group-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ca = await browser.newContext();
  const cb1 = await browser.newContext();
  const cc = await browser.newContext();
  const pa = await ca.newPage();
  const pb1 = await cb1.newPage();
  const pc = await cc.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb1, B);
  await registerViaUi(pc, C);

  // B входит со ВТОРОГО устройства до создания группы
  const cb2 = await browser.newContext();
  const pb2 = await cb2.newPage();
  await loginViaUi(pb2, B);

  // A добавляет B и C в контакты и создаёт группу
  await addContact(pa, B);
  await addContact(pa, C);
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByRole("tab", { name: "Группа" }).click();
  await pa.getByLabel("Название группы").fill(GROUP);
  await pa.getByLabel(`Выбрать ${B}`).check();
  await pa.getByLabel(`Выбрать ${C}`).check();
  await pa.getByRole("button", { name: "Создать группу" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await pa.waitForTimeout(1000);

  // A шлёт в группу — каждое устройство каждого участника расшифровывает
  await send(pa, "grp-msg-1");
  check("B устройство 1 расшифровало групповое", await receive(pb1, GROUP, "grp-msg-1"));
  check("B устройство 2 расшифровало групповое", await receive(pb2, GROUP, "grp-msg-1"));
  check("C расшифровал групповое", await receive(pc, GROUP, "grp-msg-1"));

  // B со второго устройства отвечает — первое устройство тоже читает
  await send(pb2, "grp-msg-2");
  check("A расшифровал ответ", await receive(pa, GROUP, "grp-msg-2"));
  check("C расшифровал ответ", await receive(pc, GROUP, "grp-msg-2"));
  check("B устройство 1 прочитало ответ со 2-го устройства", await receive(pb1, GROUP, "grp-msg-2"));

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
