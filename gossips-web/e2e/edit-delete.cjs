/**
 * E2E-сценарий редактирования и удаления сообщений (итерация 14).
 *
 *  - правый клик по своему сообщению → «Изменить» → плашка правки над композером,
 *    черновик подставлен; «Сохранить» шлёт PATCH — текст заменён, пометка «изменено»;
 *  - правка дошла до собеседника по WS: новый текст + «изменено»;
 *  - «Удалить» шлёт DELETE — сообщение полностью исчезает из ленты
 *    у удаляющего и у собеседника (без надгробия и следов);
 *  - у собеседника пунктов «Изменить»/«Удалить» в меню нет (чужое сообщение).
 *
 * Запуск: npm run test:e2e:edit-delete (из gossips-web).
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

/** Правый клик по сообщению → пункт контекстного меню. */
async function openMenuItem(page, text, itemName) {
  await page.locator("p.break-words", { hasText: text }).first().click({ button: "right" });
  await page.getByRole("menu", { name: "Действия с сообщением" }).waitFor({ timeout: 5000 });
  await page.getByRole("menuitem", { name: itemName }).click();
}

(async () => {
  const RUN = Date.now();
  const A = `ea-${RUN}`, B = `eb-${RUN}`;
  const FIRST = `первый вариант ${RUN}`;
  const SECOND = `исправленный вариант ${RUN}`;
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
  await send(pa, FIRST);

  // у собеседника чужое сообщение без пунктов правки/удаления
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.locator("p.break-words", { hasText: FIRST }).first().waitFor({ timeout: 10000 });
  await pb.locator("p.break-words", { hasText: FIRST }).first().click({ button: "right" });
  await pb.getByRole("menu", { name: "Действия с сообщением" }).waitFor({ timeout: 5000 });
  check(
    "правка: у собеседника нет «Изменить сообщение»",
    (await pb.getByRole("menuitem", { name: "Изменить сообщение" }).count()) === 0,
  );
  check(
    "правка: у собеседника нет «Удалить сообщение»",
    (await pb.getByRole("menuitem", { name: "Удалить сообщение" }).count()) === 0,
  );
  await pb.keyboard.press("Escape");
  await pb.locator("body").click({ position: { x: 5, y: 5 } });

  // A правит своё сообщение
  await openMenuItem(pa, FIRST, "Изменить сообщение");
  check(
    "правка: плашка правки над композером",
    await pa.getByRole("button", { name: "Отменить правку" }).waitFor({ timeout: 5000 }).then(() => true).catch(() => false),
  );
  check(
    "правка: черновик подставлен",
    (await pa.getByPlaceholder("Сообщение…").inputValue()) === FIRST,
  );
  await pa.getByPlaceholder("Сообщение…").fill(SECOND);
  await pa.getByRole("button", { name: "Сохранить" }).click();
  await pa.getByText(SECOND).first().waitFor({ timeout: 8000 });
  check(
    "правка: «изменено» у автора рядом со временем",
    (await pa.locator("span.italic", { hasText: "изменено" }).count()) >= 1,
  );

  // правка дошла до B по WS (новое тело перерасшифровано)
  await pb.getByText(FIRST).first().waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
  check(
    "правка: текст заменён у собеседника",
    await pb.locator("p.break-words", { hasText: SECOND }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false),
  );
  check(
    "правка: «изменено» у собеседника",
    (await pb.locator("span.italic", { hasText: "изменено" }).count()) >= 1,
  );

  // A удаляет сообщение — оно исчезает у обеих сторон без следов
  await openMenuItem(pa, SECOND, "Удалить сообщение");
  check(
    "удаление: сообщение исчезло у автора без надгробия",
    await pa.locator("p.break-words", { hasText: SECOND }).first()
      .waitFor({ state: "hidden", timeout: 8000 }).then(() => true).catch(() => false) &&
      (await pa.getByText("Сообщение удалено").count()) === 0,
  );
  check(
    "удаление: сообщение исчезло у собеседника по WS без надгробия",
    await pb.locator("p.break-words", { hasText: SECOND }).first()
      .waitFor({ state: "hidden", timeout: 8000 }).then(() => true).catch(() => false) &&
      (await pb.getByText("Сообщение удалено").count()) === 0,
  );
  check(
    "удаление: старого текста нет ни у кого",
    (await pa.locator("p.break-words", { hasText: SECOND }).count()) === 0 &&
      (await pb.locator("p.break-words", { hasText: SECOND }).count()) === 0,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
