package org.your.gossips.common;

/**
 * Пути API-эндпоинтов. Должны совпадать со спеками в src/main/resources/openapi/*.yml.
 */
public final class ApiPaths {

    /** Запрещающий конструктор — класс-хелдер констант путей. */
    private ApiPaths() {
    }

    public static final class Auth {
        public static final String BASE = "/api/auth";
        public static final String REGISTER = BASE + "/register";
        public static final String LOGIN = BASE + "/login";
        public static final String REFRESH = BASE + "/refresh";
        public static final String LOGOUT = BASE + "/logout";
        public static final String PASSWORD = BASE + "/password";

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Auth() {
        }
    }

    public static final class Conversations {
        public static final String BASE = "/api/conversations";
        public static final String GROUP = BASE + "/group";
        public static final String MESSAGES = BASE + "/{conversationId}/messages";
        public static final String MEMBERS = BASE + "/{conversationId}/members";
        public static final String MEMBER = MEMBERS + USERNAME_VAR;
        public static final String MEMBER_ROLE = MEMBER + "/role";
        public static final String READ = BASE + "/{conversationId}/read";
        public static final String DELIVERED = BASE + "/{conversationId}/delivered";
        public static final String REACTION = MESSAGES + "/{messageId}/reactions/{emoji}";
        public static final String MESSAGE = MESSAGES + "/{messageId}";
        public static final String TYPING = BASE + "/{conversationId}/typing";
        public static final String ATTACHMENTS = BASE + "/{conversationId}/attachments";
        public static final String ATTACHMENT = ATTACHMENTS + "/{attachmentId}";
        public static final String INVITES = BASE + "/{conversationId}/invites";
        public static final String JOIN = BASE + "/join";

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Conversations() {
        }
    }

    /** HTTP-заголовки метаданных вложения в ответе скачивания. */
    public static final class AttachmentHeaders {
        public static final String FILE_NAME = "X-File-Name";
        public static final String MIME_TYPE = "X-Mime-Type";
        public static final String FILE_SIZE = "X-File-Size";

        /** Запрещающий конструктор — класс-хелдер констант заголовков. */
        private AttachmentHeaders() {
        }
    }

    /** Общие литералы вложений (multipart-часть, дефолты имён и MIME). */
    public static final class Attachments {
        /** Имя multipart-части с телом файла. */
        public static final String MULTIPART_PART = "file";
        /** Имя файла, если клиент не передал своё. */
        public static final String DEFAULT_FILE_NAME = "file";
        /** MIME-тип, если клиент не передал свой. */
        public static final String DEFAULT_MIME_TYPE = "application/octet-stream";
        /** Сообщение ошибки чтения тела загрузки. */
        public static final String UPLOAD_READ_ERROR = "failed to read uploaded file";

        /** Запрещающий конструктор — класс-хелдер констант вложений. */
        private Attachments() {
        }
    }

    /**
     * WebSocket-эндпоинт realtime-доставки (только app-сервис).
     * Токен передаётся query-параметром: /ws?token=eyJ...
     */
    public static final class Realtime {
        public static final String WS = "/ws";

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Realtime() {
        }
    }

    public static final class Keys {
        public static final String BASE = "/api/keys";
        public static final String ME = BASE + "/me";
        public static final String USER = BASE + USERNAME_VAR;
        public static final String MY_DEVICE = ME + "/devices/{deviceId}";
        public static final String MY_DEVICE_PREKEYS = MY_DEVICE + "/prekeys";
        public static final String DEVICE_VERIFY = USER + "/devices/{deviceId}/verify";
        public static final String DEVICE_X3DH = USER + "/devices/{deviceId}/x3dh";

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Keys() {
        }
    }

    public static final class Contacts {
        public static final String BASE = "/api/contacts";
        public static final String BY_USERNAME = BASE + USERNAME_VAR;

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Contacts() {
        }
    }

    public static final class Profiles {
        public static final String BASE = "/api/profiles";
        public static final String ME = BASE + "/me";
        public static final String AVATAR_ME = ME + "/avatar";
        public static final String AVATAR = BASE + USERNAME_VAR + "/avatar";

        /** Запрещающий конструктор — класс-хелдер констант путей. */
        private Profiles() {
        }
    }

    /** Path-переменная логина в эндпоинтах с {username}. */
    private static final String USERNAME_VAR = "/{username}";
}
