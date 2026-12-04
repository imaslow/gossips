/**
 * Форматы E2E-сообщений и сессии ratchet поверх примитивов lib/crypto.
 *
 * Личные сообщения (v=7, Double Ratchet): с каждым устройством-получателем
 * (включая свои — для мульти-девайс истории) живёт сессия в IndexedDB. Первое
 * сообщение — X3DH-init; база цепочки — DH с signed prekey пира, дальше
 * корень ротируется DH обменами (root KDF), цепочки симметрично ratchet'ятся
 * MK_n = HMAC(CK_n, 0x01), CK_{n+1} = HMAC(CK_n, 0x02). Пропуски по индексу
 * (out-of-order страницы истории) закрываются skipped-окном.
 *
 * Групповые сообщения (v=6, Sender Keys): своя HMAC-цепочка на группу,
 * дистрибуция ключа через dist один раз, ротация при смене состава.
 *
 * Восстановление после рассинхрона: повторный X3DH-init от того же identity
 * при живой сессии принимается как новая сессия (отправитель потерял свою
 * половину и начал заново); приём бокса без init при отсутствующей сессии
 * или утеря приватника опубликованного prekey включает self-heal устройства —
 * отзыв текущего устройства и публикация связки под новым deviceId, чтобы
 * отправители выполнили X3DH-init (см. healMyDevice).
 *
 * Legacy-расшифровка v=1..v=6 сохранена — история читается после обновлений.
 */

import {
  chainAdvance,
  chainMessageKey,
  chainMkBytes,
  chainMkFrom,
  deriveAesKey,
  dhRatchet,
  exportPublicKeyBase64,
  generateRatchetPair,
  idbGet,
  idbPut,
  identityKeyHash,
  importPublicKey,
  open,
  ratchet7ChainKey,
  ratchet7RootKdf,
  ratchetRoots,
  seal,
  toBase64,
  fromBase64,
  x3dhInitiate,
  x3dhRespond,
  idbDelete,
} from "./crypto";
import type { DeviceKeyMaterial, X3dhPeerDevice } from "./crypto";
import { myDeviceId, rotateDeviceId } from "./device";
import { publishMyKey, revokeDevice } from "./keys";

// ---------- Кэш расшифрованных текстов ----------

/**
 * DH-ratchet (v=7) гарантирует forward secrecy: ключ прочитанного сообщения
 * уничтожается, повторно расшифровать его нельзя. История у нас перечитывается
 * с сервера (страницы, перезагрузка), поэтому результат каждой успешной
 * расшифровки кэшируется в IndexedDB по хэшу контента (он уникален: IV
 * случайный). Окно ограничено — старшие записи вытесняются.
 */
const PTC_PREFIX = "ptc:";
const PTC_INDEX_KEY = "ptc:index";
const PTC_MAX_ENTRIES = 2000;

async function contentHashHex(contentBase64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", fromBase64(contentBase64));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function cachePlaintext(hash: string, plaintext: string): Promise<void> {
  await idbPut(PTC_PREFIX + hash, plaintext);
  const index = ((await idbGet(PTC_INDEX_KEY)) as string[] | null) ?? [];
  index.push(hash);
  if (index.length > PTC_MAX_ENTRIES) {
    const stale = index.splice(0, index.length - PTC_MAX_ENTRIES);
    await Promise.all(stale.map((h) => idbDelete(PTC_PREFIX + h)));
  }
  await idbPut(PTC_INDEX_KEY, index);
}

// ---------- Форматы ----------

/** Зашитая копия под устройство (v=3 legacy/v=4/v=5): заголовок + шифротекст. */
interface X3dhBox {
  d: string;
  /** Эфемерный публичный ключ отправителя (base64) — только X3DH-init боксы. */
  eph?: string;
  /** keyId одноразового prekey получателя — только X3DH-init боксы. */
  opk?: string;
  /** Индекс ключа цепочки ratchet — только боксы с установленной сессией. */
  n?: number;
  iv: string;
  ct: string;
}

/**
 * v=5 личное (ratchet): sd — устройство отправителя, ik — его identity-публичный
 * ключ. Бокс с n — по установленной сессии; бокс с eph/opk — X3DH-init (n=0),
 * получатель создаёт сессию на лету. Сессии ведутся по (отправитель, его ik) —
 * ротация identity собеседника не убивает историю старой сессии.
 */
interface MessagePayloadV5 {
  v: 5;
  sd: string;
  ik: string;
  boxes: X3dhBox[];
}

/**
 * v=6 групповое (Sender Keys): у каждого устройства-участника свой ключ
 * отправителя на группу (корень CK_0, детерминированная HMAC-цепочка MK_n —
 * как в личном ratchet). Тело на MK_n. Ключ отправителя доставляется
 * устройствам один раз — боксом dist (X3DH на их бандл), дальше сообщения
 * идут чистой цепочкой. gen — поколение ключа: при смене состава группы
 * отправитель ротирует ключ, корни старых поколений хранятся для истории.
 */
