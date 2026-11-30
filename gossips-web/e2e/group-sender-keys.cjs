/**
 * Сценарный тест группового конверта v=6 (Sender Keys для групп).
 *
 * Покрывает:
 *  - первое групповое сообщение доставляет sender key всем устройствам (dist);
 *  - мульти-девайс: B со 2-го устройства отвечает — его ключ доезжает до 1-го
 *    устройства через dist в том же сообщении;
 *  - вступление нового участника ротирует sender key отправителя — новичок
 *    читает следующее сообщение;
 *  - после перезагрузки страницы история расшифровывается из IndexedDB
 *    (корни цепочек персистентны).
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:group-sender-keys (из gossips-web).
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
  const A = `sa-${RUN}`, B = `sb-${RUN}`, C = `sc-${RUN}`, D = `sd-${RUN}`;
  const GROUP = `sgroup-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ca = await browser.newContext();
  const cb1 = await browser.newContext();
  const cc = await browser.newContext();
  const cd = await browser.newContext();
  const pa = await ca.newPage();
  const pb1 = await cb1.newPage();
  const pc = await cc.newPage();
  const pd = await cd.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb1, B);
  await registerViaUi(pc, C);
  await registerViaUi(pd, D);

  // B входит со ВТОРОГО устройства до создания группы
  const cb2 = await browser.newContext();
  const pb2 = await cb2.newPage();
  await loginViaUi(pb2, B);

  // A добавляет всех в контакты и создаёт группу с B и C
  await addContact(pa, B);
  await addContact(pa, C);
  await addContact(pa, D);
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByRole("tab", { name: "Группа" }).click();
  await pa.getByLabel("Название группы").fill(GROUP);
  await pa.getByLabel(`Выбрать ${B}`).check();
  await pa.getByLabel(`Выбрать ${C}`).check();
  await pa.getByRole("button", { name: "Создать группу" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await pa.waitForTimeout(1000);

  // Первое сообщение A доставляет его sender key всем устройствам через dist
  await send(pa, "sk-msg-1");
  check("B устройство 1 расшифровало", await receive(pb1, GROUP, "sk-msg-1"));
  check("B устройство 2 расшифровало", await receive(pb2, GROUP, "sk-msg-1"));
  check("C расшифровал", await receive(pc, GROUP, "sk-msg-1"));

  // B со 2-го устройства отвечает — его ключ через dist доезжает до 1-го устройства
  await send(pb2, "sk-msg-2");
  check("A расшифровал ответ B", await receive(pa, GROUP, "sk-msg-2"));
  check("C расшифровал ответ B", await receive(pc, GROUP, "sk-msg-2"));
  check("B устройство 1 прочитало ответ со 2-го устройства", await receive(pb1, GROUP, "sk-msg-2"));

  // Вступление D меняет состав — sender key A ротируется, dist идёт заново
  await pa.getByRole("button", { name: "Участники группы" }).click();
  await pa.getByLabel("Кого добавить").selectOption(D);
  await pa.getByRole("button", { name: "Добавить в группу" }).click();
  await pa.waitForTimeout(1000);
  await pa.keyboard.press("Escape");
  await send(pa, "sk-msg-3");
  check("новичок D расшифровал после ротации ключа", await receive(pd, GROUP, "sk-msg-3"));
  check("B устройство 1 расшифровал после ротации", await receive(pb1, GROUP, "sk-msg-3"));

  // Перезагрузка страницы — история читается из IndexedDB (корни персистентны)
  await pc.reload({ waitUntil: "networkidle" });
  await pc.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await pc.waitForTimeout(1500);
  check("C после перезагрузки читает историю из IDB", await receive(pc, GROUP, "sk-msg-3"));

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
