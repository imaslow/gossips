/**
 * E2E-сценарий rate limiting на auth (итерация 27).
 *
 *  - всплеск логинов с одного IP: первые 5 проходят, шестой -> 429 TOO_MANY_REQUESTS;
 *  - ответ 429 несёт Retry-After;
 *  - обычный вход не затронут (другой IP, независимый бакет).
 *
 * IP подменяется заголовком X-Forwarded-For: nginx web-контейнера дописывает
 * реальный адрес следом, лимит смотрит на первый хоп.
 *
 * Запуск: npm run test:e2e:rate-limit (из gossips-web).
 */
const { chromium } = require("playwright-core");

let failures = 0;
const check = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) failures++; };

const BASE = process.env.GOSSIPS_URL ?? "http://localhost:7100";

(async () => {
  const RUN = Date.now();
  const A = `rl-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Регистрация" }).click();
  await page.locator("#register-username").fill(A);
  await page.locator("#register-password").fill("pass-12345");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });

  // 6 логинов с фиксированным IP: 5 -> 401, шестой -> 429
  const results = await page.evaluate(async ({ username }) => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "203.0.113.77",
        },
        body: JSON.stringify({ username, password: "wrong-pass-0000" }),
      });
      let code = null;
      try {
        code = (await response.json()).code;
      } catch {
        // тела нет
      }
      out.push({ status: response.status, code, retryAfter: response.headers.get("Retry-After") });
    }
    return out;
  }, { username: A });

  check("первые 5 попыток прошли (401)",
    results.slice(0, 5).every((r) => r.status === 401));
  const sixth = results[5];
  check("шестая попытка -> 429", sixth.status === 429);
  check("код ошибки TOO_MANY_REQUESTS", sixth.code === "TOO_MANY_REQUESTS");
  check("заголовок Retry-After присутствует", sixth.retryAfter !== null);

  // Обычный вход с другого IP не затронут лимитом
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Вход" }).click();
  await page.locator("#login-username").fill(A);
  await page.locator("#login-password").fill("pass-12345");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  check("обычный вход не затронут лимитом", true);

  await ctx.close();
  await browser.close();
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();