interface GroupPayloadV6 {
  v: 6;
  g: string;
  sd: string;
  ik: string;
  gen: number;
  n: number;
  iv: string;
  ct: string;
  /** deviceId -> обёртка CK_0 для устройств, которым ключ ещё не доставлен. */
  dist?: Record<string, { eph: string; opk?: string; iv: string; ct: string }>;
}

/**
 * v=7 личное (Double Ratchet): sd — устройство отправителя, ik — его
 * identity-публичный ключ. Каждый бокс несёт rk — публичный ratchet-ключ
 * отправителя эпохи бокса (цепочки устройств могут быть на разных эпохах),
 * n — индекс MK в цепочке, eph/opk — только X3DH-init первого сообщения.
 * Ротация корня: DH(rkSendPriv, новый rk пира) → root KDF → новые цепочки;
 * пропуски по индексу кэшируются в skipped (окно 200 ключей).
 */
interface MessagePayloadV7 {
  v: 7;
  sd: string;
  ik: string;
  boxes: V7Box[];
}

interface V7Box {
  d: string;
  /** Публичный ratchet-ключ отправителя, соответствующий цепочке этого бокса. */
  rk: string;
  n: number;
  /** Эфемерный ключ X3DH — только init первого сообщения сессии. */
  eph?: string;
  /** keyId одноразового prekey получателя — только init. */
  opk?: string;
  iv: string;
  ct: string;
}

/** Контекст расшифровки сообщения. */
export interface DecryptContext {
  isOwn: boolean;
  /** Логин текущего пользователя (ключ его копии в групповых форматах). */
  username: string;
  /** Логин автора сообщения (для v=5 — владелец сессии). */
  senderUsername: string;
  /** deviceId текущего устройства — своя копия ищется по нему. */
  deviceId: string;
  /** id группы (только групповые сообщения v=6). */
  groupId?: string;
}

// ---------- Сессии ratchet ----------

/** Состояние одной сессии (одна пара identity-ключей устройств). */
interface SessionState {
  sendRoot: Uint8Array<ArrayBuffer>;
  sendN: number;
  recvRoot: Uint8Array<ArrayBuffer>;
  recvN: number;
  /** identity-публичный ключ пира (base64) — контроль привязки сессии. */
  peerIdentityKey: string;
  /** Мы инициировали сессию (первый X3DH шли мы). */
  initiator: boolean;
  updatedAt: number;
}

/** Запись сессий устройства пира: ключ — хэш identity ключа (своя или чужая ротация). */
interface SessionRecord {
  byIk: Record<string, SessionState>;
}

function sessionRecordKey(username: string, deviceId: string): string {
  return `session:${username}:${deviceId}`;
}

async function loadSessionRecord(username: string, deviceId: string): Promise<SessionRecord> {
  const stored = await idbGet(sessionRecordKey(username, deviceId));
  if (typeof stored !== "object" || stored === null || !("byIk" in stored)) {
    return { byIk: {} };
  }
  // Из IDB корни возвращаются как Uint8Array<ArrayBufferLike> — нормализуем.
  const record = stored as SessionRecord;
  for (const state of Object.values(record.byIk)) {
    state.sendRoot = new Uint8Array(state.sendRoot);
    state.recvRoot = new Uint8Array(state.recvRoot);
  }
  return record;
}

async function saveSessionRecord(username: string, deviceId: string, record: SessionRecord): Promise<void> {
  await idbPut(sessionRecordKey(username, deviceId), record);
}

// ---------- Self-heal устройства ----------

/**
 * Опубликованная связка устройства и его локальный ключевой материал разъехались
 * (утерян приватник опубликованного одноразового prekey; отправитель ведёт
 * ratchet-сессию, которой в нашем хранилище нет). Приём безвозвратно сломан:
 * каждое новое сообщение не расшифруется ни с eph, ни без. Чиним сами —
 * отзываем текущее устройство и публикуем связку под НОВЫМ deviceId: у
 * отправителей появится устройство без сессии, они выполнят X3DH-init,
 * переписка продолжится. Одно сообщение-детонатор останется непрочитанным.
 * Перезагрузка страницы после публикации — контекст (deviceId, сессии) подхватит
 * новый идентификатор целиком.
 */
let healInFlight: Promise<void> | null = null;

function healMyDevice(reason: string): void {
  if (healInFlight) {
    return;
  }
  healInFlight = (async () => {
    const oldDeviceId = myDeviceId();
    console.warn(`e2e: self-heal устройства (${reason}): отзыв ${oldDeviceId}, публикация нового`);
    rotateDeviceId();
    try {
      await revokeDevice(oldDeviceId);
    } catch (e) {
      console.warn("e2e: прежнее устройство не отозвано (продолжаем)", e);
    }
    try {
      await publishMyKey({ forcePrekeys: true });
    } catch (e) {
      console.error("e2e: публикация нового устройства не удалась", e);
      healInFlight = null;
      return;
    }
    setTimeout(() => location.reload(), 1500);
  })();
}

// ---------- Сессии DH ratchet (v=7) ----------

