/**
 * E2E-сценарий сигналов непрочитанного (итерация 16).
 *
 *  - сообщение в закрытый диалог: заголовок вкладки — «(1) Gossips»,
 *    favicon — с красным бейджем;
 *  - открытие диалога сбрасывает счётчик: заголовок снова «Gossips»,
 *    favicon — базовая иконка без бейджа;
 *  - два сообщения — счётчик «(2)».
 *
 * Запуск: npm run test:e2e:unread-badge (из gossips-web).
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

(async () => {
  const RUN = Date.now();
  const A = `ua-${RUN}`, B = `ub-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await send(pa, `первое ${RUN}`);

  // у B диалог закрыт — счётчик в заголовке и бейдж на favicon
  await pb.waitForTimeout(1500); // WS-доставка и пересчёт сводок
  check(
    "бейдж: заголовок вкладки «(1) Gossips»",
    (await pb.title()).includes("(1)"),
  );
  const faviconWithBadge = await pb.locator('link[rel="icon"]').getAttribute("href");
  check(
    "бейдж: favicon с красным кружком",
    faviconWithBadge !== null && faviconWithBadge.includes("e5484d"),
  );

  // второе сообщение — счётчик растёт
  await send(pa, `второе ${RUN}`);
  await pb.waitForTimeout(1500);
  check(
    "бейдж: после второго сообщения «(2)»",
    (await pb.title()).includes("(2)"),
  );

  // открытие диалога всё сбрасывает
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.waitForTimeout(1500);
  check(
    "бейдж: после открытия заголовок без счётчика",
    !(await pb.title()).includes("("),
  );
  const faviconPlain = await pb.locator('link[rel="icon"]').getAttribute("href");
  check(
    "бейдж: favicon без бейджа после прочтения",
    faviconPlain !== null && !faviconPlain.includes("e5484d"),
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
