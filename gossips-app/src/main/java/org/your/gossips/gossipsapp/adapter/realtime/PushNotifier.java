package org.your.gossips.gossipsapp.adapter.realtime;

import org.your.gossips.common.dto.Message;

import java.util.UUID;

/**
 * Порт realtime-доставки: уведомляет пользователей об изменениях в переписке.
 */
public interface PushNotifier {

    /**
     * Доставляет новое сообщение всем активным сессиям пользователя.
     */
    void pushMessage(String username, UUID conversationId, Message message);

    /**
     * Сообщает, что у пользователя появился новый (или изменённый) диалог —
     * клиенту стоит перечитать сводки. Отправляется без тела сообщения.
     */
    void pushConversationUpdated(String username, UUID conversationId);

    /**
     * Эфемерный сигнал «печатает»: ничего не хранится, доставляется как TYPING.
     *
     * @param toUsername   кому доставить (получатель)
     * @param typingUsername кто печатает — уходит в тело события
     */
    void pushTyping(String toUsername, UUID conversationId, String typingUsername);

    /**
     * Сообщает участникам, что пользователь прочитал диалог: доставляется как
     * MESSAGES_READ с именем читателя — клиенты обновляют статусы своих сообщений.
     *
     * @param toUsername  кому доставить (получатель)
     * @param readUsername кто прочитал — уходит в тело события
     */
    void pushRead(String toUsername, UUID conversationId, String readUsername);

    /**
     * Сообщает авторам, что клиент получателя доставил их сообщения (delivery
     * receipt): доставляется как MESSAGES_DELIVERED с именем получателя —
     * клиенты обновляют статусы своих сообщений.
     *
     * @param toUsername        кому доставить (автор сообщений)
     * @param deliveredUsername чей клиент подтвердил получение — уходит в тело события
     */
    void pushDelivered(String toUsername, UUID conversationId, String deliveredUsername);

    /**
     * Состав или роли участников изменились (добавление/исключение/смена роли):
     * доставляется как MEMBERS_CHANGED — клиенты перечитывают список участников.
     * Для исключённого участника событие — сигнал, что диалог исчез из его списка.
     *
     * @param toUsername кому доставить (текущий или уже бывший участник)
     */
    void pushMembersChanged(String toUsername, UUID conversationId);
}
