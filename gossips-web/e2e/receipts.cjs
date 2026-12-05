/**
 * E2E-сценарий receipt'ов (итерация 11): три состояния галочек у отправителя.
 *
 *  - отправлено: сообщение на сервере, получатель офлайн — одна галочка;
 *  - доставлено: клиент получателя онлайн и получил сообщение по WS,
 *    диалог не открыт — две серые галочки;
 *  - прочитано: получатель открыл диалог — две зелёные галочки.
 *
 * Состояния разнесены по времени, иначе receipt'ы прилетают быстрее,
 * чем Playwright успевает заметить переходные галочки.
 *
 * Запуск: npm run test:e2e:receipts (из gossips-web).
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
  const A = `ra-${RUN}`, B = `rb-${RUN}`;
  const M1 = `rc1-${RUN}`, M2 = `rc2-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  // B пока не открываем вовсе — получатель офлайн

  await registerViaUi(pa, A);

  // A открывает диалог с B (B зарегистрирован заранее через API/UI позже не нужен:
  // для начала диалога B должен существовать — регистрируем его в отдельной странице
  // и закрываем, чтобы он был офлайн)
  const pbSetup = await ctxB.newPage();
  await registerViaUi(pbSetup, B);
  await pbSetup.close();

  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });

  // 1. «Отправлено»: B офлайн — receipt не придёт никогда, одна галочка держится
  await pa.getByPlaceholder("Сообщение…").fill(M1);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(M1).first().waitFor({ timeout: 8000 });
  check(
    "отправлено: ровно одна галочка (получатель офлайн)",
    (await pa.locator('[aria-label="Отправлено"]').count()) === 1 &&
      (await pa.locator('[aria-label="Доставлено"]').count()) === 0 &&
      (await pa.locator('[aria-label="Прочитано"]').count()) === 0,
  );

  // 2. «Доставлено»: B онлайн (список чатов), диалог не открыт — receipt по WS,
  //    но «прочитано» ещё нет
  const pb = await ctxB.newPage();
  await pb.goto(BASE, { waitUntil: "networkidle" });
  await pb.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await pb.waitForTimeout(2000); // публикация ключа/устройства новой вкладкой
  await pa.getByPlaceholder("Сообщение…").fill(M2);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(M2).first().waitFor({ timeout: 8000 });
  check(
    "доставлено: две серые галочки у отправителя",
    await pa.locator('[aria-label="Доставлено"]').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );
  check(
    "доставлено: ещё не прочитано (зелёных нет)",
    (await pa.locator('[aria-label="Прочитано"]').count()) === 0,
  );

  // 3. «Прочитано»: B открывает диалог — нагнали историю, receipt «прочитано»
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.getByText(M1).first().waitFor({ timeout: 10000 });
  await pb.getByText(M2).first().waitFor({ timeout: 10000 });
  check(
    "прочитано: две зелёные галочки у отправителя",
    await pa.locator('[aria-label="Прочитано"]').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );
  check(
    "прочитано: все свои сообщения прочитаны",
    (await pa.locator('[aria-label="Прочитано"]').count()) >= 2,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
