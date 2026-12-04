/**
 * Сценарный тест восстановления после рассинхрона E2E (self-heal + re-init).
 *
 * Покрывает два сценария:
 *  1. Повторный X3DH-init от того же устройства/identity при живой приёмной
 *     сессии: отправитель потерял send-половину сессии и начал X3DH заново.
 *     Получатель обязан принять init как новую сессию (иначе ветка «ротации
 *     корня» вычисляет ключи из устаревшего корня — AES-GCM-падение).
 *  2. Self-heal устройства: приёмная сессия отсутствует, а бокс без X3DH-init
 *     (отправитель ведёт ratchet, которого у нас нет) — устройство отзывает
 *     себя, публикует связку под НОВЫМ deviceId и перезагружается; следующее
 *     сообщение отправителя идёт X3DH-init на новое устройство.
 *
 * Предусловия: поднят полный стек (docker compose up), UI на :7100, Chrome.
 * Запуск: npm run test:e2e:self-heal (из gossips-web).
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

/** Стирает из IndexedDB записи ratchet-сессий (ключи устройства не трогаем). */
async function dropSession7Records(page) {
  await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open("gossips-crypto", 1);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("identity", "readwrite");
      const store = tx.objectStore("identity");
      const getAll = store.getAllKeys();
      getAll.onsuccess = () => {
        for (const key of getAll.result) {
          if (typeof key === "string" && key.startsWith("session7:")) {
            store.delete(key);
          }
        }
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    };
    req.onerror = () => resolve();
  }));
}

(async () => {
  const RUN = Date.now();
  const A = `ha-${RUN}`, B = `hb-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ca = await browser.newContext();
  const cb = await browser.newContext();
  const pa = await ca.newPage();
  const pb = await cb.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  await openDialog(pa, B);
  // двусторонний обмен: все четыре половины сессии созданы
  check("msg-1: B расшифровал", await sendAndWait(pa, pb, "msg-1-hello", A));
  check("msg-2: A расшифровал ответ B", await sendAndWait(pb, pa, "msg-2-reply", B));

  // у A «теряются» обе половины сессии с B (send и receive), ключи целы
  await dropSession7Records(pa);

  // Сценарий 1: A отвечает повторным X3DH-init под прежним identity —
  // B обязан принять init как новую сессию, а не «ротировать» старый корень
  check("msg-3 (re-init): B расшифровал", await sendAndWait(pa, pb, "msg-3-reinit", A));

  // Сценарий 2: B шлёт продолжение своей сессии (без X3DH-init), а у A
  // приёмной сессии нет — self-heal: отзыв устройства, новый deviceId, reload
  const deviceBefore = await pa.evaluate(() => localStorage.getItem("gossips.device-id"));
  await pb.getByPlaceholder("Сообщение…").fill("msg-4-lost-recv");
  await pb.getByRole("button", { name: "Отправить" }).click();
  await pb.getByText("msg-4-lost-recv").first().waitFor({ timeout: 8000 });
  await pa.waitForFunction(
    (old) => localStorage.getItem("gossips.device-id") !== old,
    deviceBefore,
    { timeout: 40000 },
  );
  await pa.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
  await pa.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 30000 });
  await pa.waitForTimeout(2000);
  console.log("PASS self-heal: устройство A пересоздано (новый deviceId)");

  // у A в связке ровно одно (новое) устройство — старое отозвано self-heal'ом
  await pa.getByRole("button", { name: "Мои устройства" }).click();
  await pa.getByText("Мои устройства").first().waitFor({ timeout: 10000 });
  await pa.waitForTimeout(1000);
  const deviceCount = await pa.getByTestId("device-entry").count();
  check("после self-heal у A одно устройство (старое отозвано)", deviceCount === 1);
  await pa.keyboard.press("Escape");

  // B шлёт следующее сообщение: устройство A новое, сессии с ним нет —
  // X3DH-init на новый бандл, A расшифровывает
  check("msg-5: A расшифровал после self-heal", await sendAndWait(pb, pa, "msg-5-after-heal", B));

  // и обратный канал A → B жив
  check("msg-6: B расшифровал ответ A", await sendAndWait(pa, pb, "msg-6-back", A));

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
