package org.your.gossips.gossipsapp.adapter.realtime;

/**
 * Контракт WS-конвертов realtime-доставки (server -&gt; client):
 * типы событий и имена полей конверта. Зеркалится клиентом gossips-web.
 */
public final class WsEvents {

    /** Типы событий в поле type конверта. */
    public static final class Types {
        public static final String NEW_MESSAGE = "NEW_MESSAGE";
        public static final String CONVERSATION_UPDATED = "CONVERSATION_UPDATED";
        public static final String TYPING = "TYPING";
        public static final String MESSAGES_READ = "MESSAGES_READ";
        public static final String MESSAGES_DELIVERED = "MESSAGES_DELIVERED";
        public static final String REACTION_ADDED = "REACTION_ADDED";
        public static final String REACTION_REMOVED = "REACTION_REMOVED";
        public static final String MESSAGE_EDITED = "MESSAGE_EDITED";
        public static final String MESSAGE_DELETED = "MESSAGE_DELETED";
        public static final String MEMBERS_CHANGED = "MEMBERS_CHANGED";
        public static final String PRESENCE_ONLINE = "PRESENCE_ONLINE";
        public static final String PRESENCE_OFFLINE = "PRESENCE_OFFLINE";
        public static final String PRESENCE_STATE = "PRESENCE_STATE";

        /** Запрещающий конструктор — класс-хелдер констант типов. */
        private Types() {
        }
    }

    /** Имена полей конверта и payload'а сообщения. */
    public static final class Fields {
        public static final String TYPE = "type";
        public static final String CONVERSATION_ID = "conversationId";
        public static final String USERNAME = "username";
        public static final String MESSAGE = "message";
        public static final String TOKEN = "token";
        public static final String ID = "id";
        public static final String CONTENT = "content";
        public static final String TIMESTAMP = "timestamp";
        public static final String READ = "read";
        public static final String DELIVERED = "delivered";
        public static final String ENCRYPTED = "encrypted";
        public static final String MESSAGE_ID = "messageId";
        public static final String EMOJI = "emoji";
        public static final String USERNAMES = "usernames";
        public static final String LAST_SEEN = "lastSeen";

        /** Запрещающий конструктор — класс-хелдер констант полей. */
        private Fields() {
        }
    }

    /** Запрещающий конструктор — класс-хелдер констант конверта. */
    private WsEvents() {
    }
}
