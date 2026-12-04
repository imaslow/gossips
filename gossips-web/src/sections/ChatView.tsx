import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowLeft, Check, CheckCheck, History, Paperclip, Users } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api } from "@/lib/api";
import {
  attachmentTooLargeMessage,
  buildAttachmentMessage,
  encryptAttachment,
  JPEG_MIME_TYPE,
  MAX_ATTACHMENT_BYTES,
  parseAttachmentText,
  requiresTranscode,
  resolveAttachment,
  resolveAttachmentMime,
  transcodeHeifToJpeg,
  uploadAttachment,
  type AttachmentMeta,
  type ResolvedAttachment,
} from "@/lib/attachments";
import { avatarStyle } from "@/lib/avatar";
import { ensureKeyMaterial, exportPublicKeyBase64, identityKeyHash } from "@/lib/crypto";
import type { X3dhPeerDevice } from "@/lib/crypto";
import { decryptMessage, encryptGroupMessage, encryptPersonalMessage, isGroupKeyDelivered, rotateGroupSenderKey, sessionPeerIdentity, type PersonalRecipient } from "@/lib/e2e";
import { myDeviceId } from "@/lib/device";
import { fetchPeerBundle, fetchX3dhBundle, requireMyDevices } from "@/lib/keys";
import type { Conversation, ConversationMember, DeviceKeyBundle, DeviceKeyInfo, Message, MessagesPage } from "@/lib/types";
import type { LiveMessage } from "@/sections/MessengerView";
import MembersDialog from "@/sections/MembersDialog";

/** Сообщение с расшифрованным текстом для отображения. */
interface DisplayMessage extends Message {
  plain: string;
}

