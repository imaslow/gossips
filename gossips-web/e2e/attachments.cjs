/**
 * E2E-сценарий вложений (итерация 10).
 *
 * Проверяет полный цикл файла:
 *  - A прикрепляет PNG: шифрование file key (AES-GCM) на устройстве,
 *    загрузка шифротекста, отправка ссылки обычным E2E-сообщением;
 *  - у A своё вложение рендерится (расшифровка своей копии по метаданным);
 *  - у B вложение скачивается и расшифровывается — <img> с blob URL в ленте;
 *  - превью в списке чатов у B — «📷 имя», а не JSON.
 *
 * Предусловия: поднят полный стек (docker compose up), UI доступен на :7100,
 * установлен Chrome (запуск через channel: "chrome").
 *
 * Запуск: npm run test:e2e:attachments (из gossips-web).
 */
const { chromium } = require("playwright-core");
const { execSync } = require("child_process");
const fs = require("fs");

let failures = 0;
const check = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) failures++; };
const skip = (n) => console.log("SKIP " + n);

const BASE = process.env.GOSSIPS_URL ?? "http://localhost:7100";
const FILE_NAME = "att-photo.png";

// 1x1 прозрачный PNG — валидный файл, хватает для проверки сквозного цикла
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** Настоящий HEIC через macOS sips; null — sips недоступен или не смог.
 *  Генерация идёт через полноценный JPEG: sips не умеет писать mdat в HEIC
 *  из крошечного PNG 1x1 (файл получается без данных, libheif его не берёт). */
function makeRealHeic() {
  try {
    const src = execSync(
      `ls /System/Library/Desktop\\ Pictures/*.heic /System/Library/Desktop\\ Pictures/*/*.heic 2>/dev/null | head -1`,
      { stdio: "pipe", shell: "/bin/bash" },
    ).toString().trim();
    if (!src) return null;
    const tmp = `/tmp/gossips-e2e-${Date.now()}`;
    execSync(`sips -z 200 200 -s format jpeg "${src}" --out "${tmp}.jpg"`, { stdio: "pipe" });
    execSync(`sips -s format heic "${tmp}.jpg" --out "${tmp}.heic"`, { stdio: "pipe" });
    const buffer = fs.readFileSync(`${tmp}.heic`);
    fs.unlinkSync(`${tmp}.jpg`);
    fs.unlinkSync(`${tmp}.heic`);
    return buffer;
  } catch {
    return null;
  }
}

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

async function send(sender, text) {
  await sender.getByPlaceholder("Сообщение…").fill(text);
  await sender.getByRole("button", { name: "Отправить" }).click();
  await sender.getByText(text).first().waitFor({ timeout: 8000 });
}

/** Выбор файла открывает диалог предпросмотра — отправка только оттуда. */
async function attachAndSend(page, file, caption) {
  await page.locator('input[type="file"]').setInputFiles(file);
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 10000 });
  if (caption) {
    await dialog.getByPlaceholder("Подпись (необязательно)").fill(caption);
  }
  await dialog.getByRole("button", { name: "Отправить" }).click();
}

