/**
 * E2E-криптография на WebCrypto.
 *
 * Схема: identity-пара ECDH P-256 (приватный ключ неизвлекаем и живёт только в IndexedDB),
 * публикуется на сервер по одной на каждое устройство связки (см. lib/device).
 * Каждое сообщение шифруется свежей эфемерной парой:
 *   keyDevice = ECDH(ephPriv, pub устройства получателя)
 * Личный формат v=3: копия текста зашивается на КАЖДОЕ устройство собеседника
 * и на каждое своё (массив boxes с deviceId) — см. encryptMessage.
 * Текст шифруется AES-GCM; в content уходит base64(JSON) по спеке app-api.yml.
 *
 * Групповые сообщения (v=3) — один сеансовый ключ на сообщение, зашитый на ключ
 * каждого УСТРОЙСТВА каждого участника (см. encryptGroupMessage): сервер хранит
 * одну строку, читать её может любое устройство участника своей копией.
 *
 * Forward secrecy: эфемерная пара одноразовая, компрометация identity-ключа
 * не раскрывает уже отправленные сообщения.
 */

const IDB_NAME = "gossips-crypto";
const IDB_STORE = "identity";
/** Ключ identity до мульти-девайса; используется только для миграции. */
const IDB_LEGACY_KEY_ID = "ecdh-p256";

/** Ключ пары в IndexedDB: отдельная identity-пара на каждое устройство. */
function identityKeyId(deviceId: string): string {
  return `device:${deviceId}`;
}
const ECDH_PARAMS: EcKeyImportParams = { name: "ECDH", namedCurve: "P-256" };
const PAYLOAD_VERSION = 1;

export interface IdentityKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

interface MessagePayload {
  v: number;
  /** Эфемерный публичный ключ (base64 raw) — собеседник строит из него общий секрет. */
  eph: string;
  /** Копия для собеседника. */
  toPeer: { iv: string; ct: string };
  /** Копия для автора (читаемая после перезахода). */
  toSelf: { iv: string; ct: string };
}

/** Копия шифротекста, зашитая на ключ конкретного устройства. */
interface DeviceBox {
  /** deviceId устройства-получателя копии. */
  d: string;
  iv: string;
  ct: string;
}

/**
 * Формат личного сообщения (v=3, мульти-девайс): тело шифруется отдельно под
 * КАЖДОЕ устройство собеседника и под каждое своё — получатель ищет копию
 * по своему deviceId. Своя копия нужна, чтобы история читалась с любого
 * устройства связки, а не только с отправившего.
 */
interface MessagePayloadV3 {
  v: number;
  eph: string;
  /** Копии: все устройства собеседника + каждое своё. */
  boxes: DeviceBox[];
}

/**
 * Формат группового сообщения: тело шифруется ОДИН раз на случайный
 * сеансовый ключ MK, а MK зашивается отдельно на ключи устройств участников
 * (включая автора — чтобы читать историю с любого устройства).
 * ECDH(ephPriv, pub устройства) == ECDH(priv устройства, ephPub) — тот же
 * трюк, что и в личном формате.
 *
 * v=2 (legacy, один ключ на пользователя): keys — username -> box.
 * v=3 (мульти-девайс): deviceKeys — username -> deviceId -> box.
 */
interface GroupPayload {
  v: number;
  eph: string;
  iv: string;
  ct: string;
  /** v=2: username -> зашитый сеансовый ключ {iv, ct}. */
  keys?: Record<string, { iv: string; ct: string }>;
  /** v=3: username -> deviceId -> зашитый сеансовый ключ {iv, ct}. */
  deviceKeys?: Record<string, Record<string, { iv: string; ct: string }>>;
}

/** Контекст расшифровки: isOwn — сообщение текущего пользователя. */
export interface DecryptContext {
  isOwn: boolean;
  /** Логин получателя (для группового формата — ключ его копии в keys). */
  username: string;
  /** deviceId текущего устройства — своя копия в v=3 ищется по нему. */
  deviceId: string;
}