/** Пропущенный ключ цепочки: MK, зашитый по (rk эпохи, индекс) — для out-of-order. */
interface SkippedKey {
  rk: string;
  n: number;
  mk: Uint8Array<ArrayBuffer>;
}

/** Максимальный размер skipped-окна на сессию; старшие ключи вытесняются. */
const MAX_SKIPPED_KEYS = 200;

/**
 * Состояние Double Ratchet сессии (одна пара устройств, одна пара identity).
 * root — последний общий корень; ckSend/ckRecv — текущие цепочки; rkSend —
 * наша DH-пара текущей эпохи (приватник в IDB как неизвлекаемый CryptoKey),
 * rkRecvPub — публичный ratchet-ключ пира (null у инициатора до первого ответа).
 */
interface Session7State {
  root: Uint8Array<ArrayBuffer>;
  ckSend: Uint8Array<ArrayBuffer>;
  ckRecv: Uint8Array<ArrayBuffer> | null;
  rkSendPriv: CryptoKey;
  rkSendPub: string;
  rkRecvPub: string | null;
  sendN: number;
  recvN: number;
  skipped: SkippedKey[];
  /** identity-публичный ключ пира (base64) — контроль привязки сессии. */
  peerIdentityKey: string;
  updatedAt: number;
}

/** Запись v=7-сессий устройства пира: ключ — хэш identity ключа (своя или чужая ротация). */
interface Session7Record {
  byIk: Record<string, Session7State>;
}

function session7RecordKey(username: string, deviceId: string): string {
  return `session7:${username}:${deviceId}`;
}

async function loadSession7Record(username: string, deviceId: string): Promise<Session7Record> {
  const stored = await idbGet(session7RecordKey(username, deviceId));
  if (typeof stored !== "object" || stored === null || !("byIk" in stored)) {
    return { byIk: {} };
  }
  // Из IDB байтовые массивы возвращаются с ArrayBufferLike — нормализуем.
  const record = stored as Session7Record;
  for (const state of Object.values(record.byIk)) {
    state.root = new Uint8Array(state.root);
    state.ckSend = new Uint8Array(state.ckSend);
    state.ckRecv = state.ckRecv === null ? null : new Uint8Array(state.ckRecv);
    state.skipped = (state.skipped ?? []).map((s) => ({ ...s, mk: new Uint8Array(s.mk) }));
  }
  return record;
}

async function saveSession7Record(username: string, deviceId: string, record: Session7Record): Promise<void> {
  await idbPut(session7RecordKey(username, deviceId), record);
}

/**
 * Есть ли v=7-сессия с устройством под нашим текущим identity.
 * Вызывается перед отправкой: бандл X3DH тянем только для устройств без сессии
 * (каждый бандл сжигает одноразовый prekey на сервере).
 */
export async function hasSession(
  username: string,
  deviceId: string,
  myIdentityHash: string,
): Promise<boolean> {
  const record = await loadSession7Record(username, deviceId);
  return myIdentityHash in record.byIk;
}

/**
 * Identity-ключ пира, на который создана наша v=7-сессия с устройством;
 * null — сессии нет. Отправитель сверяет его со свежей связкой: смена identity
 * под прежним deviceId (пересоздание ключей получателя) делает сессию мёртвой
 * — без сверки отправитель слал бы продолжение ratchet на старые ключи, а
 * получатель не смог бы расшифровать (нет сессии, в боксе нет X3DH-init).
 */
export async function sessionPeerIdentity(
  username: string,
  deviceId: string,
  myIdentityHash: string,
): Promise<string | null> {
  const record = await loadSession7Record(username, deviceId);
  return record.byIk[myIdentityHash]?.peerIdentityKey ?? null;
}

// ---------- Sender Keys групп ----------

/** Моя цепочка отправителя на группу: корень CK_0, следующий индекс, поколение. */
interface GroupSenderState {
  root: Uint8Array<ArrayBuffer>;
  n: number;
  gen: number;
}

function groupSenderKey(groupId: string): string {
  return `gsk:${groupId}`;
}

function groupDistKey(groupId: string): string {
  return `gsd:${groupId}`;
}

/** Корень цепочки отправителя, который мы храним как получатель (по поколению). */
function groupRecvKey(groupId: string, senderUsername: string, senderDeviceId: string, gen: number): string {
  return `grk:${groupId}:${senderUsername}:${senderDeviceId}:${gen}`;
}

async function getGroupSenderState(groupId: string): Promise<GroupSenderState | null> {
  const stored = await idbGet(groupSenderKey(groupId));
  if (typeof stored !== "object" || stored === null || !("root" in stored)) {
    return null;
  }
  const state = stored as GroupSenderState;
  return { root: new Uint8Array(state.root), n: state.n, gen: state.gen };
}

async function saveGroupSenderState(groupId: string, state: GroupSenderState): Promise<void> {
  await idbPut(groupSenderKey(groupId), state);
}

