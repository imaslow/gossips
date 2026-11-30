/**
 * E2E-криптография на WebCrypto — примитивы и ключевой материал.
 *
 * Модуль не знает про форматы сообщений: они и сессии ratchet живут в lib/e2e.
 * Здесь:
 * - ключевой материал устройства (identity ECDH + signing ECDSA + signed prekey,
 *   DeviceKeyMaterial) и пул одноразовых prekeys — в IndexedDB;
 * - X3DH: общий секрет SK = DH1‖DH2‖DH3[‖DH4] и его развёртка в AES-ключ;
 * - symmetric ratchet: корни цепочек из SK (HKDF) и детерминированные ключи
 *   сообщений MK_n = HMAC-цепочка (self-healing: компрометация MK не раскрывает
 *   соседние ключи);
 * - отпечатки, подписи prekeys, AES-GCM seal/open, base64.
 */

import type { PrekeyInfo } from "./types";

const IDB_NAME = "gossips-crypto";
const IDB_STORE = "identity";
/** Ключ identity до мульти-девайса; используется только для миграции. */
const IDB_LEGACY_KEY_ID = "ecdh-p256";
/** Префикс ключа пула одноразовых prekeys устройства в той же object store. */
const IDB_PREKEY_PREFIX = "prekeys:";

/** Ключ материала в IndexedDB: отдельный набор ключей на каждое устройство. */
function identityKeyId(deviceId: string): string {
  return `device:${deviceId}`;
}
const ECDH_PARAMS: EcKeyImportParams = { name: "ECDH", namedCurve: "P-256" };
const ECDSA_PARAMS: EcKeyImportParams = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_SIGN: EcdsaParams = { name: "ECDSA", hash: "SHA-256" };
/** Info для HKDF — отделяет наши сессионные секреты от любых других. */
const X3DH_INFO = "gossips-x3dh-v1";

/** ECDH-пара (identity, signed prekey, одноразовый prekey). */
export interface IdentityKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

/**
 * Полный набор ключей устройства (X3DH-инфраструктура).
 * Приватные ключи неизвлекаемые — в IndexedDB хранятся только как CryptoKey.
 */
