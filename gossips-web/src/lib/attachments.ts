import { getValidAccessToken } from "./session";

/**
 * Вложения сообщений. Файл шифруется на устройстве случайным file key
 * (AES-GCM 256) до отправки — сервер и gateway видят только шифротекст.
 * Ссылка на вложение едёт в обычном E2E-сообщении: его plaintext — JSON
 * с id вложения и file key, поэтому доставка идёт теми же цепочками
 * (личный Double Ratchet / групповые Sender Keys).
 */

/** Потолок тела вложения — зеркалит дефолт gossips.attachments.max-bytes в app-сервисе. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** MIME-тип по умолчанию, если файл его не сообщил. */
export const DEFAULT_MIME_TYPE = "application/octet-stream";

/** Префикс MIME изображений — проверка «это картинка» (вложения, аватары, альбомы). */
export const IMAGE_MIME_PREFIX = "image/";

/** MIME JPEG после конвертации HEIF. */
export const JPEG_MIME_TYPE = "image/jpeg";

/** HEIF-семейство (HEIC): Safari рендерит, Chrome/Yandex — нет → конвертируем при отправке. */
const HEIF_MIMES: readonly string[] = ["image/heic", "image/heif"];

/** Бренды ISO-BMFF, означающие HEIF-контейнер (HEIC и варианты). */
const HEIF_BRANDS: readonly string[] = ["heic", "heix", "hevc", "hevx", "mif1", "msf1"];

/** HEIF-типы, которые надо проверять декодированием перед показом в <img>. */
const HEIF_FAMILY: readonly string[] = ["image/heic", "image/heif", "image/heif-sequence", "image/heic-sequence"];

/**
 * Определяет тип картинки по магическим байтам содержимого.
 * Страховка от браузеров/ОС, которые не сообщают file.type:
 * PNG/JPEG/GIF/BMP/WebP имеют фиксированные сигнатуры в начале файла.
 */
