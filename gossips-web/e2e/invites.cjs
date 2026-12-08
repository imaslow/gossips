/**
 * E2E-сценарий инвайт-ссылок групп и счётчиков участников (итерация 21).
 *
 *  - A создаёт группу (участники: A, B, C), счётчик в диалоге участников — 3;
 *  - A генерирует ссылку-приглашение;
 *  - D по ссылке (?code=…) вступает в группу и видит её у себя;
 *  - у A после перезахода в участников счётчик — 4 и D в списке;
 *  - в шапке группы подзаголовок — «4 участника».
 *
 * Запуск: npm run test:e2e:invites (из gossips-web).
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

async function addContact(page, username) {
  await page.getByRole("button", { name: "Контакты" }).click();
  await page.getByPlaceholder("Добавить по имени…").fill(username);
  await page.getByRole("button", { name: "Добавить контакт" }).click();
  await page.locator("p.truncate.font-medium", { hasText: new RegExp(`^${username}$`) }).first()
    .waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Чаты" }).click();
}

(async () => {
  const RUN = Date.now();
  const A = `ia-${RUN}`, B = `ib-${RUN}`, C = `ic-${RUN}`, D = `id-${RUN}`;
  const GROUP = `Группа ${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const pa = await (await browser.newContext()).newPage();
  const pb = await (await browser.newContext()).newPage();
  const pc = await (await browser.newContext()).newPage();
  const pd = await (await browser.newContext()).newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);
  await registerViaUi(pc, C);
  await registerViaUi(pd, D);

  // A заводит контактов B и C и создаёт группу
  await addContact(pa, B);
  await addContact(pa, C);
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByRole("tab", { name: "Группа" }).click();
  await pa.locator("#new-title").fill(GROUP);
  await pa.getByLabel(`Выбрать ${B}`).check();
  await pa.getByLabel(`Выбрать ${C}`).check();
  await pa.getByRole("button", { name: "Создать группу" }).click();
  await pa.locator("header", { hasText: GROUP }).waitFor({ timeout: 15000 });

  // Счётчик участников — 3
  await pa.getByRole("button", { name: "Участники группы" }).click();
  check(
    "инвайты: счётчик участников — 3",
    (await pa.getByText(/Участники — .+ \(3\)/).count()) === 1,
  );

  // Ссылка-приглашение
  await pa.getByRole("button", { name: "Создать ссылку-приглашение" }).click();
  const linkInput = pa.getByLabel("Ссылка-приглашение");
  await linkInput.waitFor({ timeout: 10000 });
  const link = await linkInput.inputValue();
  const code = new URL(link).searchParams.get("code");
  check("инвайты: ссылка содержит код", !!code && code.length >= 16);
  await pa.keyboard.press("Escape");

  // D вступает по ссылке
  await pd.goto(link, { waitUntil: "networkidle" });
  await pd.getByText("Приглашение в группу").waitFor({ timeout: 15000 });
  await pd.getByRole("button", { name: "Вступить" }).click();
  await pd.locator("header", { hasText: GROUP }).waitFor({ timeout: 15000 });
  check(
    "инвайты: D в группе — код убран из адреса",
    !new URL(pd.url()).searchParams.get("code"),
  );
  await pd.locator("aside").getByText(GROUP, { exact: true }).first().waitFor({ timeout: 10000 });
  check("инвайты: группа видна D в сайдбаре", true);

  // У A после перезахода — 4 участника и D в списке
  await pa.waitForTimeout(1500); // WS MEMBERS_CHANGED + перечитывание по своему действию
  await pa.getByRole("button", { name: "Участники группы" }).click();
  check(
    "инвайты: счётчик участников вырос до 4",
    (await pa.getByText(/Участники — .+ \(4\)/).count()) === 1,
  );
  check(
    "инвайты: новый участник виден в списке",
    (await pa.locator("div.max-h-64", { hasText: D }).count()) === 1,
  );
  await pa.keyboard.press("Escape");

  // Подзаголовок шапки — «4 участника»
  await pa.locator("header", { hasText: GROUP }).waitFor({ timeout: 10000 });
  check(
    "инвайты: в шапке «4 участника»",
    (await pa.getByText(/4 участника/).count()) >= 1,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
