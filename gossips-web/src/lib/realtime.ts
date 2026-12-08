import type { Message } from "./types";
import { getValidAccessToken } from "./session";

/**
 * Realtime-доставка: сервер шлёт события, клиент только слушает.
 * Канал server -> client, токен в query (ws://host/ws?token=eyJ...).
 * Разрыв соединения молча лечим повторными подключениями с нарастающей паузой;
 * reconnect повторно проходит через getValidAccessToken — сессия подтягивается сама.
 */

export interface NewMessageEvent {
  type: "NEW_MESSAGE";
  conversationId: string;
  message: Message;
}

/** У пользователя появился новый/изменённый диалог — клиенту пора перечитать сводки. */
export interface ConversationUpdatedEvent {
  type: "CONVERSATION_UPDATED";
  conversationId: string;
}

/** Эфемерный сигнал «печатает» (имя — того, кто печатает). */
export interface TypingEvent {
  type: "TYPING";
  conversationId: string;
  username: string;
}

/** Собеседник прочитал диалог (имя — читателя): свои сообщения теперь «прочитано». */
export interface MessagesReadEvent {
  type: "MESSAGES_READ";
  conversationId: string;
  username: string;
}

/** Клиент собеседника доставил сообщения (имя — получателя): свои сообщения теперь «доставлено». */
export interface MessagesDeliveredEvent {
  type: "MESSAGES_DELIVERED";
  conversationId: string;
  username: string;
}

/** На сообщение поставили реакцию (имя — реагировавшего). */
export interface ReactionAddedEvent {
  type: "REACTION_ADDED";
  conversationId: string;
  messageId: string;
  username: string;
  emoji: string;
}

/** Реакцию сняли (имя — того, кто снял). */
export interface ReactionRemovedEvent {
  type: "REACTION_REMOVED";
  conversationId: string;
  messageId: string;
  username: string;
  emoji: string;
}

/** Состав или роли группы изменились — клиент перечитывает участников активного чата. */
export interface MembersChangedEvent {
  type: "MEMBERS_CHANGED";
  conversationId: string;
}

/** Автор изменил сообщение — новое тело в событии, клиент перерасшифровывает. */
export interface MessageEditedEvent {
  type: "MESSAGE_EDITED";
  conversationId: string;
  messageId: string;
  content: string;
  encrypted: boolean;
}

/** Автор удалил сообщение — тело заменяется надгробием. */
export interface MessageDeletedEvent {
  type: "MESSAGE_DELETED";
  conversationId: string;
  messageId: string;
}

/** Пользователь появился в сети (имя — того, кто подключился). */
export interface PresenceOnlineEvent {
  type: "PRESENCE_ONLINE";
  username: string;
}

/** Пользователь ушёл офлайн (имя — ушедшего); lastSeen — ISO-время последнего ухода. */
export interface PresenceOfflineEvent {
  type: "PRESENCE_OFFLINE";
  username: string;
  lastSeen: string;
}

/** Полный снимок online-аудитории — присылается самому подключившемуся. */
export interface PresenceStateEvent {
  type: "PRESENCE_STATE";
  usernames: string[];
}

export type RealtimeEvent =
  | NewMessageEvent
  | ConversationUpdatedEvent
  | TypingEvent
  | MessagesReadEvent
  | MessagesDeliveredEvent
  | ReactionAddedEvent
  | ReactionRemovedEvent
  | MembersChangedEvent
  | MessageEditedEvent
  | MessageDeletedEvent
  | PresenceOnlineEvent
  | PresenceOfflineEvent
  | PresenceStateEvent;

export interface RealtimeCallbacks {
  onEvent: (event: RealtimeEvent) => void;
  /** Соединение (пере)установлено — стоит синхронизировать состояние с сервером. */
  onOpen?: () => void;
  /** Токен отклонён сервером или сессию продлить нельзя — показываем предупреждение. */
  onAuthFailed?: () => void;
}

/** Код закрытия сервиса app: токен невалиден/просрочен. */
const UNAUTHORIZED_CLOSE_CODE = 4401;

/** Паузы между попытками, мс (нарастающие, дальше — по верхней границе). */
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 8000, 13000];

const WS_PATH = "/ws";

export function connectRealtime(callbacks: RealtimeCallbacks): () => void {
  let socket: WebSocket | null = null;
  let attempt = 0;
  let timer: number | null = null;
  let stopped = false;

  const scheduleReconnect = () => {
    if (stopped) {
      return;
    }
    const delay = RETRY_DELAYS[Math.min(attempt, RETRY_DELAYS.length - 1)];
    attempt += 1;
    timer = window.setTimeout(() => void open(), delay);
  };

  const open = async () => {
    if (stopped) {
      return;
    }
    const token = await getValidAccessToken();
    if (stopped) {
      return;
    }
    if (!token) {
      callbacks.onAuthFailed?.();
      return;
    }
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${scheme}://${window.location.host}${WS_PATH}?token=${encodeURIComponent(token)}`);

    socket.onopen = () => {
      attempt = 0;
      callbacks.onOpen?.();
    };
    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data as string) as RealtimeEvent;
        if (
          parsed.type === "NEW_MESSAGE" ||
          parsed.type === "CONVERSATION_UPDATED" ||
          parsed.type === "TYPING" ||
          parsed.type === "MESSAGES_READ" ||
          parsed.type === "MESSAGES_DELIVERED" ||
          parsed.type === "REACTION_ADDED" ||
          parsed.type === "REACTION_REMOVED" ||
          parsed.type === "MEMBERS_CHANGED" ||
          parsed.type === "MESSAGE_EDITED" ||
          parsed.type === "MESSAGE_DELETED" ||
          parsed.type === "PRESENCE_ONLINE" ||
          parsed.type === "PRESENCE_OFFLINE" ||
          parsed.type === "PRESENCE_STATE"
        ) {
          callbacks.onEvent(parsed);
        }
      } catch {
        // неизвестный формат — пропускаем, не рвем соединение
      }
    };
    socket.onclose = (event) => {
      if (stopped) {
        return;
      }
      if (event.code === UNAUTHORIZED_CLOSE_CODE) {
        callbacks.onAuthFailed?.();
        return;
      }
      scheduleReconnect();
    };
    socket.onerror = () => {
      // браузер вслед за onerror пришлёт onclose — там и решаем
      socket?.close();
    };
  };

  void open();

  return () => {
    stopped = true;
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    socket?.close();
  };
}
