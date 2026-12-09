/**
 * E2E-сценарий reuse detection на refresh-токенах (итерация 28).
 *
 *  - ротация выпускает новую пару, старая гаснет;
 *  - повтор перехваченного (ротированного) токена -> 401 и каскадный отзыв
 *    ВСЕХ сессий пользователя (признак угона);
 *  - повтор токена, отозванного logout'ом, каскада не вызывает;
 *  - вход по паролю после каскада работает.
 *
 * Запуск: npm run test:e2e:reuse-detection (из gossips-web).
 */
const { chromium } = require("playwright-core");

let failures = 0;
const check = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) failures++; };

const BASE = process.env.GOSSIPS_URL ?? "http://localhost:7100";

(async () => {
  const RUN = Date.now();
  const A = `rd-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });

  const api = (path, body) =>
    page.evaluate(
      async ({ path, body }) => {
        const response = await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        let json = null;
        try {
          json = await response.json();
        } catch {
          // тела нет
        }
        return { status: response.status, json };
      },
      { path, body },
    );

  // Регистрация (сессия 1) + логин (сессия 2 того же пользователя)
  const reg = await api("/api/auth/register", { username: A, password: "pass-12345" });
  check("регистрация выдала пару токенов", reg.status === 200 && reg.json?.refreshToken);
  const login = await api("/api/auth/login", { username: A, password: "pass-12345" });
  check("вторая сессия создана", login.status === 200 && login.json?.refreshToken);
  const T1 = reg.json.refreshToken;
  const T2 = login.json.refreshToken;

  // Легитимная ротация сессии 1
  const rotated = await api("/api/auth/refresh", { refreshToken: T1 });
  const T3 = rotated.json?.refreshToken;
  check("ротация выпустила новую пару", rotated.status === 200 && T3 && T3 !== T1);

  // Атакующий повторяет перехваченный до ротации токен
  const replay = await api("/api/auth/refresh", { refreshToken: T1 });
  check("повтор ротированного токена -> 401 INVALID_REFRESH_TOKEN",
    replay.status === 401 && replay.json?.code === "INVALID_REFRESH_TOKEN");

  // Каскад: обе живые сессии пользователя отозваны
  const secondAfter = await api("/api/auth/refresh", { refreshToken: T2 });
  const rotatedAfter = await api("/api/auth/refresh", { refreshToken: T3 });
  check("каскад: вторая сессия отозвана", secondAfter.status === 401);
  check("каскад: ротированная сессия отозвана", rotatedAfter.status === 401);

  // Восстановление: вход по паролю работает
  const loginAfter = await api("/api/auth/login", { username: A, password: "pass-12345" });
  check("вход по паролю после каскада работает", loginAfter.status === 200);

  // Logout-replay без каскада: сессия X отзывается, сессия Y жива
  const x = await api("/api/auth/login", { username: A, password: "pass-12345" });
  const y = await api("/api/auth/login", { username: A, password: "pass-12345" });
  await api("/api/auth/logout", { refreshToken: x.json.refreshToken });
  const xReplay = await api("/api/auth/refresh", { refreshToken: x.json.refreshToken });
  check("logout-replay -> 401", xReplay.status === 401);
  const yAlive = await api("/api/auth/refresh", { refreshToken: y.json.refreshToken });
  check("logout-replay каскада не вызывает: другая сессия жива", yAlive.status === 200);

  await ctx.close();
  await browser.close();
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();
