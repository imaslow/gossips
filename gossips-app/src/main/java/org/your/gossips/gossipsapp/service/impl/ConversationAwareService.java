package org.your.gossips.gossipsapp.service.impl;

import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.exception.AccessDeniedException;

import java.util.UUID;

/**
 * Базовый класс сервисов, работающих с диалогами: общий гейт доступа
 * «пользователь — участник диалога». Ошибка единая для всех наследников.
 */
public abstract class ConversationAwareService {

    /** Сообщение отказа: не участник диалога (403). */
    protected static final String NOT_A_MEMBER = "Not a member of this conversation";

    protected final ConversationPersistence conversationPersistence;

    protected ConversationAwareService(ConversationPersistence conversationPersistence) {
        this.conversationPersistence = conversationPersistence;
    }

    /** Гейт доступа к диалогу: не участник — сразу 403, без обращений к истории/участникам. */
    protected void requireMember(UUID conversationId, String username) {
        if (!conversationPersistence.isMember(conversationId, username)) {
            throw new AccessDeniedException(NOT_A_MEMBER);
        }
    }
}