export function sniffImageMime(head: Uint8Array): string | null {
  const startsWith = (sig: number[], offset = 0): boolean =>
    sig.every((b, i) => head[offset + i] === b);
  if (head.length >= 4 && startsWith([0x89, 0x50, 0x4e, 0x47])) {
    return "image/png";
  }
  if (head.length >= 3 && startsWith([0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (head.length >= 6 && startsWith([0x47, 0x49, 0x46, 0x38]) && (head[4] === 0x39 || head[4] === 0x37)) {
    return "image/gif";
  }
  if (head.length >= 2 && startsWith([0x42, 0x4d])) {
    return "image/bmp";
  }
  if (head.length >= 12 && startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  // HEIF (HEIC): ISO-BMFF-контейнер — бокс 'ftyp' (с offset 4) с HEIF-брендом
  if (head.length >= 12 && startsWith([0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = String.fromCharCode(head[8], head[9], head[10], head[11]);
    if (HEIF_BRANDS.includes(brand)) {
      return "image/heic";
    }
  }
  // TIFF (little- и big-endian)
  if (head.length >= 4 && (startsWith([0x49, 0x49, 0x2a, 0x00]) || startsWith([0x4d, 0x4d, 0x00, 0x2a]))) {
    return "image/tiff";
  }
  return null;
}

/** MIME-тип для отправки: заявленный браузером, при пустом — по сигнатуре байтов. */
export async function resolveAttachmentMime(file: File): Promise<string> {
  if (file.type) {
    return file.type;
  }
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  return sniffImageMime(head) ?? DEFAULT_MIME_TYPE;
}

/** Сообщение о превышении лимита — размер считается из MAX_ATTACHMENT_BYTES. */
export function attachmentTooLargeMessage(): string {
  return `Файл больше ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} МБ`;
}

/** Маркер типа в JSON-теле сообщения-вложения. */
const ATTACHMENT_TYPE = "gossips.file";

/** Маркер типа «альбом»: несколько файлов одним сообщением с общей подписью. */
const ATTACHMENT_SET_TYPE = "gossips.files";

/** Plaintext сообщения-вложения (шифруется в обычном конверте сообщения). */
export interface AttachmentMeta {
  /** Маркер типа — всегда ATTACHMENT_TYPE. */
  t: string;
  /** id вложения на сервере. */
  aid: string;
  /** file key, base64 (AES-GCM 256). */
  k: string;
  /** IV, base64. */
  iv: string;
  /** Исходное имя файла. */
  n: string;
  /** Исходный MIME-тип. */
  m: string;
  /** Размер шифротекста, байт. */
  s: number;
  /** Подпись к вложению (опционально, как в Telegram/WhatsApp). */
  c?: string;
}

/** Ответ upload-эндпоинта. */
export interface AttachmentRef {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Перекодирует изображение в JPEG средствами браузера (canvas).
 * Возвращает null, если этот браузер изображение декодировать не смог.
 */
export async function transcodeImageToJpeg(source: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(source);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context || bitmap.width === 0 || bitmap.height === 0) {
        return null;
      }
      context.drawImage(bitmap, 0, 0);
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((blob) => resolve(blob), JPEG_MIME_TYPE, 0.92),
      );
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/**
 * Перекодирует HEIF (HEIC) в JPEG. Сначала нативный путь (Safari умеет),
 * при неудаче — свежий libheif через WASM (heic-to): декодирует даже там, где
 * браузер не умеет (Chrome/Yandex), включая современные HEIC с iPhone,
 * которые старый heic2any не парсит. null — декодировать не удалось вообще,
 * отправляем оригинал как есть (Safari-получатели его откроют).
 */
export async function transcodeHeifToJpeg(source: Blob): Promise<Blob | null> {
  const native = await transcodeImageToJpeg(source);
  if (native) {
    return native;
  }
  try {
    // Ленивая загрузка: chunk с libheif/WASM тянется только для HEIF-файлов.
    const { heicTo } = await import("heic-to");
    return await heicTo({ blob: source, type: JPEG_MIME_TYPE, quality: 0.92 });
  } catch {
    return null;
  }
}

/** Нужна ли отправке конвертация в JPEG (HEIF-семейство). */
export function requiresTranscode(mime: string): boolean {
  return HEIF_MIMES.includes(mime);
}

/**
 * Шифрует файл: случайный file key + случайный IV, AES-GCM.
 * Возвращает тело для загрузки и метаданные для JSON-сообщения.
 */
export async function encryptAttachment(
  file: Blob,
): Promise<{ body: Blob; keyB64: string; ivB64: string }> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    await file.arrayBuffer(),
  );
  const rawKey = await crypto.subtle.exportKey("raw", key);
  return { body: new Blob([ciphertext]), keyB64: toBase64(new Uint8Array(rawKey)), ivB64: toBase64(iv) };
}

/**
 * Загружает шифротекст вложения в диалог. Автор — владелец токена.
 * MIME-тип берётся из тела части — передайте его через Blob ({@link Blob#type}).
 */
export async function uploadAttachment(
  conversationId: string,
  fileName: string,
  body: Blob,
): Promise<AttachmentRef> {
  const form = new FormData();
  form.append("file", body, fileName);
  const token = await getValidAccessToken();
  const response = await fetch(`/api/conversations/${conversationId}/attachments`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const error = (await response.json()) as { message?: string };
      if (error.message) {
        message = error.message;
      }
    } catch {
      // тела нет — оставляем "HTTP <status>"
    }
    throw new Error(message);
  }
  return (await response.json()) as AttachmentRef;
}

/**
 * Собирает plaintext сообщения-вложения. Непустая подпись едёт в поле `c`
 * внутри того же JSON — получатели рендерят её из метаданных, отдельным
 * сообщением подпись не шлём. Пустая подпись не записывается вообще.
 */
export function buildAttachmentMessage(meta: AttachmentMeta, caption?: string): string {
  const trimmed = caption?.trim();
  return JSON.stringify(trimmed ? { ...meta, c: trimmed } : meta);
}

/** Валидность тела одного файла вложения (общая часть разбора обоих форматов). */
function isAttachmentMeta(parsed: Record<string, unknown>): boolean {
  return (
    typeof parsed.aid === "string" &&
    typeof parsed.k === "string" &&
    typeof parsed.iv === "string" &&
    typeof parsed.n === "string" &&
    typeof parsed.m === "string"
  );
}

/**
 * Собирает plaintext сообщения с несколькими файлами одной отправкой
 * (альбом): общий массив метаданных и одна общая подпись. Получатели на
 * старом формате такое сообщение не разберут (покажут как текст), поэтому
 * одиночные вложения по-прежнему едут форматом gossips.file.
 */
export function buildAttachmentSetMessage(metas: AttachmentMeta[], caption?: string): string {
  const trimmed = caption?.trim();
  return JSON.stringify(
    trimmed
      ? { t: ATTACHMENT_SET_TYPE, items: metas, c: trimmed }
      : { t: ATTACHMENT_SET_TYPE, items: metas },
  );
}

/** Разобранное вложение: файлы (1..N) и общая подпись, если была. */
export interface ParsedAttachment {
  items: AttachmentMeta[];
  caption?: string;
}

/**
 * Разбирает plaintext сообщения: вложение это (одиночный формат или
 * альбом) или обычный текст. Любая ошибка разбора — null (текст как есть).
 */
export function parseAttachmentText(plain: string): ParsedAttachment | null {
  if (!plain.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(plain) as Record<string, unknown> & Partial<AttachmentMeta>;
    if (parsed.t === ATTACHMENT_TYPE && isAttachmentMeta(parsed)) {
      const meta = parsed as AttachmentMeta;
      return { items: [meta], caption: meta.c || undefined };
    }
    if (
      parsed.t === ATTACHMENT_SET_TYPE &&
      Array.isArray(parsed.items) &&
      parsed.items.length > 0 &&
      parsed.items.every((item) => isAttachmentMeta(item as Record<string, unknown>))
    ) {
      const caption = typeof parsed.c === "string" ? parsed.c.trim() : "";
      return { items: parsed.items as AttachmentMeta[], caption: caption || undefined };
    }
    return null;
  } catch {
    return null;
  }
}

/** Метка одного файла вложения. */
export function attachmentLabel(meta: AttachmentMeta): string {
  return meta.m.startsWith(IMAGE_MIME_PREFIX) ? `📷 ${meta.n}` : `📎 ${meta.n}`;
}

/** Подпись вложения для превью в списке чатов: первый файл, хвост очереди — «+N». */
export function attachmentSummary(parsed: ParsedAttachment): string {
  const first = attachmentLabel(parsed.items[0]);
  return parsed.items.length > 1 ? `${first} +${parsed.items.length - 1}` : first;
}

/** Результат расшифровки вложения: объектный URL и итоговый тип (сигнатура побеждает). */
export interface ResolvedAttachment {
  url: string;
  image: boolean;
}

/** Кэш расшифрованных тел: результат живёт в памяти страницы. */
const resolvedCache = new Map<string, Promise<ResolvedAttachment>>();

/**
 * Скачивает шифротекст вложения и расшифровывает его file key'ем.
 * Тип картинки определяется по сигнатуре байтов даже если в сообщении
 * записался application/octet-stream. Результат кэшируется по aid.
 */
export function resolveAttachment(conversationId: string, meta: AttachmentMeta): Promise<ResolvedAttachment> {
  const cached = resolvedCache.get(meta.aid);
  if (cached) {
    return cached;
  }
  const promise = (async (): Promise<ResolvedAttachment> => {
    const token = await getValidAccessToken();
    const response = await fetch(
      `/api/conversations/${conversationId}/attachments/${meta.aid}`,
      token ? { headers: { Authorization: `Bearer ${token}` } } : {},
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const ciphertext = await response.arrayBuffer();
    const key = await crypto.subtle.importKey(
      "raw",
      fromBase64(meta.k) as BufferSource,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(meta.iv) as BufferSource },
      key,
      ciphertext,
    );
    // Сигнатура расшифрованных байтов достовернее заявленного MIME:
    // браузер отправителя мог не сообщить file.type
    const sniffed = sniffImageMime(new Uint8Array(plain.slice(0, 12)));
    let imageType = sniffed ?? (meta.m.startsWith(IMAGE_MIME_PREFIX) ? meta.m : null);
    // HEIF-семейство: декодируется не везде. Проверяем декодированием —
    // если этот браузер не смог, честнее карточка файла, чем битая картинка
    if (imageType !== null && HEIF_FAMILY.includes(imageType)) {
      try {
        await createImageBitmap(new Blob([plain]));
      } catch {
        imageType = null;
      }
    }
    return {
      url: URL.createObjectURL(new Blob([plain], { type: imageType ?? meta.m })),
      image: imageType !== null,
    };
  })();
  resolvedCache.set(meta.aid, promise);
  return promise;
}