/** Устройства группы, которым мы уже доставили наш ключ отправителя (deviceId[]). */
async function getGroupDelivered(groupId: string): Promise<Set<string>> {
  const stored = await idbGet(groupDistKey(groupId));
  return new Set(Array.isArray(stored) ? (stored as string[]) : []);
}

async function saveGroupDelivered(groupId: string, delivered: Set<string>): Promise<void> {
  await idbPut(groupDistKey(groupId), [...delivered]);
}

/**
 * Доставлен ли нашему устройству-получателю ключ отправителя. Вызывается
 * перед отправкой: бандл X3DH нужен только устройствам из complement множества
 * (каждый бандл сжигает одноразовый prekey).
 */
export async function isGroupKeyDelivered(groupId: string, deviceId: string): Promise<boolean> {
  return (await getGroupDelivered(groupId)).has(deviceId);
}

/**
 * Ротация ключа отправителя при смене состава группы: новое поколение,
 * маркеры доставки сбрасываются — следующее сообщение разошлёт новый ключ
 * всем. Корни старых поколений у получателей сохраняются — история читается.
 */
export async function rotateGroupSenderKey(groupId: string): Promise<void> {
  const previous = await getGroupSenderState(groupId);
  const root = crypto.getRandomValues(new Uint8Array(32));
  await saveGroupSenderState(groupId, { root, n: 0, gen: (previous?.gen ?? -1) + 1 });
  await saveGroupDelivered(groupId, new Set());
}

// ---------- Шифрование ----------

/** Получатель личного сообщения: устройство плюс, при отсутствии сессии, его бандл. */
export interface PersonalRecipient {
  username: string;
  deviceId: string;
  /** X3DH-бандл устройства (подпись проверена) — обязателен, если нет сессии. */
  bundle?: X3dhPeerDevice;
}

/**
 * Шифрует личное plaintext (v=7, Double Ratchet): для каждого получателя —
 * бокс на MK из его цепочки сессии. Сессия без бокса-init создаётся на лету:
 * X3DH (eph/opk в боксе), свежая DH-пара ratchet, root = KDF(SK, DH(RK_A,
 * signedPrekey пира)) — пир восстановит его приватником своего SPK. Ротация
 * корня происходит только на приёме: отправка продолжает текущую цепочку,
 * поэтому rk в боксе всегда соответствует зашитому MK. Свои устройства
 * проходят тот же путь. Возвращает base64(JSON) — content с encrypted=true.
 */
export async function encryptPersonalMessage(
  material: DeviceKeyMaterial,
  myDeviceId: string,
  recipients: PersonalRecipient[],
  plaintext: string,
): Promise<string> {
  const ik = await exportPublicKeyBase64(material.identity);
  const myHash = await identityKeyHash(ik);
  const boxes: V7Box[] = [];
  for (const recipient of recipients) {
    const record = await loadSession7Record(recipient.username, recipient.deviceId);
    // Сессия, созданная на иную identity пира (он пересоздал ключи под прежним
    // deviceId), мертва: продолжать её цепочку бессмысленно — пир не расшифрует.
    // Свежий бандл в получателе — сигнал пересоздать сессию через X3DH-init.
    const stored = record.byIk[myHash];
    let state: Session7State | undefined =
      stored && (!recipient.bundle || stored.peerIdentityKey === recipient.bundle.identityKey)
        ? stored
        : undefined;
    if (!state) {
      if (!recipient.bundle) {
        throw new Error(`Нет сессии и нет бандла для устройства ${recipient.deviceId}`);
      }
      const { sk, ephPublic, opkId } = await x3dhInitiate(material, recipient.bundle);
      const pair = await generateRatchetPair();
      const root1 = await ratchet7RootKdf(
        sk,
        await dhRatchet(pair.privateKey, recipient.bundle.signedPrekeyPublicKey),
      );
      const ckSend = await ratchet7ChainKey(root1);
      state = {
        root: root1,
        ckSend,
        ckRecv: null,
        rkSendPriv: pair.privateKey,
        rkSendPub: pair.publicKeyBase64,
        rkRecvPub: null,
        sendN: 0,
        recvN: 0,
        skipped: [],
        peerIdentityKey: recipient.bundle.identityKey,
        updatedAt: Date.now(),
      };
      const messageKey = await chainMkFrom(ckSend);
      boxes.push({
        d: recipient.deviceId,
        rk: pair.publicKeyBase64,
        eph: ephPublic,
        ...(opkId ? { opk: opkId } : {}),
        n: 0,
        ...(await seal(messageKey, plaintext)),
      });
      state.sendN = 1;
      state.ckSend = await chainAdvance(ckSend);
      record.byIk[myHash] = state;
      await saveSession7Record(recipient.username, recipient.deviceId, record);
      continue;
    }
    // Сессия есть: продолжаем текущую цепочку отправки этого устройства.
    const messageKey = await chainMkFrom(state.ckSend);
    boxes.push({
      d: recipient.deviceId,
      rk: state.rkSendPub,
      n: state.sendN,
      ...(await seal(messageKey, plaintext)),
    });
    state.sendN += 1;
    state.ckSend = await chainAdvance(state.ckSend);
    state.updatedAt = Date.now();
    await saveSession7Record(recipient.username, recipient.deviceId, record);
  }
  const payload: MessagePayloadV7 = { v: 7, sd: myDeviceId, ik, boxes };
  const encoded = toBase64(new TextEncoder().encode(JSON.stringify(payload)));
  // Своя копия: на устройстве-отправителе расшифровать её нельзя (initiator не
  // может rewind свою же send-цепочку), а читать приходится — превью в списке
  // чатов и история после перезагрузки. Плейнтекст известен при отправке — кэшируем.
  await cachePlaintext(await contentHashHex(encoded), plaintext);
  return encoded;
}

