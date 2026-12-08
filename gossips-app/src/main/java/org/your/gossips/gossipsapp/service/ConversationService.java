package org.your.gossips.gossipsapp.service;

import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessagesPage;

import java.util.List;
import java.util.UUID;

/**
 * Бизнес-логика диалогов 1-на-1 и групповых бесед.
 */
public interface ConversationService {

    /**
     * Создаёт (или возвращает существующий) диалог между двумя пользователями.
     *
     * @throws IllegalArgumentException если peer совпадает с username
     */
    Conversation create(String username, String peer);

    /**
     * Создаёт групповую беседу. Создатель добавляется к участникам автоматически.
     *
     * @param usernames логины участников (без создателя), не меньше двух
     * @param title     название группы
     * @return созданная беседа
     * @throws IllegalArgumentException если участников меньше двух, среди них есть создатель или дубликаты
     */
    Conversation createGroup(String username, List<String> usernames, String title);

    /**
     * Участники диалога с отображаемыми именами и ролями. Доступ только участникам.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     */
    List<ConversationMember> getMembers(String username, UUID conversationId);

    /**
     * Добавляет участника в группу. Добавлять может любой участник.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     * @throws IllegalArgumentException если диалог не группа или target уже участник
     */
    void addMember(String username, UUID conversationId, String target);

    /**
     * Исключает участника из группы. Исключать может админ; любой участник может
     * выйти сам (target == username). Единственный админ не может быть исключён
     * или выйти без передачи прав.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если нет прав
     * @throws org.your.gossips.gossipsapp.exception.LastAdminException если исключается/выходит единственный админ
     * @throws IllegalArgumentException если диалог не группа или target не участник
     */
    void removeMember(String username, UUID conversationId, String target);

    /**
     * Назначает или снимает админа. Менять роли может админ. Единственный админ
     * не может снять админку с себя без передачи прав другому.
     *
     * @param role "admin" или "member"
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если actor не админ
     * @throws org.your.gossips.gossipsapp.exception.LastAdminException если снимается роль с единственного админа
     * @throws IllegalArgumentException если диалог не группа, роль невалидна или target не участник
     */
    void changeRole(String username, UUID conversationId, String target, String role);

    /**
     * Все диалоги пользователя, от новых к старым.
     */
    List<Conversation> findAll(String username);

    /**
     * Страница истории диалога. Доступ только участникам.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     */
    MessagesPage getMessages(String username, UUID conversationId, UUID beforeId, Integer limit);

    /**
     * Сохраняет сообщение в диалог от указанного автора. Доступ только участникам.
     *
     * @param encrypted {@code true} — content это E2E-ciphertext, сервер его не расшифровывает
     * @param replyToId якорь ответа — сообщение, на которое отвечают; {@code null} — обычное
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     * @throws org.your.gossips.gossipsapp.exception.MessageNotFoundException если replyToId не из этого диалога
     */
    Message sendMessage(String username, UUID conversationId, String content, boolean encrypted, UUID replyToId);

    /**
     * Помечает все сообщения собеседника в диалоге прочитанными. Доступ только участникам.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     */
    void markRead(String username, UUID conversationId);

    /**
     * Помечает все сообщения собеседника в диалоге доставленными (клиент получателя
     * подтвердил получение — delivery receipt). Доступ только участникам.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     */
    void markDelivered(String username, UUID conversationId);

    /**
     * Ставит реакцию участника на сообщение. Повтор того же эмодзи — no-op.
     * Доступ только участникам; остальные узнают через REACTION_ADDED.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     * @throws org.your.gossips.gossipsapp.exception.MessageNotFoundException если сообщения нет в диалоге
     */
    void addReaction(String username, UUID conversationId, UUID messageId, String emoji);

    /**
     * Снимает реакцию участника с сообщения. Снятие отсутствующей — no-op.
     * Остальные узнают через REACTION_REMOVED.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     * @throws org.your.gossips.gossipsapp.exception.MessageNotFoundException если сообщения нет в диалоге
     */
    void removeReaction(String username, UUID conversationId, UUID messageId, String emoji);

    /**
     * Заменяет тело сообщения на новое. Править может только автор, только своё
     * не-системное не-удалённое сообщение. Остальные узнают через MESSAGE_EDITED
     * (с новым телом — клиент перерасшифровывает без перечитывания диалога).
     *
     * @return свежая запись сообщения после правки
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога или не автор сообщения
     * @throws org.your.gossips.gossipsapp.exception.MessageNotFoundException если сообщения нет в диалоге
     * @throws IllegalArgumentException если сообщение системное или удалённое
     */
    Message editMessage(String username, UUID conversationId, UUID messageId, String content, boolean encrypted);

    /**
     * Мягко удаляет сообщение: тело стирается, в истории остаётся надгробие.
     * Удалять может только автор своего не-системного сообщения. Остальные узнают
     * через MESSAGE_DELETED. Повторное удаление — no-op.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога или не автор сообщения
     * @throws org.your.gossips.gossipsapp.exception.MessageNotFoundException если сообщения нет в диалоге
     * @throws IllegalArgumentException если сообщение системное
     */
    void deleteMessage(String username, UUID conversationId, UUID messageId);

    /**
     * Эфемерный сигнал «печатает»: доставляется остальным участникам через realtime, не хранится.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     */
    void signalTyping(String username, UUID conversationId);

    /**
     * Создаёт инвайт-код для вступления в группу. Создавать может любой участник.
     *
     * @return код приглашения
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException если username не участник диалога
     * @throws IllegalArgumentException если диалог не группа
     */
    String createInvite(String username, UUID conversationId);

    /**
     * Вступает в группу по инвайт-коду. Вступивший становится обычным участником.
     *
     * @return сводка группы (как после создания)
     * @throws org.your.gossips.gossipsapp.exception.InviteNotFoundException если кода нет
     * @throws IllegalArgumentException если пользователь уже участник группы
     */
    Conversation joinByInvite(String username, String code);
}