export interface DeviceKeyMaterial {
  /** Identity-пара ECDH P-256 — корень доверия устройства. */
  identity: IdentityKeyPair;
  /** Signing-пара ECDSA P-256 — подписывает prekeys, её raw входит в отпечаток. */
  signing: CryptoKeyPair;
  /** Среднесрочный prekey ECDH P-256; его публичная часть публикуется с подписью. */
  signedPrekey: IdentityKeyPair;
  /** Подпись raw(signedPrekey.publicKey) ключом signing.privateKey (base64). */
  prekeySignature: string;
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

async function loadFromStore(key: string): Promise<unknown | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const request = tx.objectStore(IDB_STORE).get(key);
    request.onsuccess = () => resolve((request.result as unknown | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function storeIdentity(deviceId: string, material: DeviceKeyMaterial): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(material, identityKeyId(deviceId));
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

/** Запись в store до X3DH: голая identity-пара. */
interface LegacyIdentityRecord {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

function isIdentityPair(value: unknown): value is LegacyIdentityRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    "publicKey" in value &&
    "privateKey" in value &&
    !("identity" in value)
  );
}

function isKeyMaterial(value: unknown): value is DeviceKeyMaterial {
  return (
    typeof value === "object" &&
    value !== null &&
    "identity" in value &&
    "signing" in value &&
    "signedPrekey" in value
  );
}

/** Достраиваем запись до полного материала: signing-пара + signed prekey с подписью. */
async function upgradeToKeyMaterial(identity: IdentityKeyPair): Promise<DeviceKeyMaterial> {
  const signing = await crypto.subtle.generateKey(ECDSA_PARAMS, false, ["sign", "verify"]);
  const signedPrekeyGen = await crypto.subtle.generateKey(ECDH_PARAMS, false, ["deriveBits"]);
  const signedPrekeyRaw = await crypto.subtle.exportKey("raw", signedPrekeyGen.publicKey);
  const signature = await crypto.subtle.sign(ECDSA_SIGN, signing.privateKey, signedPrekeyRaw);
  return {
    identity,
    signing,
    signedPrekey: {
      publicKey: signedPrekeyGen.publicKey,
      privateKey: signedPrekeyGen.privateKey,
    },
    prekeySignature: toBase64(signature),
  };
}

/**
 * Материал устройства из IndexedDB; при отсутствии — миграция:
 * - запись X3DH-эпохи без signing-дополнения достраивается до полного набора;
 * - до-мультидевайсная пара (одна на браузер) перепривязывается к устройству,
 *   чтобы связка ключей на сервере и локальный набор не разъехались.
 */
async function loadKeyMaterial(deviceId: string): Promise<DeviceKeyMaterial | null> {
  const own = await loadFromStore(identityKeyId(deviceId));
  if (isKeyMaterial(own)) {
    return own;
  }
  const legacy = await loadFromStore(IDB_LEGACY_KEY_ID);
  const identity: IdentityKeyPair | null = isIdentityPair(own)
    ? { publicKey: own.publicKey, privateKey: own.privateKey }
    : isIdentityPair(legacy)
      ? { publicKey: legacy.publicKey, privateKey: legacy.privateKey }
      : null;
  if (!identity) {
    return null;
  }
  const material = await upgradeToKeyMaterial(identity);
  await storeIdentity(deviceId, material);
  await deleteFromStore(IDB_LEGACY_KEY_ID);
  return material;
}

// ---------- Identity ----------

/**
 * Single-flight на загрузку/генерацию материала: параллельные вызовы (например,
 * двойной mount эффекта в StrictMode) должны получить ОДИН набор ключей. Иначе
 * гонка «прочитали-пусто → сгенерировали свою» даст два набора: на сервер уйдёт
 * один, в IndexedDB останется другой — и расшифровка рассыплется.
 */
/** Single-flight на набор ключей: один на каждое устройство (см. комментарий выше). */
const materialPromises = new Map<string, Promise<DeviceKeyMaterial>>();

/**
 * Возвращает полный набор ключей устройства: загружает из IndexedDB
 * (достраивая старые записи) или генерирует новый (приватные ключи
 * неизвлекаемы — export невозможен даже у нас).
 */
export function ensureKeyMaterial(deviceId: string): Promise<DeviceKeyMaterial> {
  let promise = materialPromises.get(deviceId);
  if (!promise) {
    promise = loadKeyMaterial(deviceId).then(async (stored) => {
      if (stored) {
        return stored;
      }
      const identityGen = await crypto.subtle.generateKey(ECDH_PARAMS, false, ["deriveBits"]);
      const material = await upgradeToKeyMaterial({
        publicKey: identityGen.publicKey,
        privateKey: identityGen.privateKey,
      });
      await storeIdentity(deviceId, material);
      return material;
    });
    // при ошибке сбрасываем кэш, чтобы следующий вызов попробовал заново
    promise.catch(() => materialPromises.delete(deviceId));
    materialPromises.set(deviceId, promise);
  }
  return promise;
}

/** Публичный ключ в base64 (raw, 65 байт) — то, что публикуется на сервер. */
export async function exportPublicKeyBase64(pair: IdentityKeyPair): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return toBase64(raw);
}

/** Signing-публичный ключ ECDSA (base64 raw). */
export async function exportSigningPublicKeyBase64(material: DeviceKeyMaterial): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", material.signing.publicKey);
  return toBase64(raw);
}

/** Публичная часть signed prekey (base64 raw) — публикуется вместе с подписью. */
export async function exportSignedPrekeyBase64(material: DeviceKeyMaterial): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", material.signedPrekey.publicKey);
  return toBase64(raw);
}

