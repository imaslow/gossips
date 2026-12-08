/**
 * E2E-сценарий реакций на сообщения (итерация 12).
 *
 *  - получатель ставит реакцию через контекстное меню (правый клик) —
 *    чип с эмодзи и счётом виден у обоих сторон (WS-доставка);
 *  - повторный клик по чипу снимает реакцию — чип исчезает у обоих;
 *  - второй участник добавляет эмодзи — счёт растёт.
 *
 * Запуск: npm run test:e2e:reactions (из gossips-web).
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
  const A = `fa-${RUN}`, B = `fb-${RUN}`;
  const TEXT = `react-target-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  // A открывает диалог и шлёт сообщение-мишень
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await pa.getByPlaceholder("Сообщение…").fill(TEXT);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(TEXT).first().waitFor({ timeout: 8000 });

  // B открывает диалог, ставит 👍 через контекстное меню
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  // текст сообщения живёт в <p class="break-words"> внутри пузыря — aside-превью
  // тот же текст, но правый клик по нему не откроет меню реакций
  const bubbleB = pb.locator("p.break-words", { hasText: TEXT }).first();
  await bubbleB.waitFor({ timeout: 10000 });
  await bubbleB.click({ button: "right" });
  await pb.getByRole("menu", { name: "Действия с сообщением" }).waitFor({ timeout: 5000 });
  await pb.getByRole("menuitem", { name: /Поставить реакцию 👍/ }).click();

  // чип виден у B сразу (локально) и у A по WS
  check(
    "реакция: чип с эмодзи и счётом у постившего",
    await pb.locator('[aria-label="Реакция 👍: 1"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false),
  );
  check(
    "реакция: чип дошёл до автора по WS",
    await pa.locator('[aria-label="Реакция 👍: 1"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false),
  );

  // автор добавляет свой эмодзи — счёт 👍 растёт
  await pa.locator("p.break-words", { hasText: TEXT }).first().click({ button: "right" });
  await pa.getByRole("menuitem", { name: /Поставить реакцию 👍/ }).click();
  check(
    "реакция: счёт вырос до 2 у обеих сторон",
    (await pa.locator('[aria-label="Реакция 👍: 2"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)) &&
      (await pb.locator('[aria-label="Реакция 👍: 2"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)),
  );

  // B снимает свою реакцию кликом по чипу — счёт падает, чип остаётся
  await pb.locator('[aria-label="Реакция 👍: 2"]').first().click();
  check(
    "реакция: снятие уменьшило счёт до 1",
    (await pb.locator('[aria-label="Реакция 👍: 1"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)) &&
      (await pa.locator('[aria-label="Реакция 👍: 1"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)),
  );

  // A снимает свою — чип исчезает совсем (локально сразу, у B по WS)
  await pa.locator('[aria-label="Реакция 👍: 1"]').first().click();
  const chipsGone =
    (await pa.locator('[aria-label^="Реакция "]').first().waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false)) &&
    (await pb.locator('[aria-label^="Реакция "]').first().waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false));
  check("реакция: чип исчез у обеих сторон", chipsGone);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
