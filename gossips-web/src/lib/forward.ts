/**
 * Пересылка сообщений в другой диалог.
 *
 * Сервер тела не видит (E2E), поэтому пересылка полностью клиентская:
 * расшифрованное тело (текст или JSON вложения — ссылка на attachment id
 * валидна в любом диалоге, файл не перезагружается) оборачивается конвертом
 * с атрибуцией автора и шифруется обычным конвертом целевого диалога —
 * личным (ratchet) или групповым (sender keys).
 *
 * Атрибуция идёт тем же конвертом цитаты (t=r1): в целевом чате сообщение
 * рендерится с плашкой «автор: срез текста», как ответ.
 */
import { api } from "@/lib/api";
import { ensureKeyMaterial, exportPublicKeyBase64, identityKeyHash, type X3dhPeerDevice } from "@/lib/crypto";
import {
  encryptGroupMessage,
  encryptPersonalMessage,
  isGroupKeyDelivered,
  sessionPeerIdentity,
  type PersonalRecipient,
} from "@/lib/e2e";
import { fetchPeerBundle, fetchX3dhBundle, requireMyDevices } from "@/lib/keys";
import type { Conversation, ConversationMember, DeviceKeyInfo } from "@/lib/types";

/** X3DH-бандл с сервера → материал пира для lib/e2e. */
function bundleToPeerDevice(bundle: {
  deviceId: string;
  identityKey: string;
  signedPrekey: { publicKey: string };
  oneTimePrekey: { keyId: string; publicKey: string } | null;
}): X3dhPeerDevice {
  return {
    deviceId: bundle.deviceId,
    identityKey: bundle.identityKey,
    signedPrekeyPublicKey: bundle.signedPrekey.publicKey,
    oneTimePrekeyPublicKey: bundle.oneTimePrekey?.publicKey,
    oneTimePrekeyId: bundle.oneTimePrekey?.keyId,
  };
}

/** Получатели личного конверта: все устройства пира + вся своя связка. */
async function personalRecipients(
  material: Awaited<ReturnType<typeof ensureKeyMaterial>>,
  peer: string,
  me: string,
): Promise<PersonalRecipient[]> {
  const fresh = await fetchPeerBundle(peer);
  if (!fresh || fresh.devices.length === 0) {
    throw new Error("Собеседник не опубликовал ключ — отправка невозможна");
  }
  const myHash = await identityKeyHash(await exportPublicKeyBase64(material.identity));
  const candidates = [
    ...fresh.devices.map((device) => ({ username: peer, device })),
    ...(await requireMyDevices()).map((device) => ({ username: me, device })),
  ];
  return Promise.all(
    candidates.map(async ({ username, device }) => {
      const storedIk = await sessionPeerIdentity(username, device.deviceId, myHash);
      const sessionValid = storedIk !== null && storedIk === device.publicKey;
      return {
        username,
        deviceId: device.deviceId,
        bundle: sessionValid
          ? undefined
          : bundleToPeerDevice(await fetchX3dhBundle(username, device.deviceId)),
      };
    }),
  );
}

/** Получатели группового конверта: свежие связки всех участников. */
async function groupMembers(target: Conversation): Promise<
  { username: string; devices: { deviceId: string; bundle?: X3dhPeerDevice }[] }[]
> {
  const memberList = await api<ConversationMember[]>(`/api/conversations/${target.id}/members`);
  const keys = new Map<string, DeviceKeyInfo[]>();
  const missing: string[] = [];
  for (const member of memberList) {
    const bundle = await fetchPeerBundle(member.username).catch(() => null);
    if (!bundle || bundle.devices.length === 0) {
      missing.push(member.displayName || member.username);
    } else {
      keys.set(member.username, bundle.devices);
    }
  }
  if (missing.length > 0) {
    throw new Error(`У части участников нет опубликованных ключей: ${missing.join(", ")}`);
  }
  return Promise.all(
    [...keys].map(async ([username, devices]) => ({
      username,
      devices: await Promise.all(
        devices.map(async (device) => ({
          deviceId: device.deviceId,
          bundle: (await isGroupKeyDelivered(target.id, device.deviceId))
            ? undefined
            : bundleToPeerDevice(await fetchX3dhBundle(username, device.deviceId)),
        })),
      ),
    })),
  );
}

/**
 * Шифрует тело для целевого диалога его обычным конвертом.
 * Тело — уже расшифрованный плейнтекст (текст или JSON вложения).
 */
export async function encryptForConversation(
  target: Conversation,
  currentUsername: string,
  deviceId: string,
  body: string,
): Promise<string> {
  const material = await ensureKeyMaterial(deviceId);
  if (target.type === "group") {
    return encryptGroupMessage(material, deviceId, target.id, await groupMembers(target), body);
  }
  return encryptPersonalMessage(
    material,
    deviceId,
    await personalRecipients(material, target.peer ?? "", currentUsername),
    body,
  );
}
