/**
 * E2E-сценарий присутствия «в сети / был(а) …» (итерация 22).
 *
 *  - оба онлайн — в шапке чата у собеседника «в сети»;
 *  - контекст собеседника закрыт целиком — «был(а) <время>»;
 *  - собеседник вернулся (новый контекст, вход) — снова «в сети».
 *
 * Запуск: npm run test:e2e:presence (из gossips-web).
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
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(2000); // публикация ключа
}

async function loginViaUi(page, u) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Вход" }).click();
  await page.locator("#login-username").fill(u);
  await page.locator("#login-password").fill("pass-12345");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(2000); // публикация ключа
}

(async () => {
  const RUN = Date.now();
  const A = `pa-${RUN}`, B = `pb-${RUN}`;
  const MSG = `presence ${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ctxA = await browser.newContext();
  const pa = await ctxA.newPage();
  await registerViaUi(pa, A);

  const ctxB = await browser.newContext();
  let pb = await ctxB.newPage();
  await registerViaUi(pb, B);

  // A открывает диалог с B и шлёт сообщение
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 30000 });
  await pa.getByPlaceholder("Сообщение…").fill(MSG);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(MSG).first().waitFor({ timeout: 8000 });

  // B онлайн — в шапке чата у A «в сети»
  check(
    "presence: собеседник онлайн — «в сети» в шапке",
    await pa.getByText(`@${B} · в сети`).first()
      .waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  // B ушёл офлайн целиком — «был(а) <время>»
  await ctxB.close();
  check(
    "presence: собеседник офлайн — «был(а) …» в шапке",
    await pa.getByText(new RegExp(`@${B} · был\\(а\\) `)).first()
      .waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  // B вернулся — снова «в сети»
  const ctxB2 = await browser.newContext();
  pb = await ctxB2.newPage();
  await loginViaUi(pb, B);
  check(
    "presence: собеседник вернулся — снова «в сети»",
    await pa.getByText(`@${B} · в сети`).first()
      .waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