/** Пузырь вложения: расшифровывает тело по file key из plaintext сообщения. */
function AttachmentView({
  conversationId,
  meta,
  own,
}: {
  conversationId: string;
  meta: AttachmentMeta;
  own: boolean;
}) {
  const [resolved, setResolved] = useState<ResolvedAttachment | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    resolveAttachment(conversationId, meta)
      .then((r) => !cancelled && setResolved(r))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [conversationId, meta]);

  if (failed) {
    return <span className="text-sm opacity-80">Не удалось открыть вложение</span>;
  }
  if (!resolved) {
    return <span className="text-sm opacity-70">Загрузка вложения…</span>;
  }
  if (resolved.image) {
    // Клик — открыть оригинал в новой вкладке (blob URL)
    return (
      <a href={resolved.url} target="_blank" rel="noreferrer">
        <img src={resolved.url} alt={meta.n} className="max-h-72 max-w-full rounded-lg" />
      </a>
    );
  }
  return (
    <a
      href={resolved.url}
      download={meta.n}
      className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm underline underline-offset-2 ${
        own ? "bg-primary-foreground/15" : "bg-background/60"
      }`}
    >
      <Paperclip className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{meta.n}</span>
    </a>
  );
}

/** Тик «печатает» — каждый TYPING-событие от собеседника инкрементит seq. */
export interface TypingTick {
  seq: number;
}

/** Тик «прочитано» — собеседник открыл диалог, свои сообщения помечаем прочитанными. */
export interface ReadTick {
  seq: number;
  conversationId: string;
}

/** Тик «состав/роли группы изменились» — перечитываем участников и ключи. */
export interface MembersTick {
  seq: number;
  conversationId: string;
}

interface ChatViewProps {
  conversation: Conversation;
  currentUsername: string;
  onBack: () => void;
  /** Список диалогов в сайдбаре надо перечитать (прочтение/новое сообщение). */
  onActivity: () => void;
  /** Последнее живое сообщение из WebSocket (см. MessengerView). */
  liveMessage?: LiveMessage | null;
  /** Тик «печатает» от собеседника. */
  typingTick?: TypingTick | null;
  /** Тик «прочитано» от собеседника. */
  readTick?: ReadTick | null;
  /** Тик «состав группы изменился» — обновляем участников и ключи. */
  membersTick?: MembersTick | null;
  /** Текущий пользователь вышел из активной группы — закрываем чат. */
  onLeft: () => void;
}

/** Размер страницы истории; сервер клампит в [1, maxLimit] (см. PaginationProperties). */
const HISTORY_PAGE = 50;
/** Пауза между typing-сигналами к серверу, мс (сигнал эфемерный, без state). */
const TYPING_THROTTLE_MS = 3000;
/** Как долго показываем «печатает…» после последнего сигнала, мс. */
const TYPING_VISIBLE_MS = 3500;
const MESSAGES_BASE = (conversationId: string) => `/api/conversations/${conversationId}/messages`;

/**
 * Переписка 1-на-1 или групповая. Все сообщения шифруются E2E: content на сервере —
 * base64(JSON), здесь расшифровываем своим приватным ключом (см. lib/crypto).
 * Для группы ключи всех участников запрашиваются по /members + /api/keys/{username}.
 */
export default function ChatView({ conversation, currentUsername, onBack, onActivity, liveMessage, typingTick, readTick, membersTick, onLeft }: ChatViewProps) {
  const isGroup = conversation.type === "group";
  const [messages, setMessages] = useState<DisplayMessage[] | null>(null);
  const [nextBeforeId, setNextBeforeId] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [peerBundle, setPeerBundle] = useState<DeviceKeyBundle | null | undefined>(undefined);
  /** Группа: участники с отображаемыми именами (нужны и для шапки, и для подписей). */
  const [members, setMembers] = useState<ConversationMember[] | null>(null);
  /** Группа: устройства участников (username -> его связка). null — ещё грузим. */
  const [memberKeys, setMemberKeys] = useState<Map<string, DeviceKeyInfo[]> | null>(null);
  /** Группа: участники без единого опубликованного устройства — отправка недоступна. */
  const [missingKeys, setMissingKeys] = useState<string[]>([]);
  const [membersOpen, setMembersOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollAdjust = useRef(0);
  const lastTypingSent = useRef(0);
  const typingTimer = useRef<number | null>(null);
  /** Скрытый input выбора файла — открывается кнопкой скрепки. */
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Группа и момент нашего вступления — нужны decryptOne для границы истории (без ре-рендер эффектов). */
  const isGroupRef = useRef(isGroup);
  isGroupRef.current = isGroup;
  const myJoinedAtRef = useRef<string | null>(null);
  /** device_id этого браузера — identity-пара и расшифровка строго по нему. */
  const deviceId = myDeviceId();

  const decryptOne = useCallback(
    async (message: Message) => ({
      ...message,
      plain: message.encrypted
        ? await decryptMessage(await ensureKeyMaterial(deviceId), message.content, {
            isOwn: message.username === currentUsername,
            username: currentUsername,
            senderUsername: message.username,
            deviceId,
            groupId: isGroupRef.current ? conversation.id : undefined,
          }).catch((e) => {
            console.warn(`decrypt failed: sender=${message.username} id=${message.id}`, e);
            return "⚠ Не удалось расшифровать";
          })
        : message.content,
    }),
    [currentUsername, deviceId],
  );

  /**
   * Группа: дата нашего вступления — до неё сообщения не расшифруются (ключ
   * доставлен только состоявшимся участникам), их скрываем из ленты.
   * Догоняем лениво: loadMessages/loadOlder/live-обработчик идут параллельно
   * с загрузкой участников, ref ещё может быть пуст.
   */
  const ensureJoinedAt = useCallback(async () => {
    if (!isGroupRef.current || myJoinedAtRef.current !== null) {
      return;
    }
    const memberList = await api<ConversationMember[]>(`/api/conversations/${conversation.id}/members`);
    myJoinedAtRef.current = memberList.find((m) => m.username === currentUsername)?.joinedAt ?? null;
  }, [conversation.id, currentUsername]);

  /** Сообщение старше нашего вступления в группу — не показываем. */
  const isBeforeJoin = (message: Message): boolean =>
    isGroupRef.current && myJoinedAtRef.current !== null && message.timestamp < myJoinedAtRef.current;

  const loadMessages = useCallback(async () => {
    setMessages(null);
    setNextBeforeId(null);
    await ensureJoinedAt();
    const page = await api<MessagesPage>(`${MESSAGES_BASE(conversation.id)}?limit=${HISTORY_PAGE}`);
    const decrypted: DisplayMessage[] = await Promise.all(page.messages.filter((m) => !isBeforeJoin(m)).map(decryptOne));
    setMessages(decrypted);
    setNextBeforeId(page.nextBeforeId);
  }, [conversation.id, decryptOne, ensureJoinedAt]);

  // Для группы тянем участников и связки их устройств — без них не зашифровать
  /** Свежие данные по связкам участников (без записи в state — для отправки). */
  const fetchGroupKeys = useCallback(async () => {
    const memberList = await api<ConversationMember[]>(`/api/conversations/${conversation.id}/members`);
    myJoinedAtRef.current = memberList.find((m) => m.username === currentUsername)?.joinedAt ?? null;
    // Смена состава группы (вступление/выход/смена роли) — повод ротировать sender key:
    // иначе новый участник не сможет прочитать хвост цепочки, а бывший — прочитает новый.
    const membersKey = memberList.map((m) => `${m.username}:${m.role}`).sort().join("|");
    const membersStorageKey = `gossips.grp.${conversation.id}.members`;
    const prevMembersKey = localStorage.getItem(membersStorageKey);
    if (prevMembersKey !== null && prevMembersKey !== membersKey) {
      await rotateGroupSenderKey(conversation.id);
    }
    localStorage.setItem(membersStorageKey, membersKey);
    const keys = new Map<string, DeviceKeyInfo[]>();
    const missing: string[] = [];
    for (const member of memberList) {
      const bundle = await fetchPeerBundle(member.username).catch(() => null);
      if (bundle && bundle.devices.length > 0) {
        keys.set(member.username, bundle.devices);
      } else {
        missing.push(member.displayName || member.username);
      }
    }
    return { memberList, keys, missing };
  }, [conversation.id, currentUsername]);

  const loadGroupKeys = useCallback(async () => {
    setMembers(null);
    setMemberKeys(null);
    setMissingKeys([]);
    myJoinedAtRef.current = null;
    try {
      const { memberList, keys, missing } = await fetchGroupKeys();
      setMembers(memberList);
      setMemberKeys(keys);
      setMissingKeys(missing);
    } catch {
      setMemberKeys(new Map());
      setMissingKeys(["участники недоступны"]);
    }
  }, [fetchGroupKeys]);

  useEffect(() => {
    setError(null);
    loadMessages().catch(() => setError("Не удалось загрузить сообщения"));
    if (isGroup) {
      loadGroupKeys();
    } else {
      const peer = conversation.peer ?? "";
      fetchPeerBundle(peer)
        .then((bundle) => setPeerBundle(bundle))
        .catch(() => setPeerBundle(null));
    }
    // Помечаем прочитанным при открытии
    api(`/api/conversations/${conversation.id}/read`, { method: "POST" })
      .then(onActivity)
      .catch(() => undefined);
  }, [conversation.id, conversation.peer, isGroup, loadMessages, loadGroupKeys, onActivity]);

  // Подгрузка предыдущей страницы: сохраняем позицию скролла (список растёт вверх)
  const loadOlder = async () => {
    if (!nextBeforeId || loadingOlder) {
      return;
    }
    setLoadingOlder(true);
    try {
      const viewport = listRef.current?.closest('[data-slot="scroll-area-viewport"]');
      scrollAdjust.current = viewport ? viewport.scrollHeight - viewport.scrollTop : 0;
      const page = await api<MessagesPage>(
        `${MESSAGES_BASE(conversation.id)}?beforeId=${nextBeforeId}&limit=${HISTORY_PAGE}`,
      );
      const older = await Promise.all(page.messages.filter((m) => !isBeforeJoin(m)).map(decryptOne));
      setMessages((prev) => {
        if (!prev) {
          return older;
        }
        const known = new Set(prev.map((m) => m.id));
        return [...older.filter((m) => !known.has(m.id)), ...prev];
      });
      setNextBeforeId(page.nextBeforeId);
    } catch {
      setError("Не удалось загрузить ранние сообщения");
    } finally {
      setLoadingOlder(false);
    }
  };

  useLayoutEffect(() => {
    if (scrollAdjust.current > 0) {
      const viewport = listRef.current?.closest('[data-slot="scroll-area-viewport"]');
      if (viewport) {
        viewport.scrollTop = viewport.scrollHeight - scrollAdjust.current;
      }
      scrollAdjust.current = 0;
    }
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages === null ? 0 : messages.length]);

  // Живое сообщение по WebSocket: расшифровываем, добавляем, помечаем прочитанным
  useEffect(() => {
    if (!liveMessage || liveMessage.conversationId !== conversation.id) {
      return;
    }
    const incoming = liveMessage.message;
    let cancelled = false;
    void (async () => {
      await ensureJoinedAt();
      if (cancelled || isBeforeJoin(incoming)) {
        return;
      }
      const display = await decryptOne(incoming);
      if (cancelled) {
        return;
      }
      setMessages((prev) =>
        prev && !prev.some((m) => m.id === incoming.id) ? [display, ...prev] : prev,
      );
      // Пришло реальное сообщение — «печатает» больше не показываем
      setPeerTyping(false);
      api(`/api/conversations/${conversation.id}/read`, { method: "POST" })
        .then(onActivity)
        .catch(() => undefined);
    })();
    return () => {
      cancelled = true;
    };
  }, [liveMessage, conversation.id, decryptOne, onActivity]);

  // «Прочитано»: собеседник открыл диалог — свои сообщения помечаем без рефетча
  useEffect(() => {
    if (!readTick || readTick.conversationId !== conversation.id) {
      return;
    }
    setMessages((prev) =>
      (prev ?? []).map((message) =>
        message.username === currentUsername ? { ...message, read: true } : message,
      ),
    );
  }, [readTick, conversation.id, currentUsername]);

  // Состав/роли группы изменились (нашими руками или чужими) — перечитываем участников
  useEffect(() => {
    if (!membersTick || membersTick.conversationId !== conversation.id || !isGroup) {
      return;
    }
    loadGroupKeys();
  }, [membersTick, conversation.id, isGroup, loadGroupKeys]);

  // «Печатает…»: каждый тик показывает индикатор, гаснет по таймауту
  useEffect(() => {
    if (!typingTick) {
      return;
    }
    setPeerTyping(true);
    if (typingTimer.current !== null) {
      window.clearTimeout(typingTimer.current);
    }
    typingTimer.current = window.setTimeout(() => setPeerTyping(false), TYPING_VISIBLE_MS);
    return () => {
      if (typingTimer.current !== null) {
        window.clearTimeout(typingTimer.current);
      }
    };
  }, [typingTick]);

  const notifyTyping = () => {
    const now = Date.now();
    if (now - lastTypingSent.current < TYPING_THROTTLE_MS) {
      return;
    }
    lastTypingSent.current = now;
    api(`/api/conversations/${conversation.id}/typing`, { method: "POST" }).catch(() => undefined);
  };

  const ready = isGroup ? memberKeys !== null && missingKeys.length === 0 : !!peerBundle && peerBundle.devices.length > 0;

  /**
   * Свежая связка устройств собеседника прямо перед шифрованием: состав мог
   * смениться после открытия чата (вход собеседника с другого устройства),
   * кэш состояния для шифрования недопустим.
   */
  const requireFreshPeerBundle = async (): Promise<DeviceKeyBundle> => {
    const peer = conversation.peer ?? "";
    const fresh = await fetchPeerBundle(peer);
    if (!fresh || fresh.devices.length === 0) {
      throw new Error("Собеседник не опубликовал ключ — отправка невозможна");
    }
    setPeerBundle(fresh);
    return fresh;
  };

  /**
   * Получатели группового сообщения (v=6, sender keys): состав из свежих связок
   * участников. Бандл X3DH тянем только для устройств, которым текущий sender key
   * ещё не доставлен — остальные возьмут корень из dist прежних сообщений.
   */
  const buildGroupMembers = async () => {
    const { memberList, keys, missing } = await fetchGroupKeys();
    setMembers(memberList);
    setMemberKeys(keys);
    setMissingKeys(missing);
    if (missing.length > 0) {
      throw new Error("У некоторых участников нет опубликованных ключей");
    }
    return Promise.all(
      [...keys].map(async ([username, devices]) => ({
        username,
        devices: await Promise.all(
          devices.map(async (device) => ({
            deviceId: device.deviceId,
            bundle: (await isGroupKeyDelivered(conversation.id, device.deviceId))
              ? undefined
              : bundleToPeerDevice(await fetchX3dhBundle(username, device.deviceId)),
          })),
        ),
      })),
    );
  };

  /**
   * Получатели личного сообщения (v=7): все устройства собеседника и вся своя
   * связка. Бандл X3DH тянем для устройств без ratchet-сессии И для сессий,
   * созданных на иную identity: собеседник мог пересоздать ключи под прежним
   * deviceId — тогда сессия мёртва, а без eph-реинициализации получатель
   * сообщение не расшифрует вовсе.
   */
  const buildPersonalRecipients = async (
    material: Awaited<ReturnType<typeof ensureKeyMaterial>>,
    peer: string,
    me: string,
  ): Promise<PersonalRecipient[]> => {
    const myHash = await identityKeyHash(await exportPublicKeyBase64(material.identity));
    const candidates = [
      ...(await requireFreshPeerBundle()).devices.map((d) => ({ username: peer, device: d })),
      ...(await requireMyDevices()).map((d) => ({ username: me, device: d })),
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
  };

  /** X3DH-бандл с сервера → материал пира для lib/e2e. */
  const bundleToPeerDevice = (bundle: {
    deviceId: string;
    identityKey: string;
    signedPrekey: { publicKey: string };
    oneTimePrekey: { keyId: string; publicKey: string } | null;
  }): X3dhPeerDevice => ({
    deviceId: bundle.deviceId,
    identityKey: bundle.identityKey,
    signedPrekeyPublicKey: bundle.signedPrekey.publicKey,
    oneTimePrekeyPublicKey: bundle.oneTimePrekey?.publicKey,
    oneTimePrekeyId: bundle.oneTimePrekey?.keyId,
  });

  const send = async () => {
    const text = draft.trim();
    if (!text || !ready || sending) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      // Личное (v=5, ratchet) / групповое (v=6, sender keys). Связки перечитываем
      // на каждой отправке: молча шифровать на устаревший состав или prekey нельзя.
      const material = await ensureKeyMaterial(deviceId);
      const content = isGroup
        ? await encryptGroupMessage(
            material,
            deviceId,
            conversation.id,
            await buildGroupMembers(),
            text,
          )
        : await encryptPersonalMessage(
            material,
            deviceId,
            await buildPersonalRecipients(material, conversation.peer ?? "", currentUsername),
            text,
          );
      const stored = await api<Message>(MESSAGES_BASE(conversation.id), {
        method: "POST",
        body: { content, encrypted: true },
      });
      // Локальное эхо: свой текст показываем как есть (серверное тело — шифротекст)
      setMessages((prev) =>
        prev ? [{ ...stored, plain: text }, ...prev] : [{ ...stored, plain: text }],
      );
      setDraft("");
      onActivity();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить сообщение");
    } finally {
      setSending(false);
    }
  };

  /** Вложение: файл шифруется случайным file key, тело грузится на сервер, ссылка едёт обычным E2E-сообщением. */
  const sendFile = async (file: File) => {
    if (!ready || sending) {
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError(attachmentTooLargeMessage());
      return;
    }
    setSending(true);
    setError(null);
    try {
      const material = await ensureKeyMaterial(deviceId);
      // HEIC/HEIF: конвертируем в JPEG, чтобы собеседник на Chrome/Yandex
      // увидел картинку, а не неоткрываемый файл. Не смогли декодировать —
      // отправляем оригинал (Safari-получатели откроют).
      let mime = await resolveAttachmentMime(file);
      let bodySource: Blob = file;
      if (requiresTranscode(mime)) {
        const jpeg = await transcodeHeifToJpeg(file);
        console.debug(`heif-transcode: ${file.name} (${file.size} B, ${mime}) -> ${jpeg ? `jpeg ${jpeg.size} B` : "не удалось, оригинал"}`);
        if (jpeg) {
          bodySource = jpeg;
          mime = JPEG_MIME_TYPE;
        }
      }
      const { body, keyB64, ivB64 } = await encryptAttachment(bodySource);
      // MIME-тип едет в content-type multipart-части — сервер запоминает его
      const ref = await uploadAttachment(
        conversation.id,
        file.name,
        new Blob([body], { type: mime }),
      );
      const meta: AttachmentMeta = {
        t: "gossips.file",
        aid: ref.id,
        k: keyB64,
        iv: ivB64,
        n: file.name,
        m: mime,
        s: ref.size,
      };
      const messageText = buildAttachmentMessage(meta);
      const content = isGroup
        ? await encryptGroupMessage(
            material,
            deviceId,
            conversation.id,
            await buildGroupMembers(),
            messageText,
          )
        : await encryptPersonalMessage(
            material,
            deviceId,
            await buildPersonalRecipients(material, conversation.peer ?? "", currentUsername),
            messageText,
          );
      const stored = await api<Message>(MESSAGES_BASE(conversation.id), {
        method: "POST",
        body: { content, encrypted: true },
      });
      setMessages((prev) =>
        prev ? [{ ...stored, plain: messageText }, ...prev] : [{ ...stored, plain: messageText }],
      );
      onActivity();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить вложение");
    } finally {
      setSending(false);
    }
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Один и тот же файл должно быть можно выбрать дважды подряд
    e.target.value = "";
    if (file) {
      void sendFile(file);
    }
  };

  const title = conversation.displayName || conversation.peer || conversation.title || "Группа";

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      {/* Шапка чата */}
      <header className="flex items-center gap-3 border-b p-3">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Назад к списку">
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
        <Avatar>
          <AvatarFallback style={avatarStyle(title)}>{title.slice(0, 1).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{title}</span>
          </div>
          <span className="block truncate text-xs text-muted-foreground">
            {isGroup
              ? members
                ? members.map((m) => m.displayName).join(", ")
                : "Загрузка участников…"
              : `@${conversation.peer}`}
            {peerTyping && <span className="text-primary"> · печатает…</span>}
          </span>
        </div>
        {isGroup && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMembersOpen(true)}
            aria-label="Участники группы"
            title="Участники группы"
          >
            <Users className="size-4" aria-hidden />
          </Button>
        )}
      </header>

      {/* Предупреждения — нейтральные формулировки: про шифрование знают только разработчики */}
      {!isGroup && (peerBundle == null || peerBundle.devices.length === 0) && (
        <div className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          Собеседник ещё не входил в мессенджер — отправка сообщений пока недоступна.
        </div>
      )}
      {isGroup && memberKeys !== null && missingKeys.length > 0 && (
        <div className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {missingKeys.join(", ")} ещё не входил(и) в мессенджер — отправка в беседу пока недоступна.
        </div>
      )}
      {error && (
        <p role="alert" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {/* История (newest first с сервера — рендерим от старых к новым) */}
      <ScrollArea className="flex-1">
        <div ref={listRef} className="flex flex-col gap-1.5 p-4">
          {messages !== null && nextBeforeId !== null && (
            <div className="pb-1 text-center">
              <Button variant="ghost" size="sm" disabled={loadingOlder} onClick={() => void loadOlder()}>
                <History className="size-4" aria-hidden />
                {loadingOlder ? "Загрузка…" : "Загрузить раньше"}
              </Button>
            </div>
          )}
          {messages === null && (
            <p className="py-8 text-center text-sm text-muted-foreground">Загрузка сообщений…</p>
          )}
          {[...(messages ?? [])].reverse().map((message) => {
            if (message.system) {
              // Серверное событие группы: создание, вступление, выход, роли — без пузыря, по центру
              return (
                <div key={message.id} className="flex justify-center py-1">
                  <span className="rounded-full bg-secondary/70 px-3 py-1 text-xs text-muted-foreground">
                    {message.plain}
                  </span>
                </div>
              );
            }
            const own = message.username === currentUsername;
            const author = isGroup && !own
              ? members?.find((m) => m.username === message.username)?.displayName || message.username
              : null;
            const attachmentMeta = parseAttachmentText(message.plain);
            return (
              <div key={message.id} className={`flex ${own ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed ${
                    own ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-secondary"
                  }`}
                >
                  {author && <p className="mb-0.5 text-xs font-semibold text-primary/80">{author}</p>}
                  {attachmentMeta ? (
                    <AttachmentView conversationId={conversation.id} meta={attachmentMeta} own={own} />
                  ) : (
                    <p className="break-words whitespace-pre-wrap">{message.plain}</p>
                  )}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                      own ? "text-primary-foreground/70" : "text-muted-foreground"
                    }`}
                  >
                    {format(new Date(message.timestamp), "HH:mm")}
                    {own &&
                      (message.read ? (
                        <CheckCheck className="size-3" aria-label="Прочитано" />
                      ) : (
                        <Check className="size-3" aria-label="Доставлено" />
                      ))}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Композер */}
      <div className="border-t p-3">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={onFilePicked}
            aria-label="Прикрепить файл"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!ready || sending}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Прикрепить файл"
            title="Прикрепить файл"
          >
            <Paperclip className="size-4" aria-hidden />
          </Button>
          <Input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (e.target.value.trim()) {
                notifyTyping();
              }
            }}
            placeholder={
              !ready
                ? isGroup
                  ? memberKeys === null
                    ? "Загрузка ключей участников…"
                    : "У части участников нет ключей…"
                  : "Собеседник не опубликовал ключ…"
                : "Сообщение…"
            }
            disabled={!ready || sending}
            maxLength={2000}
            autoComplete="off"
          />
          <Button type="submit" disabled={!ready || !draft.trim() || sending}>
            {sending ? "…" : "Отправить"}
          </Button>
        </form>
      </div>

      {isGroup && (
        <MembersDialog
          open={membersOpen}
          onOpenChange={setMembersOpen}
          conversationId={conversation.id}
          title={title}
          currentUsername={currentUsername}
          members={members}
          onReload={() => loadGroupKeys()}
          onLeft={() => {
            setMembersOpen(false);
            onLeft();
          }}
        />
      )}
    </div>
  );
}