/**
 * Шифрует plaintext для группы (v=6, Sender Keys): тело — на ключе MK_n из
 * нашей цепочки отправителя на эту группу. Устройствам, которым наш ключ ещё
 * не доставлен, в dist зашивается CK_0 (X3DH на их бандл) — дальше они читают
 * чистую цепочку. Свои прочие устройства проходят тот же путь. Участники с
 * исчерпанным пулом prekeys не получат dist — дочитаются после ротации.
 * Возвращает base64(JSON) — значение для content с encrypted=true.
 */
export async function encryptGroupMessage(
  material: DeviceKeyMaterial,
  myDeviceId: string,
  groupId: string,
  members: { username: string; devices: { deviceId: string; bundle?: X3dhPeerDevice }[] }[],
  plaintext: string,
): Promise<string> {
  const ik = await exportPublicKeyBase64(material.identity);
  const state = (await getGroupSenderState(groupId)) ?? (await createGroupSenderState(groupId));
  const messageKey = await chainMessageKey(state.root, state.n);
  const sealed = await seal(messageKey, plaintext);
  state.n += 1;
  await saveGroupSenderState(groupId, state);

  // Дистрибуция ключа устройствам без него: один раз, а не на каждое сообщение
  const delivered = await getGroupDelivered(groupId);
  const dist: GroupPayloadV6["dist"] = {};
  for (const member of members) {
    for (const device of member.devices) {
      if (device.deviceId === myDeviceId || delivered.has(device.deviceId)) {
        continue;
      }
      if (!device.bundle) {
        throw new Error(`Нет бандла для дистрибуции ключа устройству ${device.deviceId}`);
      }
      const { key, ephPublic, opkId } = await x3dhInitiate(material, device.bundle);
      dist[device.deviceId] = {
        eph: ephPublic,
        ...(opkId ? { opk: opkId } : {}),
        ...(await seal(key, toBase64(state.root))),
      };
      delivered.add(device.deviceId);
    }
  }
  if (dist && Object.keys(dist).length > 0) {
    await saveGroupDelivered(groupId, delivered);
  }

  const payload: GroupPayloadV6 = {
    v: 6,
    g: groupId,
    sd: myDeviceId,
    ik,
    gen: state.gen,
    n: state.n - 1,
    iv: sealed.iv,
    ct: sealed.ct,
    ...(dist && Object.keys(dist).length > 0 ? { dist } : {}),
  };
  const encoded = toBase64(new TextEncoder().encode(JSON.stringify(payload)));
  // Своя копия группового сообщения на устройстве-отправителе читается из кэша
  // плейнтекстов (превью в списке чатов, история после перезагрузки).
  await cachePlaintext(await contentHashHex(encoded), plaintext);
  return encoded;
}

/** Первое поколение ключа отправителя на группу (gen=0). */
async function createGroupSenderState(groupId: string): Promise<GroupSenderState> {
  const root = crypto.getRandomValues(new Uint8Array(32));
  const state: GroupSenderState = { root, n: 0, gen: 0 };
  await saveGroupSenderState(groupId, state);
  await saveGroupDelivered(groupId, new Set());
  return state;
}

// ---------- Расшифровка ----------

/**
 * Расшифровывает content сообщения с кэшем плейнтекстов: повторное чтение
 * истории (страницы, перезагрузка) не трогает ratchet-состояние.
 */
export async function decryptMessage(
  material: DeviceKeyMaterial,
  contentBase64: string,
  context: DecryptContext,
): Promise<string> {
  const hash = await contentHashHex(contentBase64);
  const cached = await idbGet(PTC_PREFIX + hash);
  if (typeof cached === "string") {
    return cached;
  }
  const plaintext = await decryptMessageInner(material, contentBase64, context);
  await cachePlaintext(hash, plaintext);
  return plaintext;
}

/**
 * Расшифровывает content сообщения.
 * v=7 — личное Double Ratchet: сессия get-or-create по (sender, sd, ik).
 * v=5 — личное symmetric ratchet (legacy, история до DH-ratchet).
 * v=4 + boxes — личное X3DH (эпоха до ratchet).
 * v=4 + deviceKeys — групповое X3DH.
 * v=3 + boxes — личное (legacy): копия для deviceId текущего устройства.
 * v=3 + deviceKeys — групповое (legacy): копия для username -> deviceId.
 * v=1: isOwn выбирает toSelf/toPeer.
 * v=2 (legacy): keys — копия для username получателя.
 */
