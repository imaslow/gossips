/**
 * Лидерская вкладка: мессенджер работает только в одной вкладке.
 *
 * Сценарий:
 *  - регистрация в первой вкладке, открытие второй -> заглушка «уже открыт»;
 *  - закрытие первой -> вторая автоматически становится лидером (мессенджер);
 *  - WebSocket/crypto живут только у лидера: отправка из подхваченной вкладки работает.
 *
 * Запуск: npm run test:e2e:tab-leader (из gossips-web).
 */
const { chromium } = require("playwright-core");

const BASE = "http://localhost:7100";
let failures = 0;

function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failures++;
}

function skip(name) {
  console.log(`SKIP ${name}`);
}

async function registerViaUi(page, u) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Регистрация" }).click();
  await page.locator("#register-username").fill(u);
  await page.locator("#register-password").fill("pass-12345");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(2000);
}

(async () => {
  const RUN = Date.now();
  const A = `tl-a-${RUN}`, B = `tl-b-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctx = await browser.newContext();

  // Первая вкладка — лидер
  const p1 = await ctx.newPage();
  await registerViaUi(p1, A);

  // Вторая вкладка (тот же контекст => тот же localStorage/IndexedDB) — follower
  const p2 = await ctx.newPage();
  await p2.goto(BASE, { waitUntil: "networkidle" });
  const busyVisible = await p2.getByText("Мессенджер уже открыт в другой вкладке")
    .waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  check("вторая вкладка видит заглушку", busyVisible);
  const messengerHidden = await p2.getByRole("button", { name: "Новый диалог" }).count();
  check("во второй вкладке мессенджер не запущен", messengerHidden === 0);

  // Закрываем лидера: heartbeat молчит -> follower подхватывает лок автоматически
  await p1.close();
  const promoted = await p2.getByRole("button", { name: "Новый диалог" })
    .waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check("после закрытия лидера вторая вкладка подхватила мессенджер", promoted);

  // Подхваченная вкладка полноценно работает: регистрация собеседника и диалог
  const pB = await (await browser.newContext()).newPage();
  await registerViaUi(pB, B);
  await p2.getByRole("button", { name: "Новый диалог" }).click();
  await p2.getByLabel("Имя пользователя").fill(B);
  await p2.getByRole("button", { name: "Начать диалог" }).click();
  await p2.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await p2.getByPlaceholder("Сообщение…").fill("tl-hello");
  await p2.getByRole("button", { name: "Отправить" }).click();
  const delivered = await pB.getByText("tl-hello").first()
    .waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  check("отправка из подхваченной вкладки работает", delivered);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
