package org.your.gossips.gossipsgateway.service;

import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationCreateRequest;
import org.your.gossips.common.dto.ConversationGroupCreateRequest;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.ConversationRoleUpdateRequest;
import org.your.gossips.common.dto.InviteRef;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessageRequest;
import org.your.gossips.common.dto.MessagesPage;

import java.util.List;
import java.util.UUID;

/**
 * Диалоги 1-на-1 и групповые беседы: проксирование в app-сервис от имени аутентифицированного пользователя.
 */
public interface ConversationService {

    Conversation create(String username, ConversationCreateRequest request);

    Conversation createGroup(String username, ConversationGroupCreateRequest request);

    List<Conversation> findAll(String username);

    List<ConversationMember> getMembers(String username, UUID conversationId);

    MessagesPage getMessages(String username, UUID conversationId, UUID beforeId, Integer limit);

    /**
     * Отправляет сообщение. Автор — всегда владелец токена: клиентский username в запросе игнорируется.
     */
    Message sendMessage(String username, UUID conversationId, MessageRequest request);

    /** Добавляет участника в групповую беседу. Может любой текущий участник. */
    void addMember(String username, UUID conversationId, String targetUsername);

    /** Исключает участника: админ — любого, остальные — только себя. */
    void removeMember(String username, UUID conversationId, String targetUsername);

    /** Меняет роль участника (admin/member). Только админ. */
    void changeRole(String username, UUID conversationId, String targetUsername,
                    ConversationRoleUpdateRequest request);

    void markRead(String username, UUID conversationId);

    /** Delivery receipt: клиент получателя подтвердил получение сообщений собеседника. */
    void markDelivered(String username, UUID conversationId);

    /** Ставит реакцию на сообщение; повтор того же эмодзи — no-op. */
    void addReaction(String username, UUID conversationId, UUID messageId, String emoji);

    /** Снимает свою реакцию; снятие отсутствующей — no-op. */
    void removeReaction(String username, UUID conversationId, UUID messageId, String emoji);

    /** Заменяет тело своего сообщения; править можно только своё не-системное, не-удалённое. */
    Message editMessage(String username, UUID conversationId, UUID messageId, MessageRequest request);

    /** Мягко удаляет своё сообщение для всех (надгробие в истории). */
    void deleteMessage(String username, UUID conversationId, UUID messageId);

    /** Эфемерный сигнал «печатает» — рассылается остальным участникам через realtime. */
    void signalTyping(String username, UUID conversationId);

    /** Создаёт инвайт-код для вступления в группу. Может любой участник. */
    InviteRef createInvite(String username, UUID conversationId);

    /** Вступает в группу по инвайт-коду; вступивший становится обычным участником. */
    Conversation joinByInvite(String username, String code);
}