async function decryptMessageInner(
  material: DeviceKeyMaterial,
  contentBase64: string,
  context: DecryptContext,
): Promise<string> {
  // Структурный, а не дискриминированный тип: версии v=1..v=7 с разной формой
  // удобнее разбирать по наличию полей, чем сводить в union с кастами.
  const parsed = JSON.parse(
    new TextDecoder().decode(fromBase64(contentBase64)),
  ) as {
    v: number;
    sd?: string;
    ik?: string;
    eph?: string;
    iv?: string;
    ct?: string;
    toPeer?: { iv: string; ct: string };
    toSelf?: { iv: string; ct: string };
    boxes?: X3dhBox[];
    deviceKeys?: Record<string, Record<string, X3dhBox>>;
    keys?: Record<string, { iv: string; ct: string }>;
  };

  if (parsed.v === 7) {
    const box = (parsed.boxes as unknown as V7Box[] | undefined)?.find((b) => b.d === context.deviceId);
    if (!box) {
      throw new Error("Нет зашитой копии для этого устройства");
    }
    return decryptV7Box(material, parsed as unknown as MessagePayloadV7, box, context);
  }

  if (parsed.v === 5) {
    const box = parsed.boxes?.find((b) => b.d === context.deviceId);
    if (!box) {
      throw new Error("Нет зашитой копии для этого устройства");
    }
    return decryptV5Box(material, parsed as MessagePayloadV5, box, context);
  }

  if (parsed.v === 6) {
    return decryptV6(material, parsed as unknown as GroupPayloadV6, context);
  }

  if (parsed.v === 4) {
    if (Array.isArray(parsed.boxes)) {
      const box = parsed.boxes.find((b) => b.d === context.deviceId);
      if (!box) {
        throw new Error("Нет зашитой копии для этого устройства");
      }
      const { key } = await x3dhRespond(material, context.deviceId, {
        ik: parsed.ik ?? "",
        eph: box.eph ?? "",
        opk: box.opk,
      });
      return open(key, box);
    }
    const box = parsed.deviceKeys?.[context.username]?.[context.deviceId];
    if (!box) {
      throw new Error("Нет зашитой копии ключа для этого устройства");
    }
    const { key } = await x3dhRespond(material, context.deviceId, {
      ik: parsed.ik ?? "",
      eph: box.eph ?? "",
      opk: box.opk,
    });
    return decryptGroupBody(key, box, parsed);
  }

  if (!parsed.eph) {
    throw new Error(`Неизвестная версия шифросообщения: ${parsed.v}`);
  }
  const ephPublic = await importPublicKey(parsed.eph);
  // Для всех legacy-схем общий секрет один: ECDH(ephPriv, мой публичный) == ECDH(мой приватный, ephPub)
  const key = await deriveAesKey(material.identity.privateKey, ephPublic);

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

  if (parsed.v !== 1 || !parsed.toPeer || !parsed.toSelf) {
    throw new Error(`Неизвестная версия шифросообщения: ${parsed.v}`);
  }
  const box = context.isOwn ? parsed.toSelf : parsed.toPeer;
  return open(key, box);
}

/**
 * Расшифровка бокса v=7 (Double Ratchet). Порядок разбора:
 * 1. skipped-окно: поздние сообщения ушедшей эпохи читаются отсюда;
 * 2. текущая цепочка (rk бокса == rkRecvPub): догоняем индекс, пропуски — в skipped;
 * 3. новый rk пира: ротация корня — DH со своим rkSend, новая своя пара,
 *    root KDF дважды (recv-цепочка, затем send-цепочка);
 * инициатор до первого ответа (rkRecvPub == null) принимает rk как первый
 * ratchet пира. Сессию сохраняем только после успешной расшифровки.
 */
