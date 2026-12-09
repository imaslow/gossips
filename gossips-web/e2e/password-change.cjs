/**
 * E2E-сценарий смены пароля (итерация 26).
 *
 *  - неверный текущий пароль — ошибка, пароль не меняется;
 *  - корректная смена — сообщение об успехе и принудительный выход;
 *  - вход со старым паролем больше не работает, с новым — работает.
 *
 * Запуск: npm run test:e2e:password-change (из gossips-web).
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
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(2000); // публикация ключа
}

async function loginViaUi(page, u, password) {
  await page.getByRole("tab", { name: "Вход" }).click();
  await page.locator("#login-username").fill(u);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
}

(async () => {
  const RUN = Date.now();
  const A = `pw-${RUN}`;
  const NEW_PASSWORD = "new-pass-6789";
  const browser = await chromium.launch({ channel: "chrome" });

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await registerViaUi(page, A);

  // Открываем профиль — секция смены пароля
  await page.getByRole("button", { name: "Редактировать профиль" }).click();
  await page.locator("#password-current").waitFor({ timeout: 10000 });

  // Неверный текущий пароль — ошибка, остаёмся в диалоге
  await page.locator("#password-current").fill("wrong-pass-0000");
  await page.locator("#password-new").fill(NEW_PASSWORD);
  await page.locator("#password-confirm").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.getByText("Current password does not match").waitFor({ timeout: 10000 });
  check("неверный текущий пароль -> сообщение об ошибке", true);

  // Корректная смена — успех и выход из сессии
  await page.locator("#password-current").fill("pass-12345");
  await page.locator("#password-new").fill(NEW_PASSWORD);
  await page.locator("#password-confirm").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.getByText("Пароль изменён. Выполняется выход").waitFor({ timeout: 10000 });
  check("смена пароля -> сообщение об успехе", true);

  // Сессия завершена — попадаем на экран входа
  await page.getByRole("tab", { name: "Вход" }).waitFor({ timeout: 15000 });
  check("после смены пароля выполнен выход", true);

  // Старый пароль не принимается
  await loginViaUi(page, A, "pass-12345");
  await page.waitForTimeout(3000);
  const oldRejected = (await page.getByRole("button", { name: "Новый диалог" }).count()) === 0;
  check("вход со старым паролем отклонён", oldRejected);

  // Новый пароль работает
  await page.locator("#login-username").fill(A);
  await page.locator("#login-password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  check("вход с новым паролем работает", true);

  await ctx.close();
  await browser.close();
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();
