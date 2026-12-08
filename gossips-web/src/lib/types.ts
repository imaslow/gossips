/**
 * Зеркала DTO из openapi-спек (org.your.gossips.common.dto).
 * Поля и ограничения совпадают со спеками security-api.yml / app-api.yml / gateway-api.yml.
 */

export interface UserCredentials {
  username: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  refreshToken: string;
  username: string;
}

export interface RefreshTokenRequest {
  refreshToken: string;
}

export interface Conversation {
  id: string;
  /** "pair" | "group" — kind диалога (зеркало enum из спеки). */
  type?: string;
  /** Название группы (null для pair). */
  title?: string | null;
  /** Другой участник; null для групп. */
  peer: string | null;
  displayName: string | null;
  createdAt: string;
  lastMessage: string | null;
  lastMessageAt: string | null;
  /** Логин автора последнего сообщения (null если сообщений ещё нет). */
  lastMessageSender: string | null;
  /** true — lastMessage это шифротекст, расшифровываем для превью. */
  lastMessageEncrypted: boolean;
  unreadCount: number;
}

export interface ConversationCreateRequest {
  username: string;
}

export interface ConversationGroupCreateRequest {
  /** Участники без создателя (создатель добавляется сервером). */
  usernames: string[];
  title: string;
}

export interface ConversationMember {
  username: string;
  displayName: string;
  /** Роль в группе: "admin" управляет составом и ролями, "member" — обычный участник. */
  role?: "admin" | "member";
  /** Момент вступления — граница доступной истории E2E-группы. */
  joinedAt?: string;
}

export interface Message {
  id: string;
  username: string;
  content: string;
  timestamp: string;
  read: boolean;
  /** Клиент собеседника подтвердил получение (delivery receipt). */
  delivered: boolean;
  encrypted: boolean;
  /** Серверное сообщение события группы (создание/состав/роли) — текст показываем как есть. */
  system?: boolean;
  /** Агрегированные реакции: эмодзи + логины реагировавших. */
  reactions?: MessageReaction[];
  /** Якорь ответа — id сообщения, на которое отвечают (null — обычное). */
  replyToId?: string | null;
  /** Автор заменил тело после отправки — клиент перерасшифровывает и помечает «изменено». */
  edited?: boolean;
  /** Сообщение удалено автором — вместо тела показываем надгробие. */
  deleted?: boolean;
}

/** Одна реакция: эмодзи и кто поставил (свой статус клиент ищет по своему логину). */
export interface MessageReaction {
  emoji: string;
  usernames: string[];
}

export interface MessageRequest {
  username?: string;
  content: string;
  /** true — content это base64(JSON) E2E-шифротекст. */
  encrypted?: boolean;
  /** Якорь ответа — сообщение, на которое отвечают. */
  replyToId?: string | null;
}

/** Публичный ключ E2E одного устройства пользователя. */
export interface DeviceKeyInfo {
  username: string;
  deviceId: string;
  publicKey: string;
  /** Signing-ключ ECDSA P-256 (base64) — для проверки подписи signed prekey (X3DH). */
  signingPublicKey: string;
  /** Signed prekey ECDH P-256 (base64); null — устройство ещё не мигрировало на X3DH. */
  signedPrekey?: string | null;
  /** Подпись signedPrekey ключом signingPublicKey (base64). */
  prekeySignature?: string | null;
  fingerprint: string;
  label?: string;
  createdAt: string;
  lastSeenAt: string;
  /** Верифицировал ли caller именно этот отпечаток (актуально только для связки собеседника). */
  verified: boolean;
}

/** Связка устройств пользователя с опубликованными ключами. */
export interface DeviceKeyBundle {
  devices: DeviceKeyInfo[];
}

export interface DeviceKeyUpsertRequest {
  publicKey: string;
  signingPublicKey: string;
  signedPrekey: string;
  prekeySignature: string;
  fingerprint: string;
  label?: string;
}

/** Одноразовый X3DH prekey: публикуется пачкой, выдаётся один раз. */
export interface PrekeyInfo {
  keyId: string;
  publicKey: string;
}

export interface PrekeyPublishResult {
  /** Одноразовых prekeys, оставшихся в пуле устройства после этой загрузки. */
  remaining: number;
}

/** Среднесрочный prekey устройства с подписью signing-ключом. */
export interface SignedPrekey {
  publicKey: string;
  signature: string;
}

/** Выданный одноразовый prekey (отсутствует, когда пул пуст — X3DH деградирует до 3-DH). */
export interface OneTimePrekey {
  keyId: string;
  publicKey: string;
}

/** X3DH-бандл устройства собеседника; одноразовый prekey выдаётся и сгорает этим запросом. */
export interface X3dhBundle {
  username: string;
  deviceId: string;
  identityKey: string;
  signingKey: string;
  signedPrekey: SignedPrekey;
  oneTimePrekey: OneTimePrekey | null;
}

export interface MessagesPage {
  messages: Message[];
  nextBeforeId: string | null;
}

export interface Contact {
  username: string;
  displayName: string;
  createdAt: string;
}

export interface ContactAddRequest {
  username: string;
}

export interface Profile {
  username: string;
  displayName: string;
  bio?: string;
}

export interface ProfileUpdateRequest {
  displayName: string;
  bio?: string;
}

/** Тело ошибки API: {"code","message"} из ErrorResponse (common). */
export interface ErrorResponse {
  code: string;
  message: string;
}