(async () => {
  const RUN = Date.now();
  const A = `aa-${RUN}`, B = `ab-${RUN}`;
  const browser = await chromium.launch({ channel: "chrome" });

  const ca = await browser.newContext();
  const cb = await browser.newContext();
  const pa = await ca.newPage();
  const pb = await cb.newPage();
  await registerViaUi(pa, A);
  await registerViaUi(pb, B);

  await openDialog(pa, B);
  await send(pa, "att-hello");
  await pb.locator("aside").getByText(A, { exact: true }).first().waitFor({ timeout: 10000 });
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  await pb.getByText("att-hello").first().waitFor({ timeout: 10000 });

  // A прикрепляет файл с подписью: шифрование на устройстве + upload + E2E-ссылка
  const CAPTION = "подпись к фото";
  await attachAndSend(pa, { name: FILE_NAME, mimeType: "image/png", buffer: PNG_1X1 }, CAPTION);
  // Своя копия: <img> с расшифрованным blob URL
  check(
    "A видит своё вложение расшифрованным",
    await pa.locator(`img[alt="${FILE_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );
  // Подпись едёт внутри JSON вложения — видна у отправителя и получателя
  check(
    "подпись к вложению видна у отправителя",
    await pa.getByText(CAPTION).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  // B получает по WebSocket, скачивает шифротекст и расшифровывает его
  check(
    "B расшифровал вложение (img в ленте)",
    await pb.locator(`img[alt="${FILE_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );
  check(
    "подпись к вложению видна у получателя",
    await pb.getByText(CAPTION).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  // Превью в списке чатов — подпись вложения, а не JSON
  check(
    "превью у B — подпись вложения",
    await pb.locator("aside").getByText(`📷 ${FILE_NAME}`).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  // Перезагрузка у B: ссылка на вложение читается из истории, расшифровка повторная
  await pb.reload({ waitUntil: "networkidle" });
  await pb.locator("aside").getByText(A, { exact: true }).first().click();
  check(
    "B после перезагрузки снова открывает вложение",
    await pb.locator(`img[alt="${FILE_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );

  // MIME потерян (application/octet-stream): картинка определяется по сигнатуре байтов
  const SNIFF_NAME = "att-sniff.png";
  await attachAndSend(pa, {
    name: SNIFF_NAME,
    mimeType: "application/octet-stream",
    buffer: PNG_1X1,
  });
  check(
    "PNG с потерянным MIME показывается картинкой у отправителя",
    await pa.locator(`img[alt="${SNIFF_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );
  check(
    "PNG с потерянным MIME показывается картинкой у получателя",
    await pb.locator(`img[alt="${SNIFF_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );

  // HEIC, который браузер не умеет декодировать (фейковый ftyp/heic): Chrome
  // не рендерит HEIC — отправляем оригинал, честная карточка файла, не битая картинка
  const HEIC_NAME = "att-pic.heic";
  const fakeHeic = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftyp"),
    Buffer.from("heic"),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    Buffer.from("heic"),
    Buffer.from("mif1"),
    Buffer.alloc(32),
  ]);
  await attachAndSend(pa, {
    name: HEIC_NAME,
    mimeType: "image/heic",
    buffer: fakeHeic,
  });
  await pa.waitForTimeout(2000);
  check(
    "HEIC без декодера — карточка файла у отправителя",
    await pa.locator(`a[download="${HEIC_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );
  check(
    "HEIC без декодера — карточка файла у получателя",
    await pb.locator(`a[download="${HEIC_NAME}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
  );

  // Настоящий HEIC (через sips): Chrome не умеет нативно — конвертация libheif/WASM.
  // Значит у отправителя и получателя картинка, а не карточка файла.
  const realHeic = makeRealHeic();
  if (realHeic) {
    const HEIC_REAL = "att-real.heic";
    await attachAndSend(pa, {
      name: HEIC_REAL,
      mimeType: "image/heic",
      buffer: realHeic,
    });
    check(
      "настоящий HEIC конвертирован и показан картинкой у отправителя (Chrome)",
      await pa.locator(`img[alt="${HEIC_REAL}"]`).first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false),
    );
    check(
      "настоящий HEIC показан картинкой у получателя",
      await pb.locator(`img[alt="${HEIC_REAL}"]`).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false),
    );
  } else {
    skip("настоящий HEIC — sips недоступен, кейс не проверен");
  }

  // Несколько файлов одной отправкой (альбом): «Добавить ещё файл» копит очередь,
  // уходит ОДНО сообщение с общей подписью
  const MULTI_1 = "att-multi-1.png";
  const MULTI_2 = "att-multi-2.png";
  const MULTI_3 = "att-multi-3.png";
  const MULTI_CAPTION = "общая подпись";
  await pa.locator('input[type="file"]').setInputFiles({ name: MULTI_1, mimeType: "image/png", buffer: PNG_1X1 });
  const multiDialog = pa.getByRole("dialog");
  await multiDialog.getByRole("button", { name: "Добавить ещё файл" }).click();
  // В диалоге появляется свой input выбора файла — второй на странице.
  // MIME-тип не сообщаем (как Yandex при выборе некоторых картинок):
  // превью в диалоге обязано определить картинку по сигнатуре байтов
  await pa.locator('input[type="file"]').nth(1).setInputFiles({ name: MULTI_2, buffer: PNG_1X1 });
  check(
    "мультивложение: превью в диалоге — обе картинки (MIME не сообщён)",
    await multiDialog.locator("img").nth(1).waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );
  await multiDialog.getByRole("button", { name: "Добавить ещё файл" }).click();
  await pa.locator('input[type="file"]').nth(1).setInputFiles({ name: MULTI_3, mimeType: "image/png", buffer: PNG_1X1 });
  await multiDialog.getByPlaceholder("Подпись (необязательно)").fill(MULTI_CAPTION);
  await multiDialog.getByRole("button", { name: "Отправить" }).click();
  const allAt = async (page) =>
    (
      await Promise.all(
        [MULTI_1, MULTI_2, MULTI_3].map((name) =>
          page.locator(`img[alt="${name}"]`).first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false),
        ),
      )
    ).every(Boolean);
  check("мультивложение: все 3 файла у отправителя", await allAt(pa));
  check("мультивложение: все 3 файла у получателя", await allAt(pb));
  // Альбом — одно сообщение: подпись встречается ровно один раз, а не по разу на файл
  check(
    "мультивложение: подпись одна на все файлы (у получателя)",
    await pb.getByText(MULTI_CAPTION).count().then((n) => n === 1),
  );
  check(
    "мультивложение: превью в списке чатов — первый файл «+2»",
    await pb.locator("aside").getByText(`${MULTI_1} +2`).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false),
  );

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
