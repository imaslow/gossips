/**
 * E2E-сценарий аватаров профилей (итерация 19).
 *
 *  - A ставит аватар через диалог профиля (PNG через setInputFiles);
 *  - у самого A фото видно в сайдбаре (img внутри аватара);
 *  - у B (второй браузер) фото появляется в списке диалогов и шапке чата;
 *  - удаление аватара возвращает цветные инициалы (img исчезает).
 *
 * Запуск: npm run test:e2e:avatars (из gossips-web).
 */
const { chromium } = require("playwright-core");

let failures = 0;
const check = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) failures++; };

const BASE = process.env.GOSSIPS_URL ?? "http://localhost:7100";

/** Крошечный валидный PNG (1x1, красный пиксель). */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function registerViaUi(page, u) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Регистрация" }).click();
  await page.locator("#register-username").fill(u);
  await page.locator("#register-password").fill("pass-12345");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Новый диалог" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(2000); // публикация ключа
}

/** img фото внутри аватара (Radix AvatarImage). */
const AVATAR_IMG = "img[data-slot='avatar-image']";

/** Запись в сайдбаре по тексту + наличие img фото внутри неё. */
function sidebarEntryWithImg(page, text) {
  return page.locator("aside li", { hasText: text }).locator(AVATAR_IMG).first();
}

(async () => {
  const RUN = Date.now();
  const A = `aa-${RUN}`, B = `ab-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();

  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  // A пишет B — диалог есть у обоих
  await pa.getByRole("button", { name: "Новый диалог" }).click();
  await pa.getByLabel("Имя пользователя").fill(B);
  await pa.getByRole("button", { name: "Начать диалог" }).click();
  await pa.getByPlaceholder("Сообщение…").waitFor({ timeout: 15000 });
  await pa.getByPlaceholder("Сообщение…").fill(`аватар ${RUN}`);
  await pa.getByRole("button", { name: "Отправить" }).click();
  await pa.getByText(`аватар ${RUN}`).first().waitFor({ timeout: 8000 });
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.locator("p.break-words", { hasText: `аватар ${RUN}` }).first().waitFor({ timeout: 10000 });

  // до установки аватара — никаких img в аватарах
  check(
    "аватар: без фото img нет (A, сайдбар)",
    (await pa.locator(`aside ${AVATAR_IMG}`).count()) === 0,
  );

  // A ставит аватар
  await pa.getByRole("button", { name: "Профиль" }).click();
  await pa.locator("#profile-avatar").setInputFiles({ name: "ava.png", mimeType: "image/png", buffer: PNG_1X1 });
  await pa.getByText("Сменить фото").waitFor({ timeout: 10000 });
  let photoAtA = true;
  try {
    await pa.locator(AVATAR_IMG).first().waitFor({ timeout: 5000 });
  } catch {
    photoAtA = false;
  }
  check("аватар: у A фото появилось в профиле", photoAtA);

  // B видит фото в списке диалогов и в шапке чата. Смена чужого аватара
  // летит только после перезагрузки страницы (кэш object URL в памяти) —
  // как и в продукте, поэтому перезагружаем честно.
  await pb.reload({ waitUntil: "networkidle" });
  await pb.locator("aside").getByText(A, { exact: true }).first().waitFor({ timeout: 15000 });
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.locator("header", { hasText: A }).waitFor({ timeout: 10000 });
  let photoSidebarB = true;
  try {
    await sidebarEntryWithImg(pb, A).waitFor({ timeout: 10000 });
  } catch {
    photoSidebarB = false;
  }
  check("аватар: B видит фото в списке диалогов", photoSidebarB);
  let photoHeaderB = true;
  try {
    await pb.locator("header", { hasText: A }).locator(AVATAR_IMG).first().waitFor({ timeout: 5000 });
  } catch {
    photoHeaderB = false;
  }
  check("аватар: B видит фото в шапке чата", photoHeaderB);

  // A удаляет аватар — img исчезает у обоих.
  // У B кэш object URL живёт в памяти страницы, поэтому честная проверка —
  // после перезагрузки (свежий кэш → 404 → инициалы).
  await pa.getByRole("button", { name: "Удалить" }).click();
  await pa.getByText("Добавить фото").waitFor({ timeout: 10000 });
  await pa.waitForTimeout(500);
  check(
    "аватар: после удаления img нет (A, профиль)",
    (await pa.locator(AVATAR_IMG).count()) === 0,
  );
  await pb.reload({ waitUntil: "networkidle" });
  await pb.locator("aside").getByText(A, { exact: true }).first().waitFor({ timeout: 15000 });
  check(
    "аватар: после удаления img нет (B, сайдбар после перезагрузки)",
    (await sidebarEntryWithImg(pb, A).count()) === 0,
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
