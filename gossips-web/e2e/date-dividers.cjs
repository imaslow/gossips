/**
 * E2E-сценарий дата-разделителей в ленте (итерация 18).
 *
 *  - первое сообщение в свежем диалоге — над ним разделитель «Сегодня»;
 *  - разделитель виден у отправителя и у получателя;
 *  - всегда ровно один разделитель на день (не дублируется между сообщениями).
 *
 * Запуск: npm run test:e2e:date-dividers (из gossips-web).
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
  const A = `da-${RUN}`, B = `db-${RUN}`;
  const MSG = `сообщение дня ${RUN}`;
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

  check(
    "даты: разделитель «Сегодня» у отправителя",
    (await pa.getByText("Сегодня", { exact: true }).count()) === 1,
  );

  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.locator("p.break-words", { hasText: MSG }).first().waitFor({ timeout: 10000 });
  check(
    "даты: разделитель «Сегодня» у получателя",
    (await pb.getByText("Сегодня", { exact: true }).count()) === 1,
  );

  // второе сообщение в тот же день — разделитель не дублируется
  await pa.getByPlaceholder("Сообщение…").fill(`ещё одно ${RUN}`);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(`ещё одно ${RUN}`).first().waitFor({ timeout: 8000 });
  await pb.locator("p.break-words", { hasText: `ещё одно ${RUN}` }).first().waitFor({ timeout: 10000 });
  check(
    "даты: на один день ровно один разделитель",
    (await pa.getByText("Сегодня", { exact: true }).count()) === 1 &&
      (await pb.getByText("Сегодня", { exact: true }).count()) === 1,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