// ---------- IndexedDB ----------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadFromStore(key: string): Promise<IdentityKeyPair | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const request = tx.objectStore(IDB_STORE).get(key);
    request.onsuccess = () => resolve((request.result as IdentityKeyPair) ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function storeIdentity(deviceId: string, pair: IdentityKeyPair): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(pair, identityKeyId(deviceId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteFromStore(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Пара устройства из IndexedDB; при отсутствии — миграция до-мультидевайсной
 * пары (она одна на браузер): перепривязываем её к устройству, чтобы связка
 * ключей на сервере и локальная пара не разъехались.
 */
async function loadIdentity(deviceId: string): Promise<IdentityKeyPair | null> {
  const own = await loadFromStore(identityKeyId(deviceId));
  if (own) {
    return own;
  }
  const legacy = await loadFromStore(IDB_LEGACY_KEY_ID);
  if (!legacy) {
    return null;
  }
  await storeIdentity(deviceId, legacy);
  await deleteFromStore(IDB_LEGACY_KEY_ID);
  return legacy;
}

// ---------- Identity ----------

/**
 * Single-flight на загрузку/генерацию пары: параллельные вызовы (например,
 * двойной mount эффекта в StrictMode) должны получить ОДНУ пару. Иначе гонка
 * «прочитали-пусто → сгенерировали свою» даст две пары: на сервер уйдёт одна,
 * в IndexedDB останется другая — и расшифровка рассыплется.
 */
/** Single-flight на пару: одна на каждое устройство (см. loadIdentity про гонки). */
const identityPromises = new Map<string, Promise<IdentityKeyPair>>();

/**
 * Возвращает identity-пару заданного устройства: загружает из IndexedDB
 * или генерирует новую (приватный ключ неизвлекаем — export невозможен даже у нас).
 */
export function ensureIdentity(deviceId: string): Promise<IdentityKeyPair> {
  let promise = identityPromises.get(deviceId);
  if (!promise) {
    promise = loadIdentity(deviceId).then(async (stored) => {
      if (stored) {
        return stored;
      }
      const generated = await crypto.subtle.generateKey(ECDH_PARAMS, false, ["deriveBits"]);
      const pair: IdentityKeyPair = {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
      };
      await storeIdentity(deviceId, pair);
      return pair;
    });
    // при ошибке сбрасываем кэш, чтобы следующий вызов попробовал заново
    promise.catch(() => identityPromises.delete(deviceId));
    identityPromises.set(deviceId, promise);
  }
  return promise;
}

/** Публичный ключ в base64 (raw, 65 байт) — то, что публикуется на сервер. */
export async function exportPublicKeyBase64(pair: IdentityKeyPair): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return toBase64(raw);
}

/** Отпечаток публичного ключа: base64(SHA-256(raw)) — safety number для верификации. */
export async function fingerprintOf(pair: IdentityKeyPair): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const digest = await crypto.subtle.digest("SHA-256", raw);
  return toBase64(digest);
}

/** Отпечаток для сверки по телефону: группы по 6 символов (как safety number в Signal). */
export function formatFingerprint(fingerprint: string): string {
  return fingerprint.replace(/(.{6})/g, "$1 ").trim();
}

// ---------- Сообщения ----------

/**
 * Шифрует plaintext для списка устройств-получателей (v=3).
 * Копия зашивается на публичный ключ КАЖДОГО устройства из списка —
 * для личного сообщения это вся связка собеседника плюс вся своя связка
 * (история читается с любого устройства, а не только с отправившего).
 * Возвращает base64(JSON) — значение для content с encrypted=true.
 */
export async function encryptMessage(
  recipients: { deviceId: string; publicKey: string }[],
  plaintext: string,
): Promise<string> {
  const ephemeral = await crypto.subtle.generateKey(ECDH_PARAMS, true, ["deriveBits"]);
  const ephPublicRaw = await crypto.subtle.exportKey("raw", ephemeral.publicKey);

  const boxes: DeviceBox[] = [];
  for (const device of recipients) {
    const devicePublic = await importPublicKey(device.publicKey);
    const key = await deriveAesKey(ephemeral.privateKey, devicePublic);
    boxes.push({ d: device.deviceId, ...(await seal(key, plaintext)) });
  }

  const payload: MessagePayloadV3 = {
    v: 3,
    eph: toBase64(ephPublicRaw),
    boxes,
  };
  return toBase64(new TextEncoder().encode(JSON.stringify(payload)));
}

/**
 * Шифрует plaintext для группы (v=3): члены со связками опубликованных
 * устройств (автор обязан быть в списке — иначе он не прочитает свою же историю
 * с других устройств). Сеансовый ключ зашивается на КАЖДОЕ устройство КАЖДОГО
 * участника: тело одно, расходы — только на обёртки.
 * Возвращает base64(JSON) — значение для content с encrypted=true.
 */
export async function encryptGroupMessage(
  members: { username: string; devices: { deviceId: string; publicKey: string }[] }[],
  plaintext: string,
): Promise<string> {
  const ephemeral = await crypto.subtle.generateKey(ECDH_PARAMS, true, ["deriveBits"]);
  const ephPublicRaw = await crypto.subtle.exportKey("raw", ephemeral.publicKey);

  // Сеансовый ключ: телеграмма одна на всех, расходы на N шифрований — только на обёртки
  const messageKeyBytes = crypto.getRandomValues(new Uint8Array(32));
  const messageKey = await crypto.subtle.importKey("raw", messageKeyBytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    messageKey,
    new TextEncoder().encode(plaintext),
  );

  const deviceKeys: GroupPayload["deviceKeys"] = {};
  for (const member of members) {
    const perDevice: Record<string, { iv: string; ct: string }> = {};
    for (const device of member.devices) {
      const devicePublic = await importPublicKey(device.publicKey);
      const wrapKey = await deriveAesKey(ephemeral.privateKey, devicePublic);
      perDevice[device.deviceId] = await seal(wrapKey, toBase64(messageKeyBytes));
    }
    deviceKeys[member.username] = perDevice;
  }

  const payload: GroupPayload = {
    v: 3,
    eph: toBase64(ephPublicRaw),
    iv: toBase64(iv),
    ct: toBase64(ct),
    deviceKeys,
  };
  return toBase64(new TextEncoder().encode(JSON.stringify(payload)));
}

/**
 * Расшифровывает content сообщения.
 * v=3 + boxes — личное: копия для deviceId текущего устройства.
 * v=3 + deviceKeys — групповое: копия для username -> deviceId получателя.
 * v=1: isOwn выбирает toSelf/toPeer.
 * v=2 (legacy): keys — копия для username получателя.
 */
export async function decryptMessage(
  myPair: IdentityKeyPair,
  contentBase64: string,
  context: DecryptContext,
): Promise<string> {
  const parsed = JSON.parse(
    new TextDecoder().decode(fromBase64(contentBase64)),
  ) as MessagePayload & MessagePayloadV3 & GroupPayload;
  const ephPublic = await importPublicKey(parsed.eph);
  // Для всех схем общий секрет один: ECDH(ephPriv, мой публичный) == ECDH(мой приватный, ephPub)
  const key = await deriveAesKey(myPair.privateKey, ephPublic);

  if (parsed.v === 3) {
    if (parsed.boxes) {
      const box = parsed.boxes.find((b) => b.d === context.deviceId);
      if (!box) {
        throw new Error("Нет зашитой копии для этого устройства");
      }
      return open(key, box);
    }
    const box = parsed.deviceKeys?.[context.username]?.[context.deviceId];
    if (!box) {
      throw new Error("Нет зашитой копии ключа для этого устройства");
    }
    return decryptGroupBody(key, box, parsed);
  }

  if (parsed.v === 2) {
    const box = parsed.keys?.[context.username];
    if (!box) {
      throw new Error("Нет зашитой копии ключа для этого участника");
    }
    return decryptGroupBody(key, box, parsed);
  }

  if (parsed.v !== PAYLOAD_VERSION) {
    throw new Error(`Неизвестная версия шифросообщения: ${parsed.v}`);
  }
  const box = context.isOwn ? parsed.toSelf : parsed.toPeer;
  return open(key, box);
}

/** Распаковывает сеансовый ключ боксом и им расшифровывает тело группового сообщения. */
async function decryptGroupBody(
  key: CryptoKey,
  box: { iv: string; ct: string },
  parsed: GroupPayload,
): Promise<string> {
  const wrappedKeyBase64 = await open(key, box);
  const messageKey = await crypto.subtle.importKey(
    "raw",
    fromBase64(wrappedKeyBase64),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(parsed.iv) },
    messageKey,
    fromBase64(parsed.ct),
  );
  return new TextDecoder().decode(plain);
}

async function seal(key: CryptoKey, plaintext: string): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

async function open(key: CryptoKey, box: { iv: string; ct: string }): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(box.iv) },
    key,
    fromBase64(box.ct),
  );
  return new TextDecoder().decode(plain);
}

async function importPublicKey(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64(base64), ECDH_PARAMS, false, []);
}

async function deriveAesKey(privateKey: CryptoKey, publicKey: CryptoKey): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: publicKey },
    privateKey,
    256,
  );
  return crypto.subtle.importKey("raw", shared, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

// ---------- base64 ----------

function toBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