async function decryptV7Box(
  material: DeviceKeyMaterial,
  payload: MessagePayloadV7,
  box: V7Box,
  context: DecryptContext,
): Promise<string> {
  const record = await loadSession7Record(context.senderUsername, payload.sd);
  const ikHash = await identityKeyHash(payload.ik);
  let state = record.byIk[ikHash];

  // Гонка первых сообщений: оба инициализировали сессию одновременно.
  // Каноничной считаем сессию стороны с меньшим identity-ключом: она держит
  // свою, вторая принимает её init и отбрасывает свою (своё первое сообщение
  // при этом не расшифруется — редчайший случай, дальше переписка едина).
  const isRaceInit = !!state && state.rkRecvPub === null && !!box.eph;
  if (!state) {
    // Бокс без X3DH-init при отсутствующей сессии: отправитель ведёт ratchet,
    // которого у нас нет (сессия утеряна/не создалась). Его следующие сообщения
    // будут такими же — self-heal: новое устройство заставит его сделать init.
    if (!box.eph) {
      healMyDevice("бокс без X3DH-init при отсутствующей сессии");
    }
    state = await v7ReceiveInit(material, context, payload, box);
  } else if (isRaceInit) {
    const myIdentityPub = await exportPublicKeyBase64(material.identity);
    if (payload.ik < myIdentityPub) {
      state = await v7ReceiveInit(material, context, payload, box);
    } else {
      throw new Error("Гонка инициализации: сессия установлена нашим init, чужой init проигнорирован");
    }
  } else if (box.eph) {
    // Повторный X3DH-init от того же identity при живой сессии: отправитель
    // потерял свою половину сессии и начал X3DH заново (его send-слот пуст, а
    // наш receive-слот жив). Принимаем init как новую сессию: продолжение
    // старой корня мы всё равно не расшифруем, а ветка ротации ниже вычислила
    // бы ключи из устаревшего корня (AES-GCM-падение на каждом сообщении).
    state = await v7ReceiveInit(material, context, payload, box);
  } else if (state.rkRecvPub === null) {
    // Первый ответ пира: ротация корня на DH(RK_A, rk пира), затем свежая пара.
    const dhOut = await dhRatchet(state.rkSendPriv, box.rk);
    const root2 = await ratchet7RootKdf(state.root, dhOut);
    const ckRecv = await ratchet7ChainKey(root2);
    const pair = await generateRatchetPair();
    const root3 = await ratchet7RootKdf(root2, await dhRatchet(pair.privateKey, box.rk));
    const ckSend = await ratchet7ChainKey(root3);
    state.root = root3;
    state.ckRecv = ckRecv;
    state.ckSend = ckSend;
    state.rkSendPriv = pair.privateKey;
    state.rkSendPub = pair.publicKeyBase64;
    state.rkRecvPub = box.rk;
    state.sendN = 0;
    state.recvN = 0;
  } else if (state.rkRecvPub !== box.rk && !state.skipped.some((s) => s.rk === box.rk && s.n === box.n)) {
    // Новый ratchet-ключ пира: recv-цепочка из DH, send — на свежей паре.
    const dhOut = await dhRatchet(state.rkSendPriv, box.rk);
    const rootRecv = await ratchet7RootKdf(state.root, dhOut);
    const ckRecv = await ratchet7ChainKey(rootRecv);
    const pair = await generateRatchetPair();
    const rootSend = await ratchet7RootKdf(rootRecv, await dhRatchet(pair.privateKey, box.rk));
    const ckSend = await ratchet7ChainKey(rootSend);
    state.root = rootSend;
    state.ckRecv = ckRecv;
    state.ckSend = ckSend;
    state.rkSendPriv = pair.privateKey;
    state.rkSendPub = pair.publicKeyBase64;
    state.rkRecvPub = box.rk;
    state.sendN = 0;
    state.recvN = 0;
  }

  // Расшифровка MK по индексу: skipped, догон текущей цепочки или свежий ключ.
  const plaintext = await v7OpenAtIndex(state, box);
  state.updatedAt = Date.now();
  record.byIk[ikHash] = state;
  await saveSession7Record(context.senderUsername, payload.sd, record);
  return plaintext;
}

/**
 * Receive-init: первое сообщение сессии (бокс с eph). SK — X3DH-respond,
 * root1 = KDF(SK, DH(наш SPK, rk отправителя)), recv-цепочка из root1,
 * send-цепочка — на свежей паре от root2. Идентично вычисляется у пира
 * (initiator) — DH симметричен.
 */
async function v7ReceiveInit(
  material: DeviceKeyMaterial,
  context: DecryptContext,
  payload: MessagePayloadV7,
  box: V7Box,
): Promise<Session7State> {
  if (!box.eph) {
    throw new Error("Нет сессии с устройством отправителя");
  }
  const { sk } = await x3dhRespond(material, context.deviceId, {
    ik: payload.ik,
    eph: box.eph,
    opk: box.opk,
  }).catch((e: unknown) => {
    // Сервер выдал отправителю наш одноразовый prekey, а приватника его нет в
    // локальном пуле: опубликованная связка битая. Self-heal — новое устройство,
    // свежий пул; сообщение-детонатор не расшифруется (это уже невозможно).
    if (e instanceof Error && e.message.includes("Приватник одноразового prekey")) {
      healMyDevice("приватник опубликованного prekey утерян");
    }
    throw e;
  });
  const root1 = await ratchet7RootKdf(sk, await dhRatchet(material.signedPrekey.privateKey, box.rk));
  const ckRecv = await ratchet7ChainKey(root1);
  const pair = await generateRatchetPair();
  const root2 = await ratchet7RootKdf(root1, await dhRatchet(pair.privateKey, box.rk));
  const ckSend = await ratchet7ChainKey(root2);
  return {
    root: root2,
    ckSend,
    ckRecv,
    rkSendPriv: pair.privateKey,
    rkSendPub: pair.publicKeyBase64,
    rkRecvPub: box.rk,
    sendN: 0,
    recvN: 0,
    skipped: [],
    peerIdentityKey: payload.ik,
    updatedAt: Date.now(),
  };
}

