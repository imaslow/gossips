/**
 * E2E-сценарий «печатает…» в списке диалогов (итерация 17).
 *
 *  - собеседник печатает в неоткрытом диалоге — под именем в сайдбаре
 *    «печатает…» вместо превью сообщения;
 *  - после отправки подпись снова превью;
 *  - если печатать перестали — «печатает…» гаснет по таймауту.
 *
 * Запуск: npm run test:e2e:typing-sidebar (из gossips-web).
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

(async () => {
  const RUN = Date.now();
  const A = `ta-${RUN}`, B = `tb-${RUN}`;
  const MSG = `привет ${RUN}`;
  const NEXT = `дописал ${RUN}`;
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
  await pa.getByPlaceholder("Сообщение…").fill(MSG);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(MSG).first().waitFor({ timeout: 8000 });

  // у B диалог закрыт, превью — текст сообщения
  await pb.locator("aside").getByText(MSG, { exact: false }).first().waitFor({ timeout: 10000 });

  // A печатает (не отправляя) — у B под именем «печатает…»
  await pa.getByPlaceholder("Сообщение…").click();
  await pa.getByPlaceholder("Сообщение…").pressSequentially("x", { delay: 120 });
  check(
    "печатает: индикатор в сайдбаре у получателя",
    await pb.locator("aside").getByText("печатает…").first()
      .waitFor({ timeout: 8000 }).then(() => true).catch(() => false),
  );

  // отправили — индикатор сменился превью нового сообщения
  await pa.getByPlaceholder("Сообщение…").fill(NEXT);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(NEXT).first().waitFor({ timeout: 8000 });
  await pb.locator("aside").getByText(NEXT, { exact: false }).first().waitFor({ timeout: 10000 });
  check(
    "печатает: после отправки подпись снова превью",
    (await pb.locator("aside").getByText("печатает…").count()) === 0,
  );

  // перестали печатать — индикатор гаснет по таймауту (~3.5 с)
  await pa.getByPlaceholder("Сообщение…").pressSequentially("y", { delay: 120 });
  await pb.locator("aside").getByText("печатает…").first().waitFor({ timeout: 8000 });
  await pa.getByPlaceholder("Сообщение…").fill("");
  await pb.waitForTimeout(4200);
  check(
    "печатает: индикатор гаснет по таймауту",
    (await pb.locator("aside").getByText("печатает…").count()) === 0,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
