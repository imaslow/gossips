import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { format, isSameDay, isToday, isYesterday } from "date-fns";
import { ru } from "date-fns/locale";
import { ArrowLeft, Check, CheckCheck, CornerUpLeft, Forward, History, Pencil, Paperclip, Search, Trash2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import UserAvatar from "@/components/UserAvatar";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  attachmentTooLargeMessage,
  buildAttachmentMessage,
  buildAttachmentSetMessage,
  encryptAttachment,
  JPEG_MIME_TYPE,
  MAX_ATTACHMENT_BYTES,
  parseAttachmentText,
  requiresTranscode,
  resolveAttachment,
  resolveAttachmentMime,
  transcodeHeifToJpeg,
  uploadAttachment,
  IMAGE_MIME_PREFIX,
  type AttachmentMeta,
  type ResolvedAttachment,
} from "@/lib/attachments";
import { ensureKeyMaterial, exportPublicKeyBase64, identityKeyHash } from "@/lib/crypto";
import { memberCountLabel } from "@/lib/format";
import type { X3dhPeerDevice } from "@/lib/crypto";
import { decryptMessage, encryptGroupMessage, encryptPersonalMessage, isGroupKeyDelivered, rotateGroupSenderKey, sessionPeerIdentity, type PersonalRecipient } from "@/lib/e2e";
import { myDeviceId } from "@/lib/device";
import { buildReplyMessage, parseReplyText, QUOTE_SNIPPET_MAX, type QuoteRef } from "@/lib/reply";
import { encryptForConversation } from "@/lib/forward";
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
  /** Классы ячейки в альбоме (высота/span на сетке) — без них рендер как у одиночного. */
  cellClassName,
  /** Классы <img> в альбоме (ровные ячейки с object-cover) — без них исходные. */
  imgClassName,
}: {
  conversationId: string;
  meta: AttachmentMeta;
  own: boolean;
  cellClassName?: string;
  imgClassName?: string;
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
      <a
        href={resolved.url}
        target="_blank"
        rel="noreferrer"
        // Высоту ячейки задаёт cellClassName — h-full рядом с ней конфликтует
        // и в WebKit побеждает, ломая фиксированные ячейки сетки
        className={cellClassName ? `block ${cellClassName}` : undefined}
      >
        <img
          src={resolved.url}
          alt={meta.n}
          className={imgClassName ?? "max-h-72 max-w-full rounded-lg"}
        />
      </a>
    );
  }
  return (
    <a
      href={resolved.url}
      download={meta.n}
      className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm underline underline-offset-2 ${
        own ? "bg-primary-foreground/15" : "bg-background/60"
      } ${cellClassName ?? ""}`}
    >
      <span className="truncate">{meta.n}</span>
    </a>
  );
}

/** Лимит подписи к вложению — как у обычного текста сообщения. */
const CAPTION_MAX = 2000;

/** Потолок файлов в одном альбоме — как в Telegram. */
const MAX_ALBUM_FILES = 10;

/** Человекочитаемый размер файла для карточки в диалоге отправки. */
function formatBytes(size: number): string {
  if (size < 1024) {
    return `${size} Б`;
  }
  if (size < 1024 * 1024) {
    return `${Math.round(size / 1024)} КБ`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

/**
 * Раскладка альбома как в Telegram: 2 фото — вертикально одной ширины,
 * 3 — широкое сверху и два под ним, 4+ — по две в ряд (первая широкая).
 * Ширина фиксированная: без неё ширина пузыря считается по контенту и
 * колонки 1fr в WebKit схлопываются до внутреннего размера картинки.
 */
function albumWrapClass(n: number): string {
  if (n === 2) {
    return "flex w-64 max-w-full flex-col gap-0.5";
  }
  return "grid w-72 max-w-full grid-cols-2 gap-0.5";
}

/** Ячейка альбома: широкая первая для 3 и 5+ файлов, ровная высота картинок. */
function albumCellClass(n: number, index: number, isImage: boolean): string {
  if (n <= 2) {
    return "";
  }
  const wide = index === 0 && (n === 3 || n > 4);
  return [wide ? "col-span-2" : "", isImage ? "h-40" : ""].filter(Boolean).join(" ");
}

/** Склонение слова «файл» для заголовка диалога и кнопки отправки. */
function pluralFiles(n: number): string {
  const mod100 = n % 100;
  if (n % 10 === 1 && mod100 !== 11) {
    return "файл";
  }
  if (n % 10 >= 2 && n % 10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return "файла";
  }
  return "файлов";
}

/**
 * Диалог предпросмотра вложения (как в Telegram/WhatsApp): превью картинок
 * или карточки файлов, поле подписи и отправка. Файлы уходят в сеть только
 * по кнопке «Отправить» — HEIC-конвертация и шифрование тоже на этом шаге.
 * «Добавить ещё файл» копит очередь: всё очередь уходит последовательно,
 * подпись достаётся первому файлу.
 */
function AttachmentSendDialog({
  files,
  sending,
  onCancel,
  onAddFiles,
  onSend,
}: {
  files: File[];
  sending: boolean;
  onCancel: () => void;
  onAddFiles: (more: File[]) => void;
  onSend: (caption: string) => void;
}) {
  const [caption, setCaption] = useState("");
  /** Превью очереди: object URL для картинок, null — карточка файла. */
  const [items, setItems] = useState<{ file: File; url: string | null; broken: boolean }[]>([]);
  const addInputRef = useRef<HTMLInputElement>(null);

  /** Обработанные файлы очереди (object URL для картинок) — для инкрементального превью. */
  const processedRef = useRef<Map<File, { file: File; url: string | null; broken: boolean }>>(new Map());

  // При закрытии диалога забираем все object URL
  useEffect(
    () => () => {
      for (const preview of processedRef.current.values()) {
        if (preview.url) {
          URL.revokeObjectURL(preview.url);
        }
      }
      processedRef.current.clear();
    },
    [],
  );

  // Докинутые файлы добавляем в превью без пересборки — подпись не сбрасывается.
  // Картинка или нет, определяем по сигнатуре байтов (resolveAttachmentMime):
  // браузер может не сообщить file.type — тогда картинка спряталась бы за карточкой.
  useEffect(() => {
    let cancelled = false;
    for (const [file, preview] of processedRef.current) {
      if (!files.includes(file)) {
        if (preview.url) {
          URL.revokeObjectURL(preview.url);
        }
        processedRef.current.delete(file);
      }
    }
    const added = files.filter((f) => !processedRef.current.has(f));
    if (added.length > 0) {
      void (async () => {
        const previews = await Promise.all(
          added.map(async (file) => {
            const mime = await resolveAttachmentMime(file);
            const preview = {
              file,
              url: mime.startsWith(IMAGE_MIME_PREFIX) ? URL.createObjectURL(file) : null,
              broken: false,
            };
            processedRef.current.set(file, preview);
            return preview;
          }),
        );
        if (!cancelled) {
          setItems((prev) => [...prev, ...previews]);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [files]);

  const markBroken = (index: number) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, broken: true } : it)));

  const onAddPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    // Те же файлы должно быть можно выбрать дважды подряд
    e.target.value = "";
    if (picked.length > 0) {
      onAddFiles(picked);
    }
  };

  return (
    <Dialog
      open={files.length > 0}
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {files.length > 1 ? `Отправить ${files.length} ${pluralFiles(files.length)}` : "Отправить файл"}
          </DialogTitle>
        </DialogHeader>
        {files.length > 0 && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onSend(caption.trim());
            }}
          >
            <input
              ref={addInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={onAddPicked}
              aria-label="Добавить ещё файл"
            />
            {items.length === 1 && items[0] ? (
              <div className="flex justify-center">
                {items[0].url && !items[0].broken ? (
                  <img
                    src={items[0].url}
                    alt={items[0].file.name}
                    onError={() => markBroken(0)}
                    className="max-h-64 max-w-full rounded-lg"
                  />
                ) : (
                  <div className="w-full rounded-lg bg-secondary px-4 py-3">
                    <p className="truncate text-sm font-medium">{items[0].file.name}</p>
                    <p className="text-xs text-muted-foreground">{formatBytes(items[0].file.size)}</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {items.map((item, i) =>
                  item.url && !item.broken ? (
                    <img
                      key={item.file.name + i}
                      src={item.url}
                      alt={item.file.name}
                      onError={() => markBroken(i)}
                      className="h-24 w-full rounded-lg object-cover"
                    />
                  ) : (
                    <div
                      key={item.file.name + i}
                      className="flex h-24 flex-col justify-center gap-1 overflow-hidden rounded-lg bg-secondary px-2"
                    >
                      <p className="truncate text-xs font-medium">{item.file.name}</p>
                      <p className="text-[11px] text-muted-foreground">{formatBytes(item.file.size)}</p>
                    </div>
                  ),
                )}
              </div>
            )}
            <Textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              onKeyDown={(e) => {
                // Enter — отправить, Shift+Enter — новая строка, как в композере
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onSend(caption.trim());
                }
              }}
              placeholder="Подпись (необязательно)"
              maxLength={CAPTION_MAX}
              rows={2}
              autoFocus
            />
            <DialogFooter className="justify-between">
              <Button
                type="button"
                variant="ghost"
                disabled={files.length >= MAX_ALBUM_FILES}
                title={files.length >= MAX_ALBUM_FILES ? `Не больше ${MAX_ALBUM_FILES} файлов за раз` : undefined}
                onClick={() => addInputRef.current?.click()}
              >
                <Paperclip className="size-4" aria-hidden />
                Добавить ещё файл
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={onCancel}>
                  Отмена
                </Button>
                <Button type="submit" disabled={sending}>
                  {sending ? "…" : files.length > 1 ? `Отправить (${files.length})` : "Отправить"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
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

/** Тик «доставлено» — клиент собеседника подтвердил получение, свои помечаем доставленными. */
export interface DeliveredTick {
  seq: number;
  conversationId: string;
}

/** Тик реакции: участник поставил/снял реакцию на конкретное сообщение. */
export interface ReactionTick {
  seq: number;
  conversationId: string;
  messageId: string;
  username: string;
  emoji: string;
  added: boolean;
}

/** Тик «состав/роли группы изменились» — перечитываем участников и ключи. */
export interface MembersTick {
  seq: number;
  conversationId: string;
}

/** Тик правки сообщения автором: новое тело едет в событии — перерасшифровываем. */
export interface EditTick {
  seq: number;
  conversationId: string;
  messageId: string;
  content: string;
  encrypted: boolean;
}

/** Тик удаления сообщения автором — тело заменяется надгробием. */
export interface DeleteTick {
  seq: number;
  conversationId: string;
  messageId: string;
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
  /** Тик «доставлено» — клиент собеседника подтвердил получение. */
  deliveredTick?: DeliveredTick | null;
  /** Тик реакции — участник поставил/снял реакцию на сообщение активного чата. */
  reactionTick?: ReactionTick | null;
  /** Тик «состав группы изменился» — обновляем участников и ключи. */
  membersTick?: MembersTick | null;
  /** Тик правки сообщения — перерасшифровываем новое тело, помечаем «изменено». */
  editTick?: EditTick | null;
  /** Тик удаления сообщения — заменяем тело на надгробие. */
  deleteTick?: DeleteTick | null;
  /** Присутствие пользователя по событиям WS; undefined — данных ещё не было. */
  presenceOf?: (username: string) => { online: boolean; lastSeen: string | null } | undefined;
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
/** Сколько страниц истории просматривает поиск (10 × 50 = последние 500 сообщений). */
const SEARCH_MAX_PAGES = 10;
/** Сколько страниц догружаем прыжком к найденному сообщению. */
const SEARCH_JUMP_MAX_PAGES = 20;
/** Пауза после ввода перед отправкой поиска, мс. */
const SEARCH_DEBOUNCE_MS = 400;

/** Набор быстрых реакций из контекстного меню сообщения. */
const REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** Применяет/снимает реакцию участника на копии сообщения (чистая функция — общая для WS и локального тогла). */
function applyReaction(
  message: DisplayMessage,
  emoji: string,
  username: string,
  added: boolean,
): DisplayMessage {
  const reactions = [...(message.reactions ?? [])];
  const index = reactions.findIndex((r) => r.emoji === emoji);
  if (added) {
    if (index >= 0) {
      if (!reactions[index].usernames.includes(username)) {
        reactions[index] = { ...reactions[index], usernames: [...reactions[index].usernames, username] };
      }
    } else {
      reactions.push({ emoji, usernames: [username] });
    }
  } else if (index >= 0) {
    const usernames = reactions[index].usernames.filter((u) => u !== username);
    if (usernames.length === 0) {
      reactions.splice(index, 1);
    } else {
      reactions[index] = { ...reactions[index], usernames };
    }
  }
  return { ...message, reactions };
}

/**
 * Переписка 1-на-1 или групповая. Все сообщения шифруются E2E: content на сервере —
 * base64(JSON), здесь расшифровываем своим приватным ключом (см. lib/crypto).
 * Для группы ключи всех участников запрашиваются по /members + /api/keys/{username}.
 */
export default function ChatView({ conversation, currentUsername, onBack, onActivity, liveMessage, typingTick, readTick, deliveredTick, reactionTick, membersTick, editTick, deleteTick, presenceOf, onLeft }: ChatViewProps) {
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
  /** Очередь файлов, ожидающих отправки в диалоге предпросмотра. */
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  /** Смена очереди из композера — полный сброс диалога (подпись, превью). */
  const [attachSeq, setAttachSeq] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  /** Контекстное меню реакций: на каком сообщении открыто и где (viewport-координаты). */
  const [reactionMenu, setReactionMenu] = useState<{ messageId: string; x: number; y: number } | null>(null);
  /** Сообщение, на которое отвечаем: плашка над композером и обёртка конверта. */
  const [replyTarget, setReplyTarget] = useState<DisplayMessage | null>(null);
  /** Сообщение, которое правим: черновик подставляется в композер, отправка идёт PATCH. */
  const [editingTarget, setEditingTarget] = useState<DisplayMessage | null>(null);
  /** Сообщение, которое пересылаем: открыт диалог выбора целевого чата. */
  const [forwardSource, setForwardSource] = useState<DisplayMessage | null>(null);
  /** Список диалогов для пересылки (null — грузим). */
  const [forwardList, setForwardList] = useState<Conversation[] | null>(null);
  /** Панель поиска раскрыта (иконка лупы в шапке). */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  /** Найденные сообщения: null — поиска не было, [] — совпадений нет. */
  const [searchResults, setSearchResults] = useState<DisplayMessage[] | null>(null);
  const [searching, setSearching] = useState(false);
  /** История глубже SEARCH_MAX_PAGES не просматривалась — честно говорим об этом. */
  const [searchLimited, setSearchLimited] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollAdjust = useRef(0);
  /** Курсор следующей страницы истории для поискового прыжка (state обновляется асинхронно). */
  const nextBeforeIdRef = useRef<string | null>(null);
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
  /** Актуальная лента для асинхронных эффектов (WS-правка ищет автора сообщения). */
  const messagesRef = useRef<DisplayMessage[] | null>(null);
  messagesRef.current = messages;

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
    nextBeforeIdRef.current = null;
    stickToBottomRef.current = true; // свежий диалог открываем у последнего сообщения
    await ensureJoinedAt();
    const page = await api<MessagesPage>(`${MESSAGES_BASE(conversation.id)}?limit=${HISTORY_PAGE}`);
    const decrypted: DisplayMessage[] = await Promise.all(page.messages.filter((m) => !isBeforeJoin(m)).map(decryptOne));
    setMessages(decrypted);
    setNextBeforeId(page.nextBeforeId);
    nextBeforeIdRef.current = page.nextBeforeId;
    // Нагнали историю с сообщениями собеседника — подтверждаем доставку
    // (offline-сообщения доходят через fetch, WS их не доставил) и чтение
    // (диалог открыт, сообщения на экране)
    if (page.messages.some((m) => m.username !== currentUsername)) {
      api(`/api/conversations/${conversation.id}/delivered`, { method: "POST" }).catch(() => undefined);
      api(`/api/conversations/${conversation.id}/read`, { method: "POST" })
        .then(onActivity)
        .catch(() => undefined);
    }
  }, [conversation.id, decryptOne, ensureJoinedAt, currentUsername, onActivity]);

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
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults(null);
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
      nextBeforeIdRef.current = page.nextBeforeId;
    } catch {
      setError("Не удалось загрузить ранние сообщения");
    } finally {
      setLoadingOlder(false);
    }
  };

  /**
   * Поиск по истории — только на клиенте: сервер видит шифротекст.
   * Идём страницами от самых свежих сообщений назад, расшифровываем
   * и ищем подстроку в plaintext. Вложения (JSON-тело) не ищем — по ним
   * позже будет поиск по подписям.
   */
  const runSearch = useCallback(
    async (query: string) => {
      const q = query.trim().toLowerCase();
      if (!q) {
        return;
      }
      setSearching(true);
      setSearchLimited(false);
      const found: DisplayMessage[] = [];
      let beforeId: string | null = null;
      try {
        for (let i = 0; i < SEARCH_MAX_PAGES; i++) {
          const page: MessagesPage = await api<MessagesPage>(
            `${MESSAGES_BASE(conversation.id)}?limit=${HISTORY_PAGE}` +
              (beforeId ? `&beforeId=${beforeId}` : ""),
          );
          const decrypted: DisplayMessage[] = await Promise.all(page.messages.filter((m) => !isBeforeJoin(m)).map(decryptOne));
          for (const m of decrypted) {
            if (m.system || m.deleted || parseAttachmentText(m.plain) !== null) {
              continue;
            }
            if (m.plain.toLowerCase().includes(q)) {
              found.push(m);
            }
          }
          beforeId = page.nextBeforeId;
          if (!beforeId) {
            break;
          }
        }
        setSearchLimited(beforeId !== null);
        setSearchResults(found);
      } catch {
        setError("Не удалось выполнить поиск");
      } finally {
        setSearching(false);
      }
    },
    [conversation.id, decryptOne],
  );

  /** Дебаунс поиска: не дёргаем сервер на каждую букву. */
  useEffect(() => {
    if (!searchOpen) {
      return;
    }
    if (!searchQuery.trim()) {
      setSearchResults(null);
      setSearchLimited(false);
      return;
    }
    const timer = setTimeout(() => {
      void runSearch(searchQuery);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen, runSearch]);

  /** Прыжок к найденному сообщению: догружаем страницы, пока оно не попадёт в ленту, и скроллим. */
  const jumpToMessage = async (id: string) => {
    stickToBottomRef.current = false;
    let before = nextBeforeIdRef.current;
    let guard = 0;
    try {
      while (
        !(messagesRef.current ?? []).some((m) => m.id === id) &&
        before !== null &&
        guard++ < SEARCH_JUMP_MAX_PAGES
      ) {
        const page = await api<MessagesPage>(
          `${MESSAGES_BASE(conversation.id)}?beforeId=${before}&limit=${HISTORY_PAGE}`,
        );
        const older = await Promise.all(page.messages.filter((m) => !isBeforeJoin(m)).map(decryptOne));
        setMessages((prev) => {
          if (!prev) {
            return older;
          }
          const known = new Set(prev.map((m) => m.id));
          return [...older.filter((m) => !known.has(m.id)), ...prev];
        });
        before = page.nextBeforeId;
      }
      nextBeforeIdRef.current = before;
      setNextBeforeId(before);
    } catch {
      setError("Не удалось догрузить историю");
      return;
    }
    setSearchOpen(false);
    // state применится после рендера — скроллим на следующий тик
    setTimeout(() => {
      listRef.current
        ?.querySelector(`[data-message-id="${id}"]`)
        ?.scrollIntoView({ block: "center" });
    }, 100);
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

  /** Пользователь у нижнего края — новые сообщения/загрузившиеся картинки держим внизу. */
  const stickToBottomRef = useRef(true);
  const scrollToBottom = () => bottomRef.current?.scrollIntoView({ block: "end" });

  // Скролл вьюпорта переключает прилипание: уехал вверх читать историю — не дёргаем
  useEffect(() => {
    const viewport = listRef.current?.closest('[data-slot="scroll-area-viewport"]');
    if (!viewport) {
      return;
    }
    const onScroll = () => {
      stickToBottomRef.current =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 80;
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom();
    }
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
      // Receipt «доставлено» шлёт MessengerView на каждое входящее (диалог
      // может быть закрыт); здесь — «прочитано»: сообщение на экране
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

  // «Доставлено»: клиент собеседника получил сообщения — свои помечаем без рефетча
  useEffect(() => {
    if (!deliveredTick || deliveredTick.conversationId !== conversation.id) {
      return;
    }
    setMessages((prev) =>
      (prev ?? []).map((message) =>
        message.username === currentUsername ? { ...message, delivered: true } : message,
      ),
    );
  }, [deliveredTick, conversation.id, currentUsername]);

  // Реакция по WS (поставил/снял кто-то из участников, включая наши другие устройства)
  useEffect(() => {
    if (!reactionTick || reactionTick.conversationId !== conversation.id) {
      return;
    }
    setMessages((prev) =>
      (prev ?? []).map((message) =>
        message.id === reactionTick.messageId
          ? applyReaction(message, reactionTick.emoji, reactionTick.username, reactionTick.added)
          : message,
      ),
    );
  }, [reactionTick, conversation.id]);

  // Правка по WS: тело новое — расшифровываем как обычное входящее и подменяем.
  // isOwn зависит от автора: своё правку (с другого устройства) гоним по send-цепочке,
  // чужую — по receive-цепочке; автор едет в событии не всегда, ищем в ленте по id.
  useEffect(() => {
    if (!editTick || editTick.conversationId !== conversation.id) {
      return;
    }
    const target = (messagesRef.current ?? []).find((m) => m.id === editTick.messageId);
    const isOwnMessage = target?.username === currentUsername;
    let cancelled = false;
    void (async () => {
      const plain = editTick.encrypted
        ? await decryptMessage(await ensureKeyMaterial(deviceId), editTick.content, {
            isOwn: isOwnMessage,
            username: currentUsername,
            senderUsername: target?.username ?? currentUsername,
            deviceId,
            groupId: isGroup ? conversation.id : undefined,
          }).catch((e) => {
            console.warn(`edit decrypt failed: id=${editTick.messageId}`, e);
            return "⚠ Не удалось расшифровать";
          })
        : editTick.content;
      if (cancelled) {
        return;
      }
      setMessages((prev) =>
        (prev ?? []).map((message) =>
          message.id === editTick.messageId ? { ...message, plain, content: editTick.content, edited: true } : message,
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [editTick, conversation.id, currentUsername, deviceId, isGroup]);

  // Удаление по WS — сообщение исчезает из ленты (без надгробия: удалил и удалил)
  useEffect(() => {
    if (!deleteTick || deleteTick.conversationId !== conversation.id) {
      return;
    }
    setMessages((prev) => (prev ?? []).filter((message) => message.id !== deleteTick.messageId));
  }, [deleteTick, conversation.id]);

  /**
   * Переключение реакции: если наш логин уже среди реагировавших — снимаем (DELETE),
   * иначе ставим (PUT). Локально применяем сразу (оптимистично): сервер себе
   * событие не шлёт, а откат при ошибке — редкий случай, лечится рефетчем истории.
   */
  const toggleReaction = (message: DisplayMessage, emoji: string) => {
    const mine = (message.reactions ?? []).find((r) => r.emoji === emoji)?.usernames.includes(currentUsername) ?? false;
    setMessages((prev) =>
      (prev ?? []).map((m) => (m.id === message.id ? applyReaction(m, emoji, currentUsername, !mine) : m)),
    );
    api(
      `/api/conversations/${conversation.id}/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`,
      { method: mine ? "DELETE" : "PUT" },
    ).catch(() => undefined);
    setReactionMenu(null);
  };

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

  /** Срез текста сообщения для цитаты: одна строка, до QUOTE_SNIPPET_MAX символов. */
  const snippetOf = (m: DisplayMessage): string => {
    const attachment = parseAttachmentText(m.plain);
    const raw = attachment ? (attachment.caption ?? "Вложение") : m.plain;
    const oneLine = raw.replace(/\s+/g, " ").trim();
    return oneLine.length > QUOTE_SNIPPET_MAX ? `${oneLine.slice(0, QUOTE_SNIPPET_MAX - 1)}…` : oneLine;
  };

  /** Подпись даты-разделителя в ленте: Сегодня / Вчера / 5 декабря 2026. */
  const dayLabelOf = (ts: string): string => {
    const d = new Date(ts);
    if (isToday(d)) {
      return "Сегодня";
    }
    if (isYesterday(d)) {
      return "Вчера";
    }
    return format(d, "d MMMM yyyy", { locale: ru });
  };

  /** Ссылка на цитату для конверта ответа. */
  const quoteOf = (m: DisplayMessage): QuoteRef => ({ id: m.id, u: m.username, x: snippetOf(m) });

  /** Отображаемое имя автора цитаты («Вы» для своих; чужой не из чата — логин). */
  const quoteAuthorName = (username: string): string => {
    if (username === currentUsername) {
      return "Вы";
    }
    const fromMembers = isGroup ? members?.find((m) => m.username === username)?.displayName : undefined;
    if (fromMembers) {
      return fromMembers;
    }
    if (!isGroup && username === conversation.peer) {
      return conversation.displayName || username;
    }
    return username;
  };

  /**
   * Шифрует plaintext нужным конвертом и сохраняет сообщение на сервере.
   * Личное (v=5, ratchet) / групповое (v=6, sender keys). Связки перечитываем
   * на каждой отправке: молча шифровать на устаревший состав или prekey нельзя.
   */
  const deliverText = async (text: string) => {
    const quote = replyTarget ? quoteOf(replyTarget) : null;
    const body = buildReplyMessage(text, quote);
    const material = await ensureKeyMaterial(deviceId);
    const content = isGroup
      ? await encryptGroupMessage(
          material,
          deviceId,
          conversation.id,
          await buildGroupMembers(),
          body,
        )
      : await encryptPersonalMessage(
          material,
          deviceId,
          await buildPersonalRecipients(material, conversation.peer ?? "", currentUsername),
          body,
        );
    const stored = await api<Message>(MESSAGES_BASE(conversation.id), {
      method: "POST",
      body: { content, encrypted: true, replyToId: quote?.id ?? null },
    });
    // Локальное эхо: свой текст показываем как есть (серверное тело — шифротекст).
    // Дедуп по id: WS-эхо отправителю может прийти раньше ответа POST.
    setMessages((prev) =>
      prev?.some((m) => m.id === stored.id) ? prev : [{ ...stored, plain: body }, ...(prev ?? [])],
    );
    setReplyTarget(null);
    onActivity();
  };

  const send = async () => {
    if (editingTarget) {
      await submitEdit();
      return;
    }
    const text = draft.trim();
    if (!text || !ready || sending) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      await deliverText(text);
      setDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить сообщение");
    } finally {
      setSending(false);
    }
  };

  /**
   * Правка своего сообщения: шифруем новое тело тем же конвертом, что обычную
   * отправку (ratchet-цепочка поддерживает out-of-order), сохраняем через PATCH.
   * Локально подменяем тело сразу — WS-эхо автору придёт идемпотентно.
   */
  const submitEdit = async () => {
    const text = draft.trim();
    const target = editingTarget;
    if (!text || !target || sending) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      const material = await ensureKeyMaterial(deviceId);
      const content = isGroup
        ? await encryptGroupMessage(material, deviceId, conversation.id, await buildGroupMembers(), text)
        : await encryptPersonalMessage(
            material,
            deviceId,
            await buildPersonalRecipients(material, conversation.peer ?? "", currentUsername),
            text,
          );
      const stored = await api<Message>(`${MESSAGES_BASE(conversation.id)}/${target.id}`, {
        method: "PATCH",
        body: { content, encrypted: true },
      });
      setMessages((prev) =>
        (prev ?? []).map((m) => (m.id === stored.id ? { ...m, ...stored, plain: text } : m)),
      );
      setEditingTarget(null);
      setDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось изменить сообщение");
    } finally {
      setSending(false);
    }
  };

  /** Удаление своего сообщения для всех: сразу DELETE, сообщение исчезает из ленты. */
  const removeMessage = async (target: DisplayMessage) => {
    setError(null);
    try {
      await api(`${MESSAGES_BASE(conversation.id)}/${target.id}`, { method: "DELETE" });
      setMessages((prev) => (prev ?? []).filter((m) => m.id !== target.id));
      if (editingTarget?.id === target.id) {
        setEditingTarget(null);
        setDraft("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось удалить сообщение");
    }
  };

  /** Вход в режим правки: черновик = текущему тексту, ответ отменяем. */
  const startEdit = (target: DisplayMessage) => {
    setEditingTarget(target);
    setDraft(target.plain);
    setReplyTarget(null);
  };

  /** Открывает диалог выбора целевого чата для пересылки. */
  const startForward = (target: DisplayMessage) => {
    setForwardSource(target);
    setForwardList(null);
    api<Conversation[]>("/api/conversations")
      .then(setForwardList)
      .catch(() => setForwardList([]));
  };

  /**
   * Пересылка в выбранный диалог: тело (plain — текст или JSON вложения,
   * ссылка на attachment валидна в любом диалоге) оборачивается атрибуцией
   * автора и шифруется обычным конвертом целевого чата. Серверный replyToId
   * не ставим: якорь живёт в другом диалоге, сервер бы отклонил его как 404.
   */
  const doForward = async (target: Conversation) => {
    const source = forwardSource;
    if (!source || sending) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      const body = buildReplyMessage(source.plain, quoteOf(source));
      const content = await encryptForConversation(target, currentUsername, deviceId, body);
      const stored = await api<Message>(MESSAGES_BASE(target.id), {
        method: "POST",
        body: { content, encrypted: true, replyToId: null },
      });
      // Цель — открытый чат: локальное эхо (серверное тело — шифротекст)
      if (target.id === conversation.id) {
        setMessages((prev) =>
          prev && !prev.some((m) => m.id === stored.id) ? [{ ...stored, plain: body }, ...prev] : prev,
        );
      }
      setForwardSource(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось переслать сообщение");
    } finally {
      setSending(false);
    }
  };

  /** Проверка лимита размера: первый превышенный файл роняет всю отправку. */
  const ensureFilesFit = (files: File[]): boolean => {
    if (files.some((f) => f.size > MAX_ATTACHMENT_BYTES)) {
      setError(attachmentTooLargeMessage());
      return false;
    }
    return true;
  };

  /** Файл → метаданные вложения: HEIC-конвертация, шифрование file key, загрузка тела. */
  const prepareAttachment = async (file: File): Promise<AttachmentMeta> => {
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
    return { t: "gossips.file", aid: ref.id, k: keyB64, iv: ivB64, n: file.name, m: mime, s: ref.size };
  };

  /** Вложение: файл шифруется случайным file key, тело грузится на сервер, ссылка едёт обычным E2E-сообщением (с подписью в том же JSON). */
  const sendFile = async (file: File, caption?: string) => {
    if (!ready || sending) {
      return;
    }
    if (!ensureFilesFit([file])) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      const meta = await prepareAttachment(file);
      await deliverText(buildAttachmentMessage(meta, caption));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить вложение");
    } finally {
      setSending(false);
    }
  };

  /** Несколько файлов одним сообщением (альбом): одна общая подпись на всё. */
  const sendFiles = async (files: File[], caption?: string) => {
    if (!ready || sending) {
      return;
    }
    if (!ensureFilesFit(files)) {
      return;
    }
    if (files.length > MAX_ALBUM_FILES) {
      setError(`Не больше ${MAX_ALBUM_FILES} файлов за раз`);
      return;
    }
    setSending(true);
    setError(null);
    try {
      // Тела грузим последовательно: флаг sending общий, параллельно не выйдет
      const metas: AttachmentMeta[] = [];
      for (const file of files) {
        metas.push(await prepareAttachment(file));
      }
      await deliverText(buildAttachmentSetMessage(metas, caption));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить вложение");
    } finally {
      setSending(false);
    }
  };

  /** Выбор файлов открывает диалог предпросмотра — отправка только оттуда. */
  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    // Те же файлы должно быть можно выбрать дважды подряд
    e.target.value = "";
    if (picked.length > 0) {
      setPendingFiles(picked.slice(0, MAX_ALBUM_FILES));
      setAttachSeq((s) => s + 1);
    }
  };

  const title = conversation.displayName || conversation.peer || conversation.title || "Группа";

  // Присутствие пира: печатает важнее online, online важнее lastSeen
  const peerPresence = !isGroup && presenceOf ? presenceOf(conversation.peer ?? "") : undefined;
  const presenceSuffix = peerPresence
    ? peerPresence.online
      ? "в сети"
      : peerPresence.lastSeen
        ? `был(а) ${format(new Date(peerPresence.lastSeen), "d MMM, HH:mm", { locale: ru })}`
        : null
    : null;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      {/* Шапка чата */}
      <header className="flex items-center gap-3 border-b p-3">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Назад к списку">
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
        <UserAvatar username={isGroup ? null : conversation.peer} label={title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{title}</span>
          </div>
          <span className="block truncate text-xs text-muted-foreground">
            {isGroup
              ? members
                ? `${members.length} ${memberCountLabel(members.length)}: ${members.map((m) => m.displayName).join(", ")}`
                : "Загрузка участников…"
              : `@${conversation.peer}`}
            {peerTyping && <span className="text-primary"> · печатает…</span>}
            {!peerTyping && presenceSuffix && <span> · {presenceSuffix}</span>}
          </span>
        </div>
        {searchOpen ? (
          <div className="relative min-w-0 flex-1">
            <Input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearchOpen(false);
                  setSearchQuery("");
                  setSearchResults(null);
                }
              }}
              placeholder="Поиск в диалоге…"
              className="h-8"
              aria-label="Поиск в диалоге"
            />
            {(searching || searchResults !== null) && (
              <div className="absolute right-0 left-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-lg border bg-popover shadow-lg">
                {searching && (
                  <p className="px-3 py-2 text-sm text-muted-foreground">Ищем…</p>
                )}
                {!searching && searchResults !== null && searchResults.length === 0 && (
                  <p className="px-3 py-2 text-sm text-muted-foreground">Ничего не найдено</p>
                )}
                {!searching &&
                  searchResults?.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => void jumpToMessage(m.id)}
                      className="block w-full px-3 py-2 text-left transition-colors hover:bg-accent"
                    >
                      <span className="block truncate text-sm">{snippetOf(m)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {quoteAuthorName(m.username)} · {dayLabelOf(m.timestamp)}
                      </span>
                    </button>
                  ))}
                {!searching && searchLimited && (
                  <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                    Просмотрены последние {SEARCH_MAX_PAGES * HISTORY_PAGE} сообщений — глубже не искали.
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setSearchOpen(true)}
            aria-label="Поиск по диалогу"
            title="Поиск по диалогу"
          >
            <Search className="size-4" aria-hidden />
          </Button>
        )}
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

      {/* История (newest first с сервера — рендерим от старых к новым).
          min-h-0 обязателен: без него flex-элемент растёт по контенту
          за пределы вьюпорта и ползунок не появляется. */}
      <ScrollArea className="min-h-0 flex-1">
        <div
          ref={listRef}
          className="flex flex-col gap-1.5 p-4"
          // Картинки вложений догружаются после скролла — досвечиваем низ,
          // если пользователь не ушёл читать историю (stickToBottom)
          onLoadCapture={() => {
            if (stickToBottomRef.current) {
              scrollToBottom();
            }
          }}
        >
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
          {[...(messages ?? [])].filter((m) => !m.deleted).reverse().map((message, index, visible) => {
            // Разделитель дня: первое видимое сообщение тоже подписываем,
            // дальше — при смене календарного дня относительно предыдущего
            const prev = index > 0 ? visible[index - 1] : null;
            const dayDivider =
              prev === null || !isSameDay(new Date(prev.timestamp), new Date(message.timestamp));
            const divider = dayDivider && (
              <div className="flex justify-center py-1">
                <span className="rounded-full bg-secondary/70 px-3 py-1 text-xs text-muted-foreground">
                  {dayLabelOf(message.timestamp)}
                </span>
              </div>
            );
            if (message.system) {
              // Серверное событие группы: создание, вступление, выход, роли — без пузыря, по центру
              return (
                <Fragment key={message.id}>
                  {divider}
                  <div className="flex justify-center py-1">
                    <span className="rounded-full bg-secondary/70 px-3 py-1 text-xs text-muted-foreground">
                      {message.plain}
                    </span>
                  </div>
                </Fragment>
              );
            }
            const own = message.username === currentUsername;
            const author = isGroup && !own
              ? members?.find((m) => m.username === message.username)?.displayName || message.username
              : null;
            const reply = parseReplyText(message.plain);
            const attachment = parseAttachmentText(reply ? reply.body : message.plain);
            // Картинки без «рамки»: пузырь без отступов, фон общий, виден в швах
            const flush = attachment !== null && attachment.items.some((m) => m.m.startsWith(IMAGE_MIME_PREFIX));
            const reactions = message.reactions ?? [];
            return (
              <Fragment key={message.id}>
                {divider}
                <div className={`flex flex-col ${own ? "items-end" : "items-start"}`}>
                <div
                  data-message-id={message.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setReactionMenu({ messageId: message.id, x: e.clientX, y: e.clientY });
                  }}
                  className={`max-w-[75%] rounded-2xl text-[15px] leading-relaxed ${
                    own ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-secondary"
                  } ${flush ? "overflow-hidden" : "px-3.5 py-2"}`}
                >
                  {author && (
                    <p className={`mb-0.5 text-xs font-semibold text-primary/80 ${flush ? "px-3.5 pt-2" : ""}`}>
                      {author}
                    </p>
                  )}
                  {reply && (
                    <div
                      className={`mb-1.5 rounded-lg border-l-2 border-primary/60 bg-foreground/5 px-2 py-1 ${
                        flush ? "mx-3.5 mt-2" : ""
                      }`}
                    >
                      <p className="truncate text-xs font-semibold text-primary/90">
                        {quoteAuthorName(reply.quote.u)}
                      </p>
                      <p className="truncate text-xs opacity-75">{reply.quote.x}</p>
                    </div>
                  )}
                  {attachment ? (
                    <>
                      <div className={attachment.items.length > 1 ? albumWrapClass(attachment.items.length) : undefined}>
                        {attachment.items.map((meta, i) => (
                          <AttachmentView
                            key={meta.aid}
                            conversationId={conversation.id}
                            meta={meta}
                            own={own}
                            cellClassName={
                              attachment.items.length > 1
                                ? albumCellClass(attachment.items.length, i, meta.m.startsWith(IMAGE_MIME_PREFIX))
                                : undefined
                            }
                            imgClassName={
                              attachment.items.length === 2
                                ? "w-full max-h-64"
                                : attachment.items.length > 2 && meta.m.startsWith(IMAGE_MIME_PREFIX)
                                  ? "h-full w-full object-cover"
                                  : flush
                                    ? "max-h-72 max-w-full"
                                    : undefined
                            }
                          />
                        ))}
                      </div>
                      {attachment.caption && (
                        <p className={`mt-1 break-words whitespace-pre-wrap ${flush ? "px-3.5" : ""}`}>
                          {attachment.caption}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="break-words whitespace-pre-wrap">{reply ? reply.body : message.plain}</p>
                  )}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                      own ? "text-primary-foreground/70" : "text-muted-foreground"
                    } ${flush ? "px-3.5 pb-2" : ""}`}
                  >
                    {format(new Date(message.timestamp), "HH:mm")}
                    {message.edited && <span className="italic">изменено</span>}
                    {own &&
                      (message.read ? (
                        // Прочитано — две тёмно-синие галочки (светлые тона сливались с зелёным фоном)
                        <CheckCheck className="size-3 text-blue-800" aria-label="Прочитано" />
                      ) : message.delivered ? (
                        // Доставлено клиенту собеседника — две обычные
                        <CheckCheck className="size-3" aria-label="Доставлено" />
                      ) : (
                        // Отправлено на сервер — одна
                        <Check className="size-3" aria-label="Отправлено" />
                      ))}
                  </div>
                </div>
                {reactions.length > 0 && (
                  <div className="mt-1 flex max-w-[75%] flex-wrap gap-1">
                    {reactions.map((reaction) => {
                      const mine = reaction.usernames.includes(currentUsername);
                      return (
                        <button
                          key={reaction.emoji}
                          type="button"
                          onClick={() => toggleReaction(message, reaction.emoji)}
                          aria-label={`Реакция ${reaction.emoji}: ${reaction.usernames.length}`}
                          className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors ${
                            mine
                              ? "border-primary/60 bg-primary/15 text-foreground"
                              : "border-transparent bg-secondary/80 text-muted-foreground hover:bg-secondary"
                          }`}
                        >
                          <span aria-hidden>{reaction.emoji}</span>
                          <span>{reaction.usernames.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                </div>
              </Fragment>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Контекстное меню реакций: правый клик/долгое нажатие на сообщение */}
      {reactionMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setReactionMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setReactionMenu(null);
            }}
          />
          <div
            role="menu"
            aria-label="Действия с сообщением"
            className="fixed z-50 flex flex-col gap-1 rounded-2xl border bg-background p-1.5 shadow-lg"
            style={{
              left: Math.min(reactionMenu.x, window.innerWidth - 260),
              top: Math.max(reactionMenu.y - 210, 8),
            }}
          >
            <div className="flex items-center gap-1">
              {REACTION_EMOJIS.map((emoji) => {
                const target = (messages ?? []).find((m) => m.id === reactionMenu.messageId);
                const mine =
                  target?.reactions?.find((r) => r.emoji === emoji)?.usernames.includes(currentUsername) ?? false;
                return (
                  <button
                    key={emoji}
                    type="button"
                    role="menuitem"
                    aria-label={`Поставить реакцию ${emoji}${mine ? " (снять)" : ""}`}
                    title={mine ? "Снять реакцию" : "Поставить реакцию"}
                    onClick={() => target && toggleReaction(target, emoji)}
                    className={`rounded-full px-1.5 py-0.5 text-lg leading-none transition-colors hover:bg-secondary ${
                      mine ? "bg-primary/15" : ""
                    }`}
                  >
                    <span aria-hidden>{emoji}</span>
                  </button>
                );
              })}
            </div>
            <div className="h-px w-full bg-border" aria-hidden />
            <div className="flex flex-col">
              <button
                type="button"
                role="menuitem"
                aria-label="Ответить на сообщение"
                title="Ответить"
                onClick={() => {
                  const target = (messages ?? []).find((m) => m.id === reactionMenu.messageId);
                  if (target) {
                    setReplyTarget(target);
                  }
                  setReactionMenu(null);
                }}
                className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors hover:bg-secondary"
              >
                <CornerUpLeft className="size-4" aria-hidden />
                Ответить
              </button>
              <button
                type="button"
                role="menuitem"
                aria-label="Переслать сообщение"
                title="Переслать"
                onClick={() => {
                  const target = (messages ?? []).find((m) => m.id === reactionMenu.messageId);
                  if (target) {
                    startForward(target);
                  }
                  setReactionMenu(null);
                }}
                className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors hover:bg-secondary"
              >
                <Forward className="size-4" aria-hidden />
                Переслать
              </button>
              {(() => {
                const target = (messages ?? []).find((m) => m.id === reactionMenu.messageId);
                if (!target || target.username !== currentUsername) {
                  return null;
                }
                const editable = parseAttachmentText(target.plain) === null;
                return (
                  <>
                    {editable && (
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Изменить сообщение"
                        title="Изменить"
                        onClick={() => {
                          startEdit(target);
                          setReactionMenu(null);
                        }}
                        className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors hover:bg-secondary"
                      >
                        <Pencil className="size-4" aria-hidden />
                        Изменить
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Удалить сообщение"
                      title="Удалить"
                      onClick={() => {
                        void removeMessage(target);
                        setReactionMenu(null);
                      }}
                      className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-destructive transition-colors hover:bg-secondary"
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Удалить
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        </>
      )}

      {/* Композер */}
      {editingTarget && (
        <div className="flex items-center gap-2 border-t bg-secondary/40 px-3 py-1.5 text-xs">
          <Pencil className="size-3.5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-primary">Изменение сообщения</p>
            <p className="truncate text-muted-foreground">{snippetOf(editingTarget)}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => {
              setEditingTarget(null);
              setDraft("");
            }}
            aria-label="Отменить правку"
            title="Отменить правку"
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>
      )}
      {replyTarget && (
        <div className="flex items-center gap-2 border-t bg-secondary/40 px-3 py-1.5 text-xs">
          <CornerUpLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-primary">{quoteAuthorName(replyTarget.username)}</p>
            <p className="truncate text-muted-foreground">{snippetOf(replyTarget)}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => setReplyTarget(null)}
            aria-label="Отменить ответ"
            title="Отменить ответ"
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>
      )}
      <div className={`p-3 ${replyTarget || editingTarget ? "" : "border-t"}`}>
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
            multiple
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
            {sending ? "…" : editingTarget ? "Сохранить" : "Отправить"}
          </Button>
        </form>
      </div>

      <AttachmentSendDialog
        key={attachSeq}
        files={pendingFiles}
        sending={sending}
        onCancel={() => setPendingFiles([])}
        onAddFiles={(more) => setPendingFiles((prev) => [...prev, ...more].slice(0, MAX_ALBUM_FILES))}
        onSend={(caption) => {
          const queue = pendingFiles;
          setPendingFiles([]);
          if (queue.length === 1) {
            void sendFile(queue[0], caption);
          } else if (queue.length > 1) {
            // Альбом: несколько файлов ОДНИМ сообщением, подпись общая
            void sendFiles(queue, caption);
          }
        }}
      />

      {/* Пересылка: выбор целевого диалога */}
      <Dialog
        open={forwardSource !== null}
        onOpenChange={(open) => {
          if (!open) {
            setForwardSource(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Переслать сообщение</DialogTitle>
          </DialogHeader>
          <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {forwardList === null && (
              <p className="py-4 text-center text-sm text-muted-foreground">Загрузка диалогов…</p>
            )}
            {forwardList !== null &&
              forwardList.filter((c) => c.id !== conversation.id).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={sending}
                  onClick={() => void doForward(c)}
                  className="flex items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-secondary disabled:opacity-50"
                >
                  <span aria-hidden>{c.type === "group" ? "👥" : "👤"}</span>
                  <span className="truncate">{c.title || c.displayName || c.peer || c.id}</span>
                </button>
              ))}
            {forwardList !== null &&
              forwardList.filter((c) => c.id !== conversation.id).length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">Других диалогов пока нет</p>
              )}
          </div>
        </DialogContent>
      </Dialog>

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
