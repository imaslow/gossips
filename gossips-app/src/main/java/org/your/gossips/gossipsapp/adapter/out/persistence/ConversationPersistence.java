package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.ConversationMember;
import org.your.gossips.gossipsapp.adapter.out.model.ConversationSummary;
import org.your.gossips.gossipsapp.adapter.out.model.StoredConversation;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Порт для доступа к хранилищу диалогов.
 */
public interface ConversationPersistence {

    /**
     * Ищет существующий pair-диалог между двумя пользователями (в любом порядке).
     *
     * @param userA один участник
     * @param userB другой участник
     * @return диалог или {@link Optional#empty()}
     */
    Optional<StoredConversation> findByPair(String userA, String userB);

    /**
     * Диалог по id.
     *
     * @return диалог или {@link Optional#empty()}
     */
    Optional<StoredConversation> findById(UUID conversationId);

    /**
     * Создаёт pair-диалог с двумя участниками (атомарно).
     *
     * @param userA один участник
     * @param userB другой участник
     * @return созданный диалог
     */
    StoredConversation createForPair(String userA, String userB);

    /**
     * Создаёт групповую беседу. Первым участником становится создатель.
     *
     * @param creator автор беседы (обязан входить в members)
     * @param members все участники (включая создателя), от 3 человек
     * @param title   название группы
     * @return созданный диалог
     */
    StoredConversation createGroup(String creator, List<String> members, String title);

    /**
     * Все диалоги пользователя, новые первыми. Для pair — имя второго участника,
     * для group — null в peer/displayName и название в title.
     */
    List<ConversationSummary> findAllSummariesFor(String username);

    /**
     * id всех диалогов, где состоит пользователь.
     */
    List<UUID> findConversationIdsOf(String username);

    /**
     * Проверяет членство в диалоге.
     */
    boolean isMember(UUID conversationId, String username);

    /**
     * Все участники диалога (только логины).
     */
    List<String> findMemberUsernames(UUID conversationId);

    /**
     * Все участники диалога с отображаемыми именами и ролями.
     */
    List<ConversationMember> findMemberSummaries(UUID conversationId);

    /**
     * Добавляет участника в диалог (роль member).
     *
     * @return {@code true}, если добавлен; {@code false}, если уже был участником
     */
    boolean addMember(UUID conversationId, String username);

    /**
     * Удаляет участника из диалога.
     *
     * @return {@code true}, если удалён; {@code false}, если не был участником
     */
    boolean removeMember(UUID conversationId, String username);

    /**
     * Меняет роль участника.
     */
    void updateRole(UUID conversationId, String username, String role);

    /**
     * Число админов диалога.
     */
    int countAdmins(UUID conversationId);
}
