import { api, ApiError } from "./api";
import { ensureIdentity, exportPublicKeyBase64, fingerprintOf } from "./crypto";
import type { PublicKeyInfo, VerificationInfo } from "./types";

/** Итог синхронизации identity-ключа при входе. */
export type KeySyncStatus = "published" | "unchanged" | "conflict";

/** localStorage: последний виденный нами отпечаток ключа собеседника (детект смены). */
const seenFingerprintKey = (username: string) => `gossips.seen-key.${username}`;

/**
 * Детект смены ключа: true, если раньше мы видели для этого пользователя
 * другой отпечаток. Первый просмотр ключа (кэша ещё нет) сменой не считается.
 */
export function isFingerprintChanged(username: string, fingerprint: string): boolean {
  const seen = localStorage.getItem(seenFingerprintKey(username));
  return seen !== null && seen !== fingerprint;
}

/** Запоминает отпечаток ключа собеседника как последний виденный. */
export function rememberFingerprint(username: string, fingerprint: string): void {
  localStorage.setItem(seenFingerprintKey(username), fingerprint);
}

/** Собственный опубликованный ключ; null — не опубликован (404). */
async function fetchOwnKey(): Promise<PublicKeyInfo | null> {
  try {
    return await api<PublicKeyInfo>("/api/keys/me");
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return null;
    }
    throw e;
  }
}

/**
 * Синхронизация identity-ключа при входе. Приватный ключ генерируется один раз
 * (см. ensureIdentity) и живёт только в IndexedDB этого браузера — сюда не попадает.
 *
 * - на сервере ключа нет — публикуем наш;
 * - на сервере наш отпечаток — ничего не делаем;
 * - на сервере ДРУГОЙ отпечаток — "conflict": серверный ключ принадлежит другому
 *   браузеру/устройству, и молча перезаписывать его нельзя — только явное действие
 *   пользователя (см. publishMyKey).
 */
export async function syncMyKey(): Promise<KeySyncStatus> {
  const pair = await ensureIdentity();
  const existing = await fetchOwnKey();
  if (!existing) {
    await publishMyKey();
    return "published";
  }
  const fingerprint = await fingerprintOf(pair);
  return existing.fingerprint === fingerprint ? "unchanged" : "conflict";
}

/**
 * Перезаписывает серверный ключ ключом этого браузера (upsert).
 * Одна повторная попытка: при reload vite dev (re-optimization) первая
 * отправка может оборваться вместе с прокси.
 */
export async function publishMyKey(): Promise<void> {
  const pair = await ensureIdentity();
  const publicKey = await exportPublicKeyBase64(pair);
  const fingerprint = await fingerprintOf(pair);
  for (let attempt = 0; ; attempt++) {
    try {
      await api<PublicKeyInfo>("/api/keys/me", {
        method: "PUT",
        body: { publicKey, fingerprint },
      });
      return;
    } catch (e) {
      if (attempt === 1) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
}

/** Публичный ключ собеседника; null — ключ не опубликован (404 KeyNotFound). */
export async function fetchPeerKey(username: string): Promise<PublicKeyInfo | null> {
  try {
    return await api<PublicKeyInfo>(`/api/keys/${encodeURIComponent(username)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return null;
    }
    throw e;
  }
}

/** Сохраняет верификацию отпечатка ключа собеседника (safety number сверен). */
export async function verifyPeerKey(username: string, fingerprint: string): Promise<VerificationInfo> {
  return api<VerificationInfo>(`/api/keys/${encodeURIComponent(username)}/verify`, {
    method: "PUT",
    body: { fingerprint },
  });
}

/** Снимает верификацию ключа собеседника (идемпотентно). */
export async function unverifyPeerKey(username: string): Promise<void> {
  await api(`/api/keys/${encodeURIComponent(username)}/verify`, { method: "DELETE" });
}
