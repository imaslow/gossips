package org.your.gossips.gossipsapp.service;

/**
 * Рассылка присутствия (online/offline) по WebSocket.
 * Аудитория пользователя — те, кому его статус интересен:
 * владельцы, у кого он в контактах, его собственные контакты
 * и участники всех его диалогов. Сам себе статус не шлём.
 */
public interface PresenceService {

    /** Пользователь подключился: аудитория узнаёт об online, ему — кто из аудитории уже online. */
    void userConnected(String username);

    /** Последняя сессия пользователя закрыта: фиксируем last_seen и рассылаем offline. */
    void userDisconnected(String username);

    /**
     * Шлёт указанным пользователям актуальный снимок их online-аудитории.
     * Вызывается при появлении новых связей (создание диалога/группы, вступление) —
     * иначе стороны не узнают присутствие друг друга до reconnect'а.
     */
    void syncPresenceFor(String... usernames);
}
