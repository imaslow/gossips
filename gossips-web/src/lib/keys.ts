import { api, ApiError } from "./api";
import { myDeviceId } from "./device";
import { ensureIdentity, exportPublicKeyBase64, fingerprintOf } from "./crypto";
import type { DeviceKeyBundle, DeviceKeyInfo, VerificationInfo } from "./types";

/** Итог синхронизации ключа устройства при входе. */
export type KeySyncStatus = "published" | "unchanged" | "conflict";

/** localStorage: последний виденный нами отпечаток ключа собеседника (детект смены). */
const seenFingerprintKey = (username: string) => `gossips.seen-key.${username}`;

/** Стабильная подпись связки: отпечатки всех устройств отсортированы и склеены. */
function bundleStamp(fingerprints: string[]): string {
  return [...fingerprints].sort().join("|");
}

/**
 * Детект смены связки: true, если раньше мы видели для этого пользователя
 * другой набор отпечатков. Первый просмотр (кэша ещё нет) сменой не считается.
 */
export function isFingerprintChanged(username: string, fingerprints: string[]): boolean {
  const seen = localStorage.getItem(seenFingerprintKey(username));
  return seen !== null && seen !== bundleStamp(fingerprints);
}

/** Запоминает отпечатки связки собеседника как последние виденные. */
export function rememberFingerprint(username: string, fingerprints: string[]): void {
  localStorage.setItem(seenFingerprintKey(username), bundleStamp(fingerprints));
}

/** Связка собственных устройств; null — на сервере устройств нет (404). */
export async function fetchMyDevices(): Promise<DeviceKeyBundle | null> {
  try {
    return await api<DeviceKeyBundle>("/api/keys/me");
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return null;
    }
    throw e;
  }
}

/**
 * Синхронизация ключа устройства при входе. Пара генерируется один раз
 * (см. ensureIdentity) и живёт только в IndexedDB этого браузера — сюда не попадает.
 *
 * - устройства на сервере нет — публикуем ключ;
 * - наш отпечаток совпал — обновляем lastSeenAt повторной публикацией ("unchanged");
 * - на сервере ДРУГОЙ отпечаток для этого deviceId — "conflict": локальная пара
 *   (очищен localStorage, другой браузер под тем же id не бывает, но IndexedDB
 *   могли перенести) расходится с сервером — молча перезаписывать нельзя,
 *   только явное действие пользователя (см. publishMyKey).
 */
export async function syncMyKey(): Promise<KeySyncStatus> {
  const deviceId = myDeviceId();
  const pair = await ensureIdentity(deviceId);
  const fingerprint = await fingerprintOf(pair);
  const bundle = await fetchMyDevices();
  const mine = bundle?.devices.find((d) => d.deviceId === deviceId);
  if (!mine) {
    await publishMyKey();
    return "published";
  }
  if (mine.fingerprint === fingerprint) {
    await publishMyKey();
    return "unchanged";
  }
  return "conflict";
}

/**
 * Публикует/обновляет ключ ТЕКУЩЕГО устройства в связке (upsert по deviceId).
 * Одна повторная попытка: при reload vite dev (re-optimization) первая
 * отправка может оборваться вместе с прокси.
 */
export async function publishMyKey(): Promise<void> {
  const deviceId = myDeviceId();
  const pair = await ensureIdentity(deviceId);
  const publicKey = await exportPublicKeyBase64(pair);
  const fingerprint = await fingerprintOf(pair);
  for (let attempt = 0; ; attempt++) {
    try {
      await api(`/api/keys/me/devices/${deviceId}`, {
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

/** Отзывает устройство из связки (его копии новых сообщений уже не получат). */
export async function revokeDevice(deviceId: string): Promise<void> {
  await api(`/api/keys/me/devices/${deviceId}`, { method: "DELETE" });
}

/**
 * Своя связка устройств; при отсутствии — публикует ключ текущего устройства
 * и возвращает связку заново. Нужна отправителю: свои копии сообщения
 * зашиваются на публичные ключи ВСЕХ своих устройств.
 */
export async function requireMyDevices(): Promise<DeviceKeyInfo[]> {
  let bundle = await fetchMyDevices();
  if (!bundle || bundle.devices.length === 0) {
    await publishMyKey();
    bundle = await fetchMyDevices();
  }
  return bundle?.devices ?? [];
}

/** Связка устройств собеседника; null — связка пуста (404 KeyNotFound). */
export async function fetchPeerBundle(username: string): Promise<DeviceKeyBundle | null> {
  try {
    return await api<DeviceKeyBundle>(`/api/keys/${encodeURIComponent(username)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return null;
    }
    throw e;
  }
}

/** Сохраняет верификацию отпечатка конкретного устройства собеседника. */
export async function verifyPeerKey(
  username: string,
  deviceId: string,
  fingerprint: string,
): Promise<VerificationInfo> {
  return api<VerificationInfo>(
    `/api/keys/${encodeURIComponent(username)}/devices/${deviceId}/verify`,
    {
      method: "PUT",
      body: { fingerprint },
    },
  );
}

/** Снимает верификацию устройства собеседника (идемпотентно). */
export async function unverifyPeerKey(username: string, deviceId: string): Promise<void> {
  await api(`/api/keys/${encodeURIComponent(username)}/devices/${deviceId}/verify`, {
    method: "DELETE",
  });
}
