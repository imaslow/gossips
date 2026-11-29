package org.your.gossips.gossipsapp.conversation;

/**
 * Доменные строковые атрибуты диалогов: типы и роли участников.
 * Совпадают со спекой (enum в openapi/conversations.yml) и со значениями в БД.
 */
public final class ConversationAttributes {

    /** Тип диалога: парный (1-на-1) или групповой. */
    public static final class Types {
        public static final String PAIR = "pair";
        public static final String GROUP = "group";

        /** Запрещающий конструктор — класс-хелдер констант типов. */
        private Types() {
        }
    }

    /** Роль участника группы: администратор или обычный участник. */
    public static final class Roles {
        public static final String ADMIN = "admin";
        public static final String MEMBER = "member";

        /** Запрещающий конструктор — класс-хелдер констант ролей. */
        private Roles() {
        }
    }

    /** Запрещающий конструктор — класс-хелдер атрибутов диалогов. */
    private ConversationAttributes() {
    }
}
