/**
 * Сценарный тест ротации E2E-ключей (контур управления ключами).
 *
 * Покрывает:
 *  - базовый шифрованный обмен между двумя пользователями;
 *  - вход одного из них с «нового устройства» (чистый профиль браузера) —
 *    должен появиться диалог конфликта ключей, молчаливая перезапись недопустима;
 *  - после осознанной перезаписи у собеседника баннер «ключ изменился»,
 *    новое устройство расшифровывает, старое — честно показывает заглушку.
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:key-rotation (из gossips-web).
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

async function openDialog(sender, peerName) {
  await sender.getByRole("button", { name: "Новый диалог" }).click();
  await sender.getByLabel("Имя пользователя").fill(peerName);
  await sender.getByRole("button", { name: "Начать диалог" }).click();
  await sender.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
}

async function sendAndWait(sender, receiver, text, fromSidebarName) {
  await sender.getByPlaceholder("Сообщение…").fill(text);
  await sender.getByRole("button", { name: "Отправить" }).click();
  await sender.getByText(text).first().waitFor({ timeout: 8000 });
  await receiver.locator("aside").getByText(fromSidebarName, { exact: true }).first().waitFor({ timeout: 10000 });
  await receiver.locator("aside").getByText(fromSidebarName, { exact: true }).first().click();
  return receiver.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
}

(async () => {
  const RUN = Date.now();
  const A = `ra-${RUN}`, B = `rb-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  // A и B — по одному браузеру на пользователя
  const ca = await browser.newContext();
  const cb1 = await browser.newContext();
  const pa = await ca.newPage();
  const pb1 = await cb1.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb1, B);

  // A открывает диалог с B — A видит ключ B (кэширует отпечаток)
  await openDialog(pa, B);
  await pa.waitForTimeout(1000);

  // сообщение 1: базовый обмен
  check("сообщение 1: B расшифровал", await sendAndWait(pa, pb1, "msg-1-hello", A));

  // B «меняет устройство»: чистый профиль браузера
  const cb2 = await browser.newContext();
  const pb2 = await cb2.newPage();
  await pb2.goto(BASE, { waitUntil: "networkidle" });
  await pb2.getByRole("tab", { name: "Вход" }).click();
  await pb2.locator("#login-username").fill(B);
  await pb2.locator("#login-password").fill("pass-12345");
  await pb2.getByRole("button", { name: "Войти" }).click();

  // диалог конфликта ключей
  const conflictVisible = await pb2.getByText("Ключ другого устройства").first()
    .waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  check("у B на новом устройстве появился диалог конфликта ключей", conflictVisible);

  // сознательно делаем новое устройство основным
  await pb2.getByRole("button", { name: "Сделать этот браузер основным" }).click();
  await pb2.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  check("конфликт разрешён перезаписью", true);

  // A отправляет ещё: свежий ключ B подтягивается на отправке, баннер о смене ключа
  await pa.getByPlaceholder("Сообщение…").fill("msg-2-after-rotation");
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText("msg-2-after-rotation").first().waitFor({ timeout: 8000 });
  const bannerAtA = await pa.getByText(/Ключ собеседника изменился/).first()
    .waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  check("у A баннер «ключ собеседника изменился»", bannerAtA);
  const okAtB2 = await pb2.locator("aside").getByText(A, { exact: true }).first()
    .waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  check("у B(новое устройство) появился диалог", okAtB2);
  await pb2.locator("aside").getByText(A, { exact: true }).first().click();
  const decAtB2 = await pb2.getByText("msg-2-after-rotation").first()
    .waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  check("B(новое устройство) расшифровал msg-2", decAtB2);

  // старое устройство B: сообщение пришло, но приватного ключа уже нет — E2E честен
  const staleAtB1 = await pb1.getByText(/Не удалось расшифровать/).first()
    .waitFor({ timeout: 12000 }).then(() => true).catch(() => false);
  check("B(старое устройство) видит заглушку «не удалось расшифровать»", staleAtB1);
  const plainAtB1 = await pb1.getByText("msg-2-after-rotation").first().isVisible().catch(() => false);
  check("B(старое устройство) НЕ видит открытый текст msg-2", !plainAtB1);

  // B(новое) отвечает A
  const okBack = await sendAndWait(pb2, pa, "msg-3-reply", B);
  check("A расшифровал ответ с нового устройства B", okBack);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
