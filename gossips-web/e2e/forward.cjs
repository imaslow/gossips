/**
 * E2E-сценарий пересылки сообщений (итерация 15).
 *
 *  - правый клик по сообщению → «Переслать» → диалог выбора целевого чата;
 *  - выбранный диалог получает сообщение с атрибуцией автора (плашка
 *    «автор: срез текста», конверт цитаты внутри E2E-тела);
 *  - пересланное сообщение расшифровывается у получателя целевого диалога;
 *  - текущий чат в списке целей пересылки отсутствует.
 *
 * Запуск: npm run test:e2e:forward (из gossips-web).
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

async function send(page, text) {
  await page.getByPlaceholder("Сообщение…").fill(text);
  await page.getByRole("button", { name: "Отправить" }).click();
  await page.getByText(text).first().waitFor({ timeout: 8000 });
}

async function newDialogWith(page, username) {
  await page.getByRole("button", { name: "Новый диалог" }).click();
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByRole("button", { name: "Начать диалог" }).click();
  await page.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
}

(async () => {
  const RUN = Date.now();
  const A = `fa-${RUN}`, B = `fb-${RUN}`, C = `fc-${RUN}`;
  const MSG = `секретные сведения ${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const ctxC = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();
  const pc = await ctxC.newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);
  await registerViaUi(pc, C);

  // у A два диалога: с B (источник) и с C (цель)
  await newDialogWith(pa, B);
  await send(pa, MSG);
  await newDialogWith(pa, C);

  // возвращаемся к диалогу с B и пересылаем сообщение
  await pa.locator("aside").getByText(B, { exact: true }).first().click();
  await pa.locator("p.break-words", { hasText: MSG }).first().click({ button: "right" });
  await pa.getByRole("menuitem", { name: "Переслать сообщение" }).click();

  // диалог выбора цели: текущий чат (с B) не предлагается
  const forwardDialog = pa.getByRole("dialog");
  await forwardDialog.waitFor({ timeout: 5000 });
  check(
    "пересылка: текущий чат не в списке целей",
    (await forwardDialog.getByText(B, { exact: true }).count()) === 0,
  );
  await forwardDialog.getByText(C, { exact: true }).first().click();

  // у A в диалоге с C — пересланное сообщение с атрибуцией
  await pa.locator("aside").getByText(C, { exact: true }).first().click();
  const forwardedAtA = pa.locator("p.break-words", { hasText: MSG }).first();
  check(
    "пересылка: сообщение видно у отправителя в целевом чате",
    await forwardedAtA.waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );
  const bubbleAtA = forwardedAtA.locator("xpath=ancestor::div[contains(@class,'rounded-2xl')]");
  check(
    "пересылка: плашка атрибуции («Вы» — автор сам отправитель)",
    (await bubbleAtA.getByText("Вы", { exact: true }).count()) > 0,
  );

  // у C сообщение пришло и расшифровалось с атрибуцией
  await pc.locator("aside").getByText(A, { exact: true }).first().click();
  const forwardedAtC = pc.locator("p.break-words", { hasText: MSG }).first();
  check(
    "пересылка: получатель расшифровал сообщение",
    await forwardedAtC.waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );
  const bubbleAtC = forwardedAtC.locator("xpath=ancestor::div[contains(@class,'rounded-2xl')]");
  check(
    "пересылка: плашка атрибуции с автором у получателя",
    (await bubbleAtC.getByText(A, { exact: true }).count()) > 0,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