/**
 * Отпечаток устройства: base64(SHA-256(identityRaw ‖ signingRaw)) — safety number
 * для верификации. Включает оба корневых ключа: подмена любого из них меняет отпечаток.
 */
export async function fingerprintOf(material: DeviceKeyMaterial): Promise<string> {
  const identityRaw = await crypto.subtle.exportKey("raw", material.identity.publicKey);
  const signingRaw = await crypto.subtle.exportKey("raw", material.signing.publicKey);
  const both = new Uint8Array(identityRaw.byteLength + signingRaw.byteLength);
  both.set(new Uint8Array(identityRaw), 0);
  both.set(new Uint8Array(signingRaw), identityRaw.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", both);
  return toBase64(digest);
}

/** Проверяет подпись signed prekey в X3DH-бандле signing-ключом устройства. */
export async function verifyPrekeySignature(bundle: {
  signingKey: string;
  signedPrekey: { publicKey: string; signature: string };
}): Promise<boolean> {
  const verifyKey = await crypto.subtle.importKey(
    "raw",
    fromBase64(bundle.signingKey),
    ECDSA_PARAMS,
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    ECDSA_SIGN,
    verifyKey,
    fromBase64(bundle.signedPrekey.signature),
    fromBase64(bundle.signedPrekey.publicKey),
  );
}

/** Отпечаток для сверки по телефону: группы по 6 символов (как safety number в Signal). */
export function formatFingerprint(fingerprint: string): string {
  return fingerprint.replace(/(.{6})/g, "$1 ").trim();
}

// ---------- Одноразовые prekeys (X3DH) ----------

/** Запись пула: keyId, под которым приватник опубликован на сервере. */
interface StoredPrekeyEntry {
  keyId: string;
  pair: IdentityKeyPair;
}

function prekeyPoolId(deviceId: string): string {
  return `${IDB_PREKEY_PREFIX}${deviceId}`;
}

async function loadPrekeys(deviceId: string): Promise<StoredPrekeyEntry[]> {
  const stored = await loadFromStore(prekeyPoolId(deviceId));
  return Array.isArray(stored) ? (stored as StoredPrekeyEntry[]) : [];
}

async function savePrekeys(deviceId: string, entries: StoredPrekeyEntry[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(entries, prekeyPoolId(deviceId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Генерирует пачку одноразовых prekeys: публичные части — к публикации на сервер,
 * приватники остаются в IndexedDB (нужны получателю для DH4 при расшифровке X3DH).
 */
export async function generatePrekeyBatch(deviceId: string, count: number): Promise<PrekeyInfo[]> {
  const existing = await loadPrekeys(deviceId);
  const fresh: StoredPrekeyEntry[] = [];
  const published: PrekeyInfo[] = [];
  for (let i = 0; i < count; i++) {
    const keyId = crypto.randomUUID();
    const generated = await crypto.subtle.generateKey(ECDH_PARAMS, false, ["deriveBits"]);
    const pair: IdentityKeyPair = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
    };
    fresh.push({ keyId, pair });
    published.push({ keyId, publicKey: await exportPublicKeyBase64(pair) });
  }
  await savePrekeys(deviceId, [...existing, ...fresh]);
  return published;
}

/**
 * Приватник одноразового prekey по keyId; запись изымается из пула (одноразовость).
 * Вернёт null, если такого keyId нет — сервер мог выдать ключ, который мы не помним
 * (например, пул переносили между браузерами).
 */
export async function takePrekeyPrivate(
  deviceId: string,
  keyId: string,
): Promise<IdentityKeyPair | null> {
  const entries = await loadPrekeys(deviceId);
  const found = entries.find((entry) => entry.keyId === keyId) ?? null;
  if (found) {
    await savePrekeys(
      deviceId,
      entries.filter((entry) => entry.keyId !== keyId),
    );
  }
  return found?.pair ?? null;
}

// ---------- X3DH ----------

/** Публичный материал устройства-получателя — из проверенного X3DH-бандла. */
export interface X3dhPeerDevice {
  deviceId: string;
  /** Identity-публичный ключ ECDH (base64). */
  identityKey: string;
  /** Публичная часть signed prekey (base64). */
  signedPrekeyPublicKey: string;
  /** Публичная часть одноразового prekey, если сервер выдал его в бандле. */
  oneTimePrekeyPublicKey?: string;
  /** keyId одноразового prekey — уходит в бокс, получатель найдёт приватник. */
  oneTimePrekeyId?: string;
}

/** Результат прогона X3DH: AES-ключ первого сообщения + сырой секрет SK. */
export interface X3dhSharedSecret {
  /** Ключ для шифрования первого сообщения сессии (HKDF от SK по X3DH_INFO). */
  key: CryptoKey;
  /** Сырой общий секрет SK = DH1‖DH2‖DH3[‖DH4] — корень цепочек ratchet. */
  sk: Uint8Array<ArrayBuffer>;
}

/** ECDH → 256 бит общего секрета. */
async function deriveShared(privateKey: CryptoKey, publicKey: CryptoKey): Promise<ArrayBuffer> {
  return crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
}

/** Склеивает DH-последовательность в IKM (сырой SK). */
function concatParts(parts: ArrayBuffer[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const ikm = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    ikm.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return ikm;
}

/** HKDF-SHA-256 (нулевая соль, заданный info) → 256 бит. */
async function hkdfBits(ikm: Uint8Array<ArrayBuffer>, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const ikmKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode(info) },
    ikmKey,
    256,
  );
  return new Uint8Array(bits);
}

/** Склеивает DH-последовательность и натягивает HKDF-SHA-256 до ключа AES-GCM. */
async function hkdfToAes(parts: ArrayBuffer[]): Promise<X3dhSharedSecret> {
  const sk = concatParts(parts);
  const ikmKey = await crypto.subtle.importKey("raw", sk, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: new TextEncoder().encode(X3DH_INFO),
    },
    ikmKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, sk };
}

/**
 * X3DH на стороне отправителя: общий секрет
 *   SK = DH1‖DH2‖DH3[‖DH4],
 *   DH1 = DH(мой identity, signed prekey собеседника),
 *   DH2 = DH(эфемерный ключ, identity собеседника),
 *   DH3 = DH(эфемерный ключ, signed prekey собеседника),
 *   DH4 = DH(эфемерный ключ, одноразовый prekey собеседника) — если пул не пуст.
 * Одноразовый prekey может отсутствовать (пул исчерпан) — тогда DH4 нет, X3DH
 * деградирует до 3-DH; обе стороны понимают это по наличию opk в боксе.
 */
export async function x3dhInitiate(
  material: DeviceKeyMaterial,
  peer: Omit<X3dhPeerDevice, "deviceId">,
): Promise<X3dhSharedSecret & { ephPublic: string; opkId?: string }> {
  const ephemeral = await crypto.subtle.generateKey(ECDH_PARAMS, true, ["deriveBits"]);
  const peerIdentity = await importPublicKey(peer.identityKey);
  const peerSignedPrekey = await importPublicKey(peer.signedPrekeyPublicKey);
  const parts = [
    await deriveShared(material.identity.privateKey, peerSignedPrekey), // DH1
    await deriveShared(ephemeral.privateKey, peerIdentity), // DH2
    await deriveShared(ephemeral.privateKey, peerSignedPrekey), // DH3
  ];
  let opkId: string | undefined;
  if (peer.oneTimePrekeyPublicKey) {
    const peerOneTime = await importPublicKey(peer.oneTimePrekeyPublicKey);
    parts.push(await deriveShared(ephemeral.privateKey, peerOneTime)); // DH4
    opkId = peer.oneTimePrekeyId;
  }
  const { key, sk } = await hkdfToAes(parts);
  const ephRaw = await crypto.subtle.exportKey("raw", ephemeral.publicKey);
  return { key, sk, ephPublic: toBase64(ephRaw), opkId };
}

/**
 * Восстанавливает SK получателя по заголовку бокса: те же DH, зеркально.
 * DH1 строится на ПРИВАТНОМ signed prekey устройства, DH4 — на приватнике
 * одноразового prekey из локального пула (изымается: ключ одноразовый).
 */
export async function x3dhRespond(
  material: DeviceKeyMaterial,
  deviceId: string,
  header: { ik: string; eph: string; opk?: string },
): Promise<X3dhSharedSecret> {
  const senderIdentity = await importPublicKey(header.ik);
  const senderEphemeral = await importPublicKey(header.eph);
  const parts = [
    await deriveShared(material.signedPrekey.privateKey, senderIdentity), // DH1
    await deriveShared(material.identity.privateKey, senderEphemeral), // DH2
    await deriveShared(material.signedPrekey.privateKey, senderEphemeral), // DH3
  ];
  if (header.opk) {
    const oneTime = await takePrekeyPrivate(deviceId, header.opk);
    if (!oneTime) {
      throw new Error("Приватник одноразового prekey не найден — расшифровка невозможна");
    }
    parts.push(await deriveShared(oneTime.privateKey, senderEphemeral)); // DH4
  }
  return hkdfToAes(parts);
}

// ---------- Symmetric ratchet ----------

/**
 * Разворачивает SK сессии X3DH в пару корней цепочек:
 * "out" — инициатор→респондент, "in" — обратно. Инициатор шлёт на out
 * и принимает на in; респондент зеркально — обе стороны получают
 * одинаковые байты корней.
 */
export async function ratchetRoots(
  sk: Uint8Array<ArrayBuffer>,
  initiator: boolean,
): Promise<{ sendRoot: Uint8Array<ArrayBuffer>; recvRoot: Uint8Array<ArrayBuffer> }> {
  const out = await hkdfBits(sk, "gossips-ratchet|out");
  const incoming = await hkdfBits(sk, "gossips-ratchet|in");
  return initiator
    ? { sendRoot: out, recvRoot: incoming }
    : { sendRoot: incoming, recvRoot: out };
}

const CHAIN_MESSAGE = 0x01;
const CHAIN_NEXT = 0x02;

async function importChainKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

async function hmacByte(key: CryptoKey, byte: number): Promise<Uint8Array<ArrayBuffer>> {
  const sig = await crypto.subtle.sign("HMAC", key, new Uint8Array([byte]));
  return new Uint8Array(sig);
}

/** CK_n цепочки: n шагов HMAC-SHA-256 от корня. Детерминировано — любой индекс. */
async function chainKeyAt(root: Uint8Array<ArrayBuffer>, index: number): Promise<Uint8Array<ArrayBuffer>> {
  let ck = root;
  for (let i = 0; i < index; i++) {
    ck = await hmacByte(await importChainKey(ck), CHAIN_NEXT);
  }
  return ck;
}

/**
 * Ключ сообщения MK_n = HMAC-SHA-256(CK_n, 0x01) → AES-GCM.
 * MK нельзя вычислить из MK другого сообщения (HMAC односторонний) —
 * компрометация одного ключа сообщения не раскрывает остальные.
 */
export async function chainMessageKey(root: Uint8Array<ArrayBuffer>, index: number): Promise<CryptoKey> {
  const ck = await chainKeyAt(root, index);
  const mk = await hmacByte(await importChainKey(ck), CHAIN_MESSAGE);
  return crypto.subtle.importKey("raw", mk, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

// ---------- DH ratchet (Double Ratchet, v=7) ----------

/** Info-строки домена DH-ratchet: root KDF и развёртка root → CK цепочки. */
const RATCHET7_ROOT_INFO = "gossips-ratchet7|root";
const RATCHET7_CHAIN_INFO = "gossips-ratchet7|chain";

/**
 * Root KDF DH-ratchet: HKDF-SHA-256, соль = прежний root, IKM = выход DH.
 * Обе стороны получают одинаковые байты: DH симметричен, root до шага общий.
 * Каждый шаг ratchet даёт секрет, не выводимый из прежних без приватного DH-ключа.
 */
export async function ratchet7RootKdf(
  root: Uint8Array<ArrayBuffer>,
  dhOut: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const ikmKey = await crypto.subtle.importKey("raw", dhOut, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: root, info: new TextEncoder().encode(RATCHET7_ROOT_INFO) },
    ikmKey,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * CK цепочки из root. На каждый root — одна цепочка: направление определяется
 * позицией протокола (кто сгенерировал DH-пару шага), а не меткой — обе стороны
 * вычисляют одинаковые байты. Порядок цепочек чередуется: инициатор root1 шлёт,
 * root2 принимает, root3 шлёт; реципиент зеркально.
 */
export async function ratchet7ChainKey(
  root: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return hkdfBits(root, RATCHET7_CHAIN_INFO);
}

/**
 * Свежая DH-пара ratchet: приватник неизвлекаемый (в IDB хранится как CryptoKey),
 * публичный — base64 для конверта сообщения.
 */
export async function generateRatchetPair(): Promise<{
  privateKey: CryptoKey;
  publicKeyBase64: string;
}> {
  const pair = await crypto.subtle.generateKey(ECDH_PARAMS, false, ["deriveBits"]);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return { privateKey: pair.privateKey, publicKeyBase64: toBase64(new Uint8Array(raw)) };
}

/** ECDH(приватник ratchet, публичный ratchet пира в base64) → 32 байта DH-выхода. */
export async function dhRatchet(privateKey: CryptoKey, publicKeyBase64: string): Promise<Uint8Array<ArrayBuffer>> {
  const shared = await deriveShared(privateKey, await importPublicKey(publicKeyBase64));
  return new Uint8Array(shared);
}

/** Сырые байты MK = HMAC(CK, 0x01) — для skipped-хранилища DH-ratchet. */
export async function chainMkBytes(ck: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return hmacByte(await importChainKey(ck), CHAIN_MESSAGE);
}

/** MK одного шага цепочки: HMAC(CK, 0x01) → AES-GCM (тот же домен, что у v=5/v=6). */
export async function chainMkFrom(ck: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const mk = await chainMkBytes(ck);
  return crypto.subtle.importKey("raw", mk, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Следующий CK: HMAC(CK, 0x02) — цепочка движется только вперёд. */
export async function chainAdvance(ck: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return hmacByte(await importChainKey(ck), CHAIN_NEXT);
}

/** Короткий стабильный хэш identity-публичного ключа — ключ сессии внутри записи устройства. */
export async function identityKeyHash(identityKeyBase64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", fromBase64(identityKeyBase64));
  return toHex(new Uint8Array(digest)).slice(0, 16);
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** AES-GCM seal/open — общие для всех форматов сообщений. */
export async function seal(key: CryptoKey, plaintext: string): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

export async function open(key: CryptoKey, box: { iv: string; ct: string }): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(box.iv) },
    key,
    fromBase64(box.ct),
  );
  return new TextDecoder().decode(plain);
}

export async function importPublicKey(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64(base64), ECDH_PARAMS, false, []);
}

/** Legacy-схемы (v=1..v=3): общий секрет напрямую из ECDH с эфемерным ключом. */
export async function deriveAesKey(privateKey: CryptoKey, publicKey: CryptoKey): Promise<CryptoKey> {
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

export function toBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ---------- Общий доступ к хранилищу (сессии сообщений — в lib/e2e) ----------

/** Произвольная запись из object store "identity" — сессии хранятся там же, с префиксом. */
export async function idbGet(key: string): Promise<unknown | null> {
  return loadFromStore(key);
}

export async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Удаление записи из object store (сборка кэшей, отзыв ключей). */
export async function idbDelete(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
