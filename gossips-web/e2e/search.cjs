/**
 * E2E-сценарий поиска по истории диалога (итерация 20).
 *
 *  - поиск по подстроке находит сообщение собеседника и показывает автора;
 *  - клик по результату прыгает к сообщению (оно в зоне видимости ленты);
 *  - несуществующий запрос — «Ничего не найдено».
 *
 * Запуск: npm run test:e2e:search (из gossips-web).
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

async function openDialogFromSidebar(page, name) {
  await page.locator("aside").getByText(name, { exact: true }).first().click();
  await page.locator("header", { hasText: name }).waitFor({ timeout: 10000 });
}

(async () => {
  const RUN = Date.now();
  const A = `sa-${RUN}`, B = `sb-${RUN}`;
  const KEYWORD = `ананасовое${RUN}`;
  const MSG_FROM_B = `договорились у ${KEYWORD} дерева`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  // A начинает диалог и пишет первое сообщение
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await pa.getByPlaceholder("Сообщение…").fill("обычное сообщение");
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText("обычное сообщение").first().waitFor({ timeout: 8000 });

  // B отвечает сообщением с ключевым словом
  await openDialogFromSidebar(pb, A);
  await pb.getByPlaceholder("Сообщение…").fill(MSG_FROM_B);
  await pb.getByRole("button", { name: "Отправить" }).click();
  await pb.getByText(MSG_FROM_B).first().waitFor({ timeout: 8000 });

  // A дожидается сообщения у себя
  await pa.locator("p.break-words", { hasText: MSG_FROM_B }).first().waitFor({ timeout: 10000 });
  await pa.getByPlaceholder("Сообщение…").fill("ещё одно");
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText("ещё одно").first().waitFor({ timeout: 8000 });

  // A ищет ключевое слово
  await pa.getByRole("button", { name: "Поиск по диалогу" }).click();
  await pa.getByLabel("Поиск в диалоге").fill(KEYWORD);
  const resultItem = pa.locator("div.bg-popover button", { hasText: MSG_FROM_B }).first();
  let found = true;
  try {
    await resultItem.waitFor({ timeout: 10000 });
  } catch {
    found = false;
  }
  check("поиск: результат найден и показан", found);
  check(
    "поиск: в подписи результата автор-собеседник",
    found && (await resultItem.textContent()).includes(B),
  );

  // клик — прыжок к сообщению: панель закрылась, сообщение в зоне видимости
  if (found) {
    await resultItem.click();
    await pa.getByRole("button", { name: "Поиск по диалогу" }).waitFor({ timeout: 5000 });
    const inFeed = pa.locator("p.break-words", { hasText: MSG_FROM_B }).first();
    check("поиск: после клика сообщение в зоне видимости", await inFeed.isVisible());
  } else {
    check("поиск: после клика сообщение в зоне видимости", false);
  }

  // несуществующий запрос — честное «ничего не найдено»
  await pa.getByRole("button", { name: "Поиск по диалогу" }).click();
  await pa.getByLabel("Поиск в диалоге").fill(`отсутствует${RUN}`);
  let emptyNote = true;
  try {
    await pa.getByText("Ничего не найдено").waitFor({ timeout: 10000 });
  } catch {
    emptyNote = false;
  }
  check("поиск: несуществующий запрос — «Ничего не найдено»", emptyNote);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
