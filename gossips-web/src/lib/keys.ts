import { api, ApiError } from "./api";
import { myDeviceId, rotateDeviceId } from "./device";
import {
  ensureKeyMaterial,
  exportPublicKeyBase64,
  exportSignedPrekeyBase64,
  exportSigningPublicKeyBase64,
  fingerprintOf,
  generatePrekeyBatch,
  verifyPrekeySignature,
} from "./crypto";
import type {
  DeviceKeyBundle,
  DeviceKeyInfo,
  PrekeyInfo,
  PrekeyPublishResult,
  X3dhBundle,
} from "./types";

/**
 * Итог синхронизации ключа устройства при входе. «rotated» — локальный набор
 * ключей расходился с опубликованным под прежним device_id (IndexedDB очищен
 * или перенесён); устройство пересоздано под новым id, прежнее остаётся в
 * связке до отзыва. Отправители увидят новое устройство и выполнят X3DH заново.
 */
export type KeySyncStatus = "published" | "unchanged" | "rotated";

/** localStorage: когда последний раз пополняли пул одноразовых prekeys устройства. */
const prekeysToppedUpKey = (deviceId: string) => `gossips.prekeys.topped-up.${deviceId}`;

/** Пополняем пул раз в сутки; пачка при каждом пополнении. */
const PREKEYS_TOP_UP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PREKEYS_BATCH_SIZE = 30;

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
 * Синхронизация ключа устройства при входе. Набор ключей генерируется один раз
 * (см. ensureKeyMaterial) и живёт только в IndexedDB этого браузера — сюда не попадает.
 *
 * - устройства на сервере нет — публикуем ключ;
 * - наш отпечаток совпал — обновляем lastSeenAt повторной публикацией ("unchanged");
 * - на сервере ДРУГОЙ отпечаток для этого deviceId — локальный набор (IndexedDB
 *   очищен/перенесён) расходится с сервером. Перезаписывать бандл под тем же id
 *   нельзя: отправители продолжили бы слать в сессии на старые ключи, а их у нас
 *   уже нет — сообщения стали бы нечитаемы безвозвратно. Генерируем НОВЫЙ device_id
 *   и публикуемся как новое устройство — честный X3DH со всеми контактами заново.
 */
export async function syncMyKey(): Promise<KeySyncStatus> {
  const deviceId = myDeviceId();
  const material = await ensureKeyMaterial(deviceId);
  const fingerprint = await fingerprintOf(material);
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
  rotateDeviceId();
  await publishMyKey({ forcePrekeys: true });
  return "rotated";
}

/**
 * Публикует/обновляет ключ ТЕКУЩЕГО устройства в связке (upsert по deviceId):
 * identity + signing + signed prekey с подписью + отпечаток. После успеха
 * пополняет пул одноразовых prekeys (не чаще раза в сутки; forcePrekeys —
 * принудительно, см. разрешение конфликта ключей).
 * Одна повторная попытка: при reload vite dev (re-optimization) первая
 * отправка может оборваться вместе с прокси.
 */
export async function publishMyKey(options?: { forcePrekeys?: boolean }): Promise<void> {
  const deviceId = myDeviceId();
  const material = await ensureKeyMaterial(deviceId);
  const body = {
    publicKey: await exportPublicKeyBase64(material.identity),
    signingPublicKey: await exportSigningPublicKeyBase64(material),
    signedPrekey: await exportSignedPrekeyBase64(material),
    prekeySignature: material.prekeySignature,
    fingerprint: await fingerprintOf(material),
  };
  for (let attempt = 0; ; attempt++) {
    try {
      await api(`/api/keys/me/devices/${deviceId}`, {
        method: "PUT",
        body,
      });
      await maybeTopUpPrekeys(deviceId, options?.forcePrekeys ?? false);
      return;
    } catch (e) {
      if (attempt === 1) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
}

/**
 * Пополнение пула одноразовых prekeys: раз в сутки генерируем пачку и публикуем
 * публичные части. Сервер выдаёт их другим сторонам по одному, приватники храним
 * в IndexedDB — получателю понадобится для DH4 при расшифровке X3DH.
 */
async function maybeTopUpPrekeys(deviceId: string, force = false): Promise<void> {
  const stampKey = prekeysToppedUpKey(deviceId);
  const last = Number(localStorage.getItem(stampKey) ?? 0);
  if (!force && Date.now() - last < PREKEYS_TOP_UP_INTERVAL_MS) {
    return;
  }
  const batch: PrekeyInfo[] = await generatePrekeyBatch(deviceId, PREKEYS_BATCH_SIZE);
  const result = await api<PrekeyPublishResult>(
    `/api/keys/me/devices/${deviceId}/prekeys`,
    { method: "POST", body: { prekeys: batch } },
  );
  localStorage.setItem(stampKey, String(Date.now()));
  console.debug(`prekeys: пополнен пул на ${batch.length}, на сервере осталось ${result.remaining}`);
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

/**
 * X3DH-бандл устройства собеседника: identity + signing + signed prekey
 * (с проверкой подписи!) + одноразовый prekey, который этим запросом сгорает.
 * Без валидной подписи бандл отвергается — иначе подмена signed prekey
 * остаётся незамеченной и MITM получает сессионный ключ.
 */
export async function fetchX3dhBundle(username: string, deviceId: string): Promise<X3dhBundle> {
  const bundle = await api<X3dhBundle>(
    `/api/keys/${encodeURIComponent(username)}/devices/${deviceId}/x3dh`,
  );
  if (!bundle.signedPrekey) {
    throw new Error("Устройство не опубликовало signed prekey — X3DH невозможен");
  }
  if (!(await verifyPrekeySignature(bundle))) {
    throw new Error("Подпись signed prekey в X3DH-бандле не сошлась — возможна подмена ключа");
  }
  return bundle;
}