/**
 * MK для бокса: skipped-запись забирается и удаляется; индекс старше
 * recvN догоняется с сохранением промежуточных MK в skipped (окно ограничено);
 * индекс младше recvN без skipped-записи — ключ выпал из окна.
 */
async function v7OpenAtIndex(state: Session7State, box: V7Box): Promise<string> {
  const skippedIndex = state.skipped.findIndex((s) => s.rk === box.rk && s.n === box.n);
  if (skippedIndex >= 0) {
    const [skipped] = state.skipped.splice(skippedIndex, 1);
    const key = await crypto.subtle.importKey(
      "raw",
      skipped.mk,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    return open(key, box);
  }
  if (box.n < state.recvN) {
    throw new Error("Ключ сообщения устарел (выпал из skipped-окна)");
  }
  if (!state.ckRecv) {
    throw new Error("Сессия ещё не установлена (нет цепочки приёма)");
  }
  let ck = state.ckRecv;
  for (let i = state.recvN; i < box.n; i++) {
    state.skipped.push({ rk: box.rk, n: i, mk: await chainMkBytes(ck) });
    if (state.skipped.length > MAX_SKIPPED_KEYS) {
      state.skipped.shift();
    }
    ck = await chainAdvance(ck);
  }
  const messageKey = await chainMkFrom(ck);
  state.ckRecv = await chainAdvance(ck);
  state.recvN = box.n + 1;
  return open(messageKey, box);
}

/**
 * Расшифровка бокса v=5 (legacy symmetric ratchet, эпоха до DH-ratchet).
 * Сессия ищется в старом хранилище v=5; при отсутствии бокс обязан быть
 * X3DH-init (eph) — тянем SK, создаём сессию и читаем MK_0.
 */
async function decryptV5Box(
  material: DeviceKeyMaterial,
  payload: MessagePayloadV5,
  box: X3dhBox,
  context: DecryptContext,
): Promise<string> {
  const record = await loadSessionRecord(context.senderUsername, payload.sd);
  const ikHash = await identityKeyHash(payload.ik);
  let state = record.byIk[ikHash];
  if (!state) {
    if (!box.eph) {
      throw new Error("Нет сессии с устройством отправителя");
    }
    const { sk } = await x3dhRespond(material, context.deviceId, {
      ik: payload.ik,
      eph: box.eph,
      opk: box.opk,
    });
    const roots = await ratchetRoots(sk, false);
    state = {
      sendRoot: roots.sendRoot,
      sendN: 0,
      recvRoot: roots.recvRoot,
      recvN: 0,
      peerIdentityKey: payload.ik,
      initiator: false,
      updatedAt: Date.now(),
    };
  }
  const messageIndex = box.n ?? 0;
  const messageKey = await chainMessageKey(state.recvRoot, messageIndex);
  const plaintext = await open(messageKey, box);
  state.recvN = Math.max(state.recvN, messageIndex + 1);
  state.updatedAt = Date.now();
  record.byIk[ikHash] = state;
  await saveSessionRecord(context.senderUsername, payload.sd, record);
  return plaintext;
}

/**
 * Расшифровка группового v=6 (Sender Keys): корень цепочки отправителя —
 * из локального хранилища по (группа, отправитель, устройство, поколение),
 * при отсутствии — из dist-бокса (X3DH, одноразово). Детерминированная
 * цепочка: любой порядок страниц истории читается. Корень сохраняем только
 * после успешной расшифровки.
 */
async function decryptV6(
  material: DeviceKeyMaterial,
  payload: GroupPayloadV6,
  context: DecryptContext,
): Promise<string> {
  const groupId = context.groupId ?? payload.g;
  const recvKey = groupRecvKey(groupId, context.senderUsername, payload.sd, payload.gen);
  const stored = await idbGet(recvKey);
  let root: Uint8Array<ArrayBuffer>;
  if (typeof stored === "object" && stored !== null && "root" in stored) {
    root = new Uint8Array((stored as { root: Uint8Array }).root);
  } else {
    const dist = payload.dist?.[context.deviceId];
    if (!dist) {
      throw new Error("Ключ отправителя для этой группы ещё не доставлен");
    }
    const { key } = await x3dhRespond(material, context.deviceId, {
      ik: payload.ik,
      eph: dist.eph,
      opk: dist.opk,
    });
    const rootBase64 = await open(key, dist);
    root = fromBase64(rootBase64);
    await idbPut(recvKey, { root });
  }
  const messageKey = await chainMessageKey(root, payload.n);
  return open(messageKey, { iv: payload.iv, ct: payload.ct });
}

/** Распаковывает сеансовый ключ боксом и им расшифровывает тело группового сообщения. */
async function decryptGroupBody(
  key: CryptoKey,
  box: { iv: string; ct: string },
  parsed: { iv?: string; ct?: string },
): Promise<string> {
  if (!parsed.iv || !parsed.ct) {
    throw new Error("Битый групповой конверт: нет iv/ct тела");
  }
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
