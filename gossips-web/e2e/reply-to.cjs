/**
 * E2E-сценарий ответов/цитирования (итерация 13).
 *
 *  - правый клик по сообщению → «Ответить» → над композером плашка цитаты;
 *  - отправленный ответ показывает блок цитаты (автор + срез текста)
 *    у отправителя и у получателя (E2E-конверт с цитатой внутри);
 *  - ответ на вложение/длинный текст обрезается в срез цитаты.
 *
 * Запуск: npm run test:e2e:reply-to (из gossips-web).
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

/** Правый клик по сообщению в пузыре → «Ответить». */
async function replyTo(page, text) {
  await page.locator("p.break-words", { hasText: text }).first().click({ button: "right" });
  await page.getByRole("menu", { name: "Действия с сообщением" }).waitFor({ timeout: 5000 });
  await page.getByRole("menuitem", { name: "Ответить на сообщение" }).click();
}

(async () => {
  const RUN = Date.now();
  const A = `qa-${RUN}`, B = `qb-${RUN}`;
  const ORIGINAL = `цитируемое сообщение ${RUN}`;
  const ANSWER = `ответ на него ${RUN}`;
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
  await send(pa, ORIGINAL);

  // B отвечает на сообщение A
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.locator("p.break-words", { hasText: ORIGINAL }).first().waitFor({ timeout: 10000 });
  await replyTo(pb, ORIGINAL);

  // плашка цитаты над композером
  check(
    "ответ: плашка цитаты над композером у отвечающего",
    await pb.getByRole("button", { name: "Отменить ответ" }).waitFor({ timeout: 5000 }).then(() => true).catch(() => false),
  );
  await send(pb, ANSWER);

  // блок цитаты (автор + срез) внутри пузыря ответа у обеих сторон
  const quoteBlockAt = (page) =>
    page.locator("p.break-words", { hasText: ANSWER }).first()
      .locator("xpath=ancestor::div[contains(@class,'rounded-2xl')]");
  check(
    "ответ: цитата с автором в пузыре у отвечающего",
    (await quoteBlockAt(pb).getByText(A, { exact: true }).count()) > 0,
  );
  check(
    "ответ: срез цитаты в пузыре у отвечающего",
    (await quoteBlockAt(pb).getByText(ORIGINAL, { exact: false }).count()) > 0,
  );
  check(
    "ответ: цитата дошла до автора: оригинал помечен «Вы» со срезом",
    await quoteBlockAt(pa).getByText("Вы", { exact: true }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false) &&
      (await quoteBlockAt(pa).getByText(ORIGINAL, { exact: false }).count()) > 0,
  );
  // тело ответа пришло отдельно от цитаты
  check(
    "ответ: тело сообщения отображается",
    (await pa.locator("p.break-words", { hasText: ANSWER }).count()) >= 1 &&
      (await pb.locator("p.break-words", { hasText: ANSWER }).count()) >= 1,
  );
  // подпись под диалогом в списке — текст ответа, а не JSON-конверт цитаты
  check(
    "ответ: превью в сайдбаре без сырого JSON-конверта",
    (await pa.locator("aside").getByText('{"t"').count()) === 0,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
