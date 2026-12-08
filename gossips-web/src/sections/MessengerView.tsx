import { useCallback, useEffect, useRef, useState } from "react";
import { LogOut, MessageSquareLock, MessagesSquare, MonitorSmartphone, Pencil, Plus, ShieldAlert, Users, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { ensureKeyMaterial } from "@/lib/crypto";
import { decryptMessage } from "@/lib/e2e";
import { attachmentSummary, parseAttachmentText } from "@/lib/attachments";
import { parseReplyText } from "@/lib/reply";
import { ensureNotifyPermission, notifyMessage, renderUnreadBadge } from "@/lib/badge";
import { myDeviceId } from "@/lib/device";
import { api, ApiError } from "@/lib/api";
import { syncMyKey } from "@/lib/keys";
import { joinTabLeader, type TabRole } from "@/lib/tab-leader";
import { connectRealtime } from "@/lib/realtime";
import type { Contact, Conversation, Message } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import UserAvatar from "@/components/UserAvatar";
import ChatView from "@/sections/ChatView";
import type { DeliveredTick, DeleteTick, EditTick, MembersTick, ReactionTick, ReadTick, TypingTick } from "@/sections/ChatView";
import ContactsView from "@/sections/ContactsView";
import DevicesDialog from "@/sections/DevicesDialog";
import JoinDialog from "@/sections/JoinDialog";
import ProfileDialog from "@/sections/ProfileDialog";

/** Живое сообщение, пришедшее по WebSocket, для активного чата. */
export interface LiveMessage {
  conversationId: string;
  message: Message;
  seq: number;
}

/** Ключ sessionStorage для восстановления открытого чата после перезагрузки. */
const ACTIVE_CONVERSATION_KEY = "gossips.activeConversation";

/**
 * Подпись под диалогом в списке. Шифротекст расшифровывается отдельно
 * (previews) — здесь только выбор готового текста; сообщений нет — пустота.
 * Тело может быть завёрнуто в конверт ответа (r1) — подпись берём из тела ответа.
 */
function messagePreview(conversation: Conversation, previews: Record<string, string>): string {
  if (conversation.lastMessage === null) {
    return "";
  }
  if (!conversation.lastMessageEncrypted) {
    return conversation.lastMessage;
  }
  const plain = previews[conversation.id] ?? "Сообщение";
  const reply = parseReplyText(plain);
  const body = reply ? reply.body : plain;
  const attachment = parseAttachmentText(body);
  return attachment ? attachmentSummary(attachment) : body;
}

/**
 * Оболочка мессенджера: сайдбар со списком диалогов + активная переписка.
 * При входе гарантирует наличие identity-ключа и публикует его (E2E-инфраструктура).
 */
function MessengerApp() {
  const { session, logout } = useAuth();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  /** Расшифрованные превью последних сообщений (id диалога -> текст). */
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [active, setActive] = useState<Conversation | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newMode, setNewMode] = useState<"pair" | "group">("pair");
  const [newPeer, setNewPeer] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newMembers, setNewMembers] = useState<string[]>([]);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [newError, setNewError] = useState<string | null>(null);
  const [newPending, setNewPending] = useState(false);
  const [keyPending, setKeyPending] = useState(true);
  const [live, setLive] = useState<LiveMessage | null>(null);
  const [realtimeError, setRealtimeError] = useState(false);
  const [tab, setTab] = useState<"chats" | "contacts">("chats");
  const [profileOpen, setProfileOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  /** Инвайт-код из ссылки (?code=…) — диалог вступления в группу. */
  const [joinCode, setJoinCode] = useState<string | null>(null);
  const [liveTyping, setLiveTyping] = useState<TypingTick | null>(null);
  const [liveRead, setLiveRead] = useState<ReadTick | null>(null);
  const [liveDelivered, setLiveDelivered] = useState<DeliveredTick | null>(null);
  const [liveReaction, setLiveReaction] = useState<ReactionTick | null>(null);
  const [liveMembers, setLiveMembers] = useState<MembersTick | null>(null);
  const [liveEdit, setLiveEdit] = useState<EditTick | null>(null);
  const [liveDelete, setLiveDelete] = useState<DeleteTick | null>(null);
  /** Диалоги, где собеседник сейчас печатает: id → момент угасания (Date.now()). */
  const [typingMap, setTypingMap] = useState<Record<string, number>>({});
  /** Присутствие пользователей: логин → online + lastSeen (ISO) из событий WS. */
  const [presence, setPresence] = useState<Record<string, { online: boolean; lastSeen: string | null }>>({});
  const typingTimers = useRef<Record<string, number>>({});

  const activeRef = useRef<Conversation | null>(null);
  activeRef.current = active;
  const liveSeq = useRef(0);
  const typingSeq = useRef(0);
  const readSeq = useRef(0);
  const deliveredSeq = useRef(0);
  const reactionSeq = useRef(0);
  const membersSeq = useRef(0);
  const editSeq = useRef(0);
  const deleteSeq = useRef(0);

  const username = session?.username ?? "";
  const usernameRef = useRef(username);
  usernameRef.current = username;
  /** device_id этого браузера — расшифровка превью строго по нему. */
  const deviceId = myDeviceId();

  /** Событие от второй стороны: в pair — от собеседника, в группе — от любого другого участника. */
  const isFromOtherSide = (eventUsername: string): boolean => {
    const active = activeRef.current;
    if (!active) {
      return false;
    }
    return active.type === "group"
      ? eventUsername !== usernameRef.current
      : eventUsername === active.peer;
  };

  const refresh = useCallback(() => {
    api<Conversation[]>("/api/conversations")
      .then(setConversations)
      .catch(() => setLoadError("Не удалось загрузить диалоги"));
  }, []);

  /**
   * Браузерное уведомление о новом сообщении: тело расшифровываем (как превью),
   * ответ разворачиваем, вложение подписываем кратко. Показываем только на
   * скрытой вкладке — в активном окне сообщение и так видно.
   */
  const notifyNewMessage = useCallback(async (conversation: Conversation | null, message: Message) => {
    if (!document.hidden) {
      return;
    }
    const material = await ensureKeyMaterial(deviceId).catch(() => null);
    if (!material || !document.hidden) {
      return;
    }
    const plain = await decryptMessage(material, message.content, {
      isOwn: false,
      username: usernameRef.current,
      senderUsername: message.username,
      deviceId,
      groupId: conversation?.type === "group" ? conversation.id : undefined,
    }).catch(() => "Сообщение");
    const reply = parseReplyText(plain);
    const body = reply ? reply.body : plain;
    const attachment = parseAttachmentText(body);
    const sender =
      conversation?.type === "group" || !conversation?.displayName
        ? message.username
        : conversation.displayName;
    notifyMessage(sender, attachment ? attachmentSummary(attachment) : body);
  }, [deviceId]);

  /** Актуальный список диалогов для realtime-обработчика (замыкание устаревает). */
  const conversationsRef = useRef<Conversation[] | null>(null);
  conversationsRef.current = conversations;

  /** Как долго показываем «печатает…» после последнего сигнала, мс. */
  const TYPING_SIDEBAR_MS = 3500;

  // Инвайт-ссылка (?code=…): показываем диалог вступления в группу.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (code) {
      setJoinCode(code);
    }
  }, []);

  /** Вступили по ссылке: убираем код из адреса, перечитываем список и открываем группу. */
  const handleJoined = async (conversationId: string) => {
    window.history.replaceState({}, "", window.location.pathname);
    setJoinCode(null);
    try {
      const list = await api<Conversation[]>("/api/conversations");
      setConversations(list);
      const joined = list.find((c) => c.id === conversationId);
      if (joined) {
        openConversation(joined);
      }
    } catch {
      setLoadError("Не удалось загрузить диалоги");
    }
  };

  /** Отметка «печатает» по диалогу: обновляет подпись в сайдбаре с таймаутом. */
  const noteTyping = (conversationId: string) => {
    setTypingMap((prev) => ({ ...prev, [conversationId]: Date.now() + TYPING_SIDEBAR_MS }));
    if (typingTimers.current[conversationId]) {
      window.clearTimeout(typingTimers.current[conversationId]);
    }
    typingTimers.current[conversationId] = window.setTimeout(() => {
      setTypingMap((prev) => {
        const next = { ...prev };
        delete next[conversationId];
        return next;
      });
    }, TYPING_SIDEBAR_MS);
  };

  // Расшифровка превью последних сообщений для списка чатов.
  // Тот же decryptMessage, что и в ленте (с кэшем плейнтекстов), — открывать
  // каждый чат ради подписи не нужно. Падение расшифровки: нейтральная заглушка.
  useEffect(() => {
    if (!conversations) {
      return;
    }
    let cancelled = false;
    const encrypted = conversations.filter(
      (c) => c.lastMessageEncrypted && c.lastMessage !== null && c.lastMessageSender !== null,
    );
    void (async () => {
      const material = await ensureKeyMaterial(deviceId).catch(() => null);
      if (cancelled || !material) {
        return;
      }
      const entries = await Promise.all(
        encrypted.map(async (c) => {
          const plain = await decryptMessage(material, c.lastMessage as string, {
            isOwn: c.lastMessageSender === usernameRef.current,
            username: usernameRef.current,
            senderUsername: c.lastMessageSender as string,
            deviceId,
            groupId: c.type === "group" ? c.id : undefined,
          }).catch(() => "Сообщение");
          return [c.id, plain] as const;
        }),
      );
      if (!cancelled) {
        setPreviews((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversations, deviceId]);

  // Realtime: новые сообщения прилетают по WebSocket без рефетча
  useEffect(() => {
    const disconnect = connectRealtime({
      onEvent: (event) => {
        if (event.type === "CONVERSATION_UPDATED") {
          refresh(); // новый диалог (или изменение) — тянем сводки целиком
          return;
        }
        if (event.type === "TYPING") {
          // «печатает» живёт и в сайдбаре — для любого диалога, не только открытого;
          // пир определяем по списку, т.к. активного чата может не быть
          const conv = conversationsRef.current?.find((c) => c.id === event.conversationId);
          const typingPeer = conv
            ? conv.type === "group"
              ? event.username !== usernameRef.current
              : event.username === conv.peer
            : false;
          if (typingPeer) {
            noteTyping(event.conversationId);
            if (activeRef.current?.id === event.conversationId) {
              typingSeq.current += 1;
              setLiveTyping({ seq: typingSeq.current });
            }
          }
          return;
        }
        if (event.type === "MESSAGES_READ") {
          if (activeRef.current?.id === event.conversationId && isFromOtherSide(event.username)) {
            readSeq.current += 1;
            setLiveRead({ seq: readSeq.current, conversationId: event.conversationId });
          }
          return;
        }
        if (event.type === "MESSAGES_DELIVERED") {
          if (activeRef.current?.id === event.conversationId && isFromOtherSide(event.username)) {
            deliveredSeq.current += 1;
            setLiveDelivered({ seq: deliveredSeq.current, conversationId: event.conversationId });
          }
          return;
        }
        if (event.type === "REACTION_ADDED" || event.type === "REACTION_REMOVED") {
          if (activeRef.current?.id === event.conversationId) {
            reactionSeq.current += 1;
            setLiveReaction({
              seq: reactionSeq.current,
              conversationId: event.conversationId,
              messageId: event.messageId,
              username: event.username,
              emoji: event.emoji,
              added: event.type === "REACTION_ADDED",
            });
          }
          return;
        }
        if (event.type === "MEMBERS_CHANGED") {
          if (activeRef.current?.id === event.conversationId) {
            membersSeq.current += 1;
            setLiveMembers({ seq: membersSeq.current, conversationId: event.conversationId });
          }
          return;
        }
        // Правка/удаление приходят и автору (мульти-девайс) — фильтр по стороне
        // не нужен: применяем идемпотентно по id сообщения.
        if (event.type === "MESSAGE_EDITED") {
          if (activeRef.current?.id === event.conversationId) {
            editSeq.current += 1;
            setLiveEdit({
              seq: editSeq.current,
              conversationId: event.conversationId,
              messageId: event.messageId,
              content: event.content,
              encrypted: event.encrypted,
            });
          }
          return;
        }
        if (event.type === "MESSAGE_DELETED") {
          if (activeRef.current?.id === event.conversationId) {
            deleteSeq.current += 1;
            setLiveDelete({
              seq: deleteSeq.current,
              conversationId: event.conversationId,
              messageId: event.messageId,
            });
          }
          return;
        }
        if (event.type === "PRESENCE_STATE") {
          // Полный снимок online-аудитории (при коннекте/reconnect) — перезаписываем карту
          setPresence(() => {
            const next: Record<string, { online: boolean; lastSeen: string | null }> = {};
            for (const name of event.usernames) {
              next[name] = { online: true, lastSeen: null };
            }
            return next;
          });
          return;
        }
        if (event.type === "PRESENCE_ONLINE") {
          setPresence((prev) => ({ ...prev, [event.username]: { online: true, lastSeen: null } }));
          return;
        }
        if (event.type === "PRESENCE_OFFLINE") {
          setPresence((prev) => ({
            ...prev,
            [event.username]: { online: false, lastSeen: event.lastSeen },
          }));
          return;
        }
        const isActive = activeRef.current?.id === event.conversationId;
        // Delivery receipt: сообщение дошло до клиента получателя — у автора
        // станут две галочки. Шлём отсюда: сработает и при закрытом диалоге.
        // Свои сообщения с другого устройства — не повод слать receipt.
        if (event.message.username !== usernameRef.current) {
          api(`/api/conversations/${event.conversationId}/delivered`, { method: "POST" }).catch(() => undefined);
        }
        setConversations((prev) => {
          const list = prev ?? [];
          const existing = list.find((c) => c.id === event.conversationId);
          if (!existing) {
            // Диалога нет в списке (создан на другом устройстве) — тянем всё с сервера
            refresh();
            return list;
          }
          const updated: Conversation = {
            ...existing,
            lastMessage: event.message.content,
            lastMessageAt: event.message.timestamp,
            lastMessageSender: event.message.username,
            lastMessageEncrypted: event.message.encrypted,
            // Свои сообщения (с другого устройства) непрочитанными не считаем
            unreadCount:
              isActive || event.message.username === usernameRef.current
                ? existing.unreadCount
                : existing.unreadCount + 1,
          };
          return [updated, ...list.filter((c) => c.id !== event.conversationId)];
        });
        if (isActive) {
          liveSeq.current += 1;
          setLive({ conversationId: event.conversationId, message: event.message, seq: liveSeq.current });
        }
        // Вкладка скрыта — браузерное уведомление с расшифрованной подписью
        if (document.hidden && event.message.username !== usernameRef.current) {
          const conv = conversationsRef.current?.find((c) => c.id === event.conversationId) ?? null;
          void notifyNewMessage(conv, event.message);
        }
      },
      onOpen: () => {
        setRealtimeError(false);
        refresh(); // после reconnect синхронизируем пропущенное
      },
      onAuthFailed: () => setRealtimeError(true),
    });
    return disconnect;
  }, [refresh]);

  // Публикация identity-ключа при входе — без него нас не смогут шифровать.
  // Расхождение отпечатка с сервером = пересоздание устройства под новым id (см. syncMyKey).
  useEffect(() => {
    setKeyPending(true);
    syncMyKey()
      .catch(() => setLoadError("Не удалось опубликовать E2E-ключ"))
      .finally(() => setKeyPending(false));
    refresh();
  }, [refresh]);

  // Восстановление открытого чата после перезагрузки страницы
  useEffect(() => {
    if (active || !conversations) {
      return;
    }
    const stored = sessionStorage.getItem(ACTIVE_CONVERSATION_KEY);
    if (!stored) {
      return;
    }
    const found = conversations.find((c) => c.id === stored);
    if (found) {
      setActive(found);
    } else {
      sessionStorage.removeItem(ACTIVE_CONVERSATION_KEY);
    }
  }, [conversations, active]);

  // Счётчик непрочитанных в заголовке вкладки и на favicon
  useEffect(() => {
    const total = (conversations ?? []).reduce((sum, c) => sum + c.unreadCount, 0);
    renderUnreadBadge(total);
  }, [conversations]);

  // Разрешение на браузерные уведомления — тихо, один раз за вход
  useEffect(() => {
    ensureNotifyPermission();
  }, []);

  // Исключили из группы (или диалог исчез) — активный чат закрываем
  useEffect(() => {
    if (active && conversations && !conversations.some((c) => c.id === active.id)) {
      closeConversation();
    }
  }, [conversations, active]);

  const openConversation = (conversation: Conversation) => {
    setActive(conversation);
    sessionStorage.setItem(ACTIVE_CONVERSATION_KEY, conversation.id);
    setTab("chats");
    // Свежие сводки (unreadCount) после открытия перечитаем по событию из ChatView
  };

  const closeConversation = () => {
    setActive(null);
    sessionStorage.removeItem(ACTIVE_CONVERSATION_KEY);
  };

  const startConversation = async (username: string) => {
    const peer = username.trim();
    if (!peer || newPending) {
      return;
    }
    setNewPending(true);
    setNewError(null);
    try {
      const conversation = await api<Conversation>("/api/conversations", {
        method: "POST",
        body: { username: peer },
      });
      setNewOpen(false);
      setNewPeer("");
      openCreated(conversation);
    } catch (e) {
      setNewError(e instanceof ApiError ? e.message : "Не удалось создать диалог");
    } finally {
      setNewPending(false);
    }
  };

  const startConversationFromForm = () => void startConversation(newPeer);

  // Открытие диалога создания: в режиме группы нужен ростер контактов для выбора
  const openNewDialog = (open: boolean) => {
    setNewOpen(open);
    setNewError(null);
    if (open) {
      setNewPeer("");
      setNewTitle("");
      setNewMembers([]);
      api<Contact[]>("/api/contacts")
        .then(setContacts)
        .catch(() => setContacts([]));
    }
  };

  const toggleMember = (username: string) => {
    setNewMembers((prev) =>
      prev.includes(username) ? prev.filter((u) => u !== username) : [...prev, username],
    );
  };

  const openCreated = (conversation: Conversation) => {
    setConversations((prev) => [conversation, ...(prev ?? []).filter((c) => c.id !== conversation.id)]);
    setActive(conversation);
    sessionStorage.setItem(ACTIVE_CONVERSATION_KEY, conversation.id);
    setTab("chats");
  };

  const startGroup = async () => {
    const title = newTitle.trim();
    if (!title || newMembers.length < 2 || newPending) {
      return;
    }
    setNewPending(true);
    setNewError(null);
    try {
      const conversation = await api<Conversation>("/api/conversations/group", {
        method: "POST",
        body: { usernames: newMembers, title },
      });
      setNewOpen(false);
      openCreated(conversation);
    } catch (e) {
      setNewError(e instanceof ApiError ? e.message : "Не удалось создать группу");
    } finally {
      setNewPending(false);
    }
  };

  return (
    <div className="flex h-dvh">
      {/* Сайдбар: профиль + список диалогов */}
      <aside
        className={`w-full max-w-xs flex-col border-r bg-sidebar text-sidebar-foreground md:flex ${
          active ? "hidden md:flex" : "flex"
        }`}
      >
        <div className="flex items-center gap-2 p-4">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <MessageSquareLock className="size-5" aria-hidden />
          </div>
          <span className="flex-1 text-lg font-semibold tracking-tight">Gossips</span>
          <Button variant="ghost" size="icon" onClick={() => setDevicesOpen(true)} aria-label="Мои устройства" title="Мои устройства">
            <MonitorSmartphone className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => openNewDialog(true)} aria-label="Новый диалог" title="Новый диалог">
            <Plus className="size-4" aria-hidden />
          </Button>
        </div>
        <Separator />
        <div className="flex border-b">
          <button
            type="button"
            onClick={() => setTab("chats")}
            className={`flex flex-1 items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
              tab === "chats" ? "border-b-2 border-primary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <MessagesSquare className="size-4" aria-hidden />
            Чаты
          </button>
          <button
            type="button"
            onClick={() => setTab("contacts")}
            className={`flex flex-1 items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
              tab === "contacts" ? "border-b-2 border-primary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Users className="size-4" aria-hidden />
            Контакты
          </button>
        </div>

        {realtimeError && (
          <div className="flex items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
            <ShieldAlert className="size-4 shrink-0" aria-hidden />
            Realtime-соединение не авторизовано — обновите страницу или войдите заново.
          </div>
        )}

        {tab === "contacts" && (
          <div className="min-h-0 flex-1">
            <ContactsView onStartConversation={(username) => void startConversation(username)} />
          </div>
        )}

        {tab === "chats" && (
        <ScrollArea className="min-h-0 flex-1">
          {keyPending && (
            <p className="p-4 text-sm text-muted-foreground">Подготовка E2E-ключа…</p>
          )}
          {conversations === null && !loadError && !keyPending && (
            <p className="p-4 text-sm text-muted-foreground">Загрузка диалогов…</p>
          )}
          {loadError && <p className="p-4 text-sm text-destructive">{loadError}</p>}
          {!keyPending && conversations?.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">
              Диалогов пока нет. Нажмите «+», чтобы начать переписку.
            </p>
          )}
          <ul>
            {conversations?.map((conversation) => (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => openConversation(conversation)}
                  className={`flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring ${
                    active?.id === conversation.id ? "bg-sidebar-accent" : ""
                  }`}
                >
                  <UserAvatar
                    username={conversation.type === "pair" ? conversation.peer : null}
                    label={conversation.displayName || conversation.peer || conversation.title || ""}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium">
                        {conversation.displayName || conversation.peer || conversation.title}
                      </span>
                      {conversation.unreadCount > 0 && (
                        <Badge className="px-1.5">{conversation.unreadCount}</Badge>
                      )}
                    </div>
                    <p className="truncate text-sm text-muted-foreground">
                      {(typingMap[conversation.id] ?? 0) > Date.now()
                        ? "печатает…"
                        : messagePreview(conversation, previews)}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </ScrollArea>
        )}

        <Separator />
        <div className="flex items-center gap-3 p-3">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            aria-label="Редактировать профиль"
            title="Профиль"
          >
            <UserAvatar username={username} label={username} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{username}</span>
            <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          <Button variant="ghost" size="icon" onClick={() => void logout()} aria-label="Выйти" title="Выйти">
            <LogOut className="size-4" aria-hidden />
          </Button>
        </div>
      </aside>

      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} onSaved={refresh} />
      <DevicesDialog open={devicesOpen} onOpenChange={setDevicesOpen} />
      {joinCode && (
        <JoinDialog
          code={joinCode}
          onClose={() => setJoinCode(null)}
          onJoined={(conversationId) => void handleJoined(conversationId)}
        />
      )}

      {/* Область переписки */}
      {active ? (
        <ChatView
          conversation={active}
          currentUsername={username}
          onBack={closeConversation}
          onActivity={refresh}
          liveMessage={live}
          typingTick={liveTyping}
          readTick={liveRead}
          deliveredTick={liveDelivered}
          reactionTick={liveReaction}
          membersTick={liveMembers}
          editTick={liveEdit}
          deleteTick={liveDelete}
          presenceOf={(name) => presence[name]}
          onLeft={refresh}
        />
      ) : (
        <main className="hidden min-w-0 flex-1 items-center justify-center bg-background p-8 md:flex">
          <div className="w-full max-w-sm text-center">
            <MessagesSquare className="mx-auto mb-4 size-10 text-muted-foreground" aria-hidden />
            <h1 className="text-lg font-semibold">Выберите диалог</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Или начните новый — кнопка «+» в панели слева. Все сообщения шифруются
              end-to-end на вашем устройстве.
            </p>
          </div>
        </main>
      )}

      {/* Диалог создания переписки: 1-на-1 или группа */}
      <Dialog open={newOpen} onOpenChange={openNewDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Новая переписка</DialogTitle>
            <DialogDescription>
              Личный диалог с одним пользователем или групповая беседа с несколькими.
            </DialogDescription>
          </DialogHeader>
          <div className="flex rounded-lg border p-0.5" role="tablist" aria-label="Тип переписки">
            {(["pair", "group"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={newMode === mode}
                onClick={() => {
                  setNewMode(mode);
                  setNewError(null);
                }}
                className={`flex-1 rounded-md py-1.5 text-sm transition-colors ${
                  newMode === mode ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {mode === "pair" ? "Диалог" : "Группа"}
              </button>
            ))}
          </div>
          {newMode === "pair" ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                startConversationFromForm();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="new-peer">Имя пользователя</Label>
                <Input
                  id="new-peer"
                  value={newPeer}
                  onChange={(e) => setNewPeer(e.target.value)}
                  minLength={3}
                  maxLength={64}
                  autoComplete="off"
                  required
                />
              </div>
              {newError && (
                <p role="alert" className="text-sm text-destructive">
                  {newError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => openNewDialog(false)}>
                  <X className="size-4" aria-hidden />
                  Отмена
                </Button>
                <Button type="submit" disabled={newPending || !newPeer.trim()}>
                  {newPending ? "Подождите…" : "Начать диалог"}
                </Button>
              </div>
            </form>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void startGroup();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="new-title">Название группы</Label>
                <Input
                  id="new-title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  minLength={1}
                  maxLength={128}
                  autoComplete="off"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Участники ({newMembers.length} выбрано, минимум 2)</Label>
                <div className="max-h-48 overflow-y-auto rounded-lg border">
                  {contacts === null && (
                    <p className="p-3 text-sm text-muted-foreground">Загрузка контактов…</p>
                  )}
                  {contacts?.length === 0 && (
                    <p className="p-3 text-sm text-muted-foreground">
                      Контактов пока нет — добавьте их на вкладке «Контакты».
                    </p>
                  )}
                  {contacts?.map((contact) => {
                    const label = contact.displayName || contact.username;
                    return (
                      <label
                        key={contact.username}
                        className="flex cursor-pointer items-center gap-3 p-2.5 transition-colors hover:bg-secondary"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={newMembers.includes(contact.username)}
                          onChange={() => toggleMember(contact.username)}
                          aria-label={`Выбрать ${label}`}
                        />
                        <UserAvatar username={contact.username} label={label} className="size-7" textClassName="text-xs" />
                        <span className="min-w-0 truncate text-sm">{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              {newError && (
                <p role="alert" className="text-sm text-destructive">
                  {newError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => openNewDialog(false)}>
                  <X className="size-4" aria-hidden />
                  Отмена
                </Button>
                <Button type="submit" disabled={newPending || !newTitle.trim() || newMembers.length < 2}>
                  {newPending ? "Подождите…" : "Создать группу"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Конфликт ключей обрабатывается в syncMyKey: расхождение с сервером —
          это новое устройство под новым id, диалог не требуется */}
    </div>
  );
}

/**
 * Обёртка с выбором лидерской вкладки. Мессенджер работает только в одной
 * вкладке: две открытые вкладки гонкой затирают ratchet-состояния сессий
 * в IndexedDB, сообщения становятся нечитаемыми безвозвратно. Вторая вкладка
 * видит заглушку; когда лидер закрывается (heartbeat молчит), лок забирает
 * следующая вкладка автоматически.
 */
export default function MessengerView() {
  const [tabRole, setTabRole] = useState<TabRole | null>(null);
  useEffect(() => {
    const leader = joinTabLeader();
    setTabRole(leader.role);
    // Роль может смениться follower -> leader (лидер умер, лок забрали);
    // обратно (leader -> follower) не меняется — сдаём лок только закрытием.
    const timer = window.setInterval(() => {
      if (leader.role === "leader") {
        setTabRole("leader");
        window.clearInterval(timer);
      }
    }, 1000);
    return () => {
      window.clearInterval(timer);
      leader.dispose();
    };
  }, []);

  if (tabRole !== "leader") {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        <MessagesSquare className="size-10 opacity-40" aria-hidden />
        <p className="text-lg font-medium">
          {tabRole === null ? "Открываем мессенджер…" : "Мессенджер уже открыт в другой вкладке"}
        </p>
        {tabRole === "follower" && (
          <p className="max-w-sm text-sm opacity-70">
            Одновременная работа в двух вкладках повреждает шифрованные диалоги. Закройте ту вкладку —
            эта подхватит работу автоматически.
          </p>
        )}
      </div>
    );
  }
  return <MessengerApp />;
}
