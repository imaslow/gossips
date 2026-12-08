package org.your.gossips.gossipsapp.service.impl;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessageReaction;
import org.your.gossips.common.dto.MessagesPage;
import org.your.gossips.gossipsapp.adapter.out.model.ConversationSummary;
import org.your.gossips.gossipsapp.adapter.out.model.StoredConversation;
import org.your.gossips.gossipsapp.adapter.out.model.StoredInvite;
import org.your.gossips.gossipsapp.adapter.out.model.StoredMessage;
import org.your.gossips.gossipsapp.adapter.out.model.StoredProfile;
import org.your.gossips.gossipsapp.adapter.realtime.PushNotifier;
import org.your.gossips.gossipsapp.service.PresenceService;
import org.your.gossips.gossipsapp.adapter.out.page.MessagePage;
import org.your.gossips.gossipsapp.adapter.out.model.MessageReactionRow;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.InvitePersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.MessagePersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.MessageReactionPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.config.PaginationProperties;
import org.your.gossips.gossipsapp.conversation.ConversationAttributes;
import org.your.gossips.gossipsapp.exception.AccessDeniedException;
import org.your.gossips.gossipsapp.exception.InviteNotFoundException;
import org.your.gossips.gossipsapp.exception.LastAdminException;
import org.your.gossips.gossipsapp.exception.MessageNotFoundException;
import org.your.gossips.gossipsapp.mapper.ConversationMapper;
import org.your.gossips.gossipsapp.mapper.MessageMapper;
import org.your.gossips.gossipsapp.service.ConversationService;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.your.gossips.gossipsapp.util.PaginationUtils.normalizeLimit;

@Slf4j
@Service
public class ConversationServiceImpl extends ConversationAwareService implements ConversationService {

    private final MessagePersistence messagePersistence;
    private final MessageReactionPersistence messageReactionPersistence;
    private final ProfilePersistence profilePersistence;
    private final InvitePersistence invitePersistence;
    private final PushNotifier pushNotifier;
    private final PresenceService presenceService;
    private final ConversationMapper conversationMapper;
    private final MessageMapper messageMapper;
    private final PaginationProperties paginationProperties;

    public ConversationServiceImpl(ConversationPersistence conversationPersistence,
                                   MessagePersistence messagePersistence,
                                   MessageReactionPersistence messageReactionPersistence,
                                   ProfilePersistence profilePersistence,
                                   InvitePersistence invitePersistence,
                                   PushNotifier pushNotifier,
                                   PresenceService presenceService,
                                   ConversationMapper conversationMapper,
                                   MessageMapper messageMapper,
                                   PaginationProperties paginationProperties) {
        super(conversationPersistence);
        this.messagePersistence = messagePersistence;
        this.messageReactionPersistence = messageReactionPersistence;
        this.profilePersistence = profilePersistence;
        this.invitePersistence = invitePersistence;
        this.pushNotifier = pushNotifier;
        this.presenceService = presenceService;
        this.conversationMapper = conversationMapper;
        this.messageMapper = messageMapper;
        this.paginationProperties = paginationProperties;
    }

    @Override
    public Conversation create(String username, String peer) {
        if (peer.equals(username)) {
            throw new IllegalArgumentException("cannot create conversation with yourself");
        }
        StoredConversation conversation = conversationPersistence.findByPair(username, peer)
                .orElseGet(() -> conversationPersistence.createForPair(username, peer));
        log.debug("Диалог открыт: '{}' ↔ '{}', id={}", username, peer, conversation.id());
        // Собеседник узнаёт о новом диалоге только через realtime — иначе у него
        // переписка появится после reload или первого сообщения
        for (String member : conversationPersistence.findMemberUsernames(conversation.id())) {
            if (!member.equals(username)) {
                pushNotifier.pushConversationUpdated(member, conversation.id());
            }
        }
        // Стороны впервые попадают в аудиторию друг друга — синхронизируем presence
        presenceService.syncPresenceFor(username, peer);
        // lastMessage/unreadCount не заполняем: ответ create — про идентификатор диалога,
        // сводки с историей клиент получает списком
        return conversationMapper.toDto(new ConversationSummary(
                conversation.id(), peer, displayNameOf(peer), conversation.type(), conversation.title(),
                conversation.createdAt(), null, null, null, false, 0));
    }

    @Override
    public Conversation createGroup(String username, List<String> usernames, String title) {
        // Свойство множества + сохранение порядка: дедупликация без сюрпризов в списке участников
        List<String> others = new ArrayList<>(new LinkedHashSet<>(usernames));
        if (others.contains(username)) {
            throw new IllegalArgumentException("creator must not be in the member list");
        }
        if (others.size() < 2) {
            throw new IllegalArgumentException("group requires at least 2 members besides the creator");
        }
        List<String> members = new ArrayList<>();
        members.add(username);
        members.addAll(others);
        StoredConversation conversation = conversationPersistence.createGroup(username, members, title);
        log.debug("Группа '{}' создана: id={}, участников={}", title, conversation.id(), members.size());
        // Остальные участники узнают о беседе через realtime
        for (String member : conversationPersistence.findMemberUsernames(conversation.id())) {
            if (!member.equals(username)) {
                pushNotifier.pushConversationUpdated(member, conversation.id());
            }
        }
        sendSystemMessage(username, conversation.id(), "Группа «" + title + "» создана");
        // Участники впервые в одной аудитории — каждый получает снимок presence
        presenceService.syncPresenceFor(members.toArray(new String[0]));
        return conversationMapper.toDto(new ConversationSummary(
                conversation.id(), null, null, conversation.type(), conversation.title(),
                conversation.createdAt(), null, null, null, false, 0));
    }

    @Override
    public List<ConversationMember> getMembers(String username, UUID conversationId) {
        requireMember(conversationId, username);
        return conversationPersistence.findMemberSummaries(conversationId).stream()
                .map(conversationMapper::toDto)
                .toList();
    }

    @Override
    public void addMember(String username, UUID conversationId, String target) {
        requireGroupMember(conversationId, username);
        if (!conversationPersistence.addMember(conversationId, target)) {
            throw new IllegalArgumentException("user is already a member");
        }
        log.debug("В группу {} добавлен участник '{}' (добавил '{}')", conversationId, target, username);
        sendSystemMessage(username, conversationId, "Новый участник группы: " + displayNameOf(target));
        notifyMembersChanged(conversationId);
    }

    @Override
    public void removeMember(String username, UUID conversationId, String target) {
        requireGroupMember(conversationId, username);
        boolean selfRemoval = target.equals(username);
        if (!selfRemoval && !isAdmin(conversationId, username)) {
            throw new AccessDeniedException("Only admins can remove members");
        }
        requireMember(conversationId, target);
        if (isAdmin(conversationId, target) && conversationPersistence.countAdmins(conversationId) == 1) {
            throw new LastAdminException("The only admin must transfer rights before leaving or being removed");
        }
        conversationPersistence.removeMember(conversationId, target);
        log.debug("Из группы {} удалён участник '{}' (инициатор '{}', самовыход={})",
                conversationId, target, username, selfRemoval);
        sendSystemMessage(username, conversationId,
                (selfRemoval ? "Участник покинул группу: " : "Участник исключён из группы: ")
                        + displayNameOf(target));
        // Бывший участник тоже получает событие: перечитав сводки, он увидит, что группы больше нет
        pushNotifier.pushMembersChanged(target, conversationId);
        notifyMembersChanged(conversationId);
    }

    @Override
    public void changeRole(String username, UUID conversationId, String target, String role) {
        requireGroupMember(conversationId, username);
        if (!isAdmin(conversationId, username)) {
            throw new AccessDeniedException("Only admins can change roles");
        }
        if (!ConversationAttributes.Roles.ADMIN.equals(role) && !ConversationAttributes.Roles.MEMBER.equals(role)) {
            throw new IllegalArgumentException("role must be 'admin' or 'member'");
        }
        requireMember(conversationId, target);
        // Снятие роли с единственного админа запрещено, даже админом (иначе группа останется без правления)
        if (ConversationAttributes.Roles.MEMBER.equals(role) && isAdmin(conversationId, target)
                && conversationPersistence.countAdmins(conversationId) == 1) {
            throw new LastAdminException("The only admin must transfer rights before stepping down");
        }
        conversationPersistence.updateRole(conversationId, target, role);
        log.debug("Роль '{}' в группе {} изменена на '{}' (инициатор '{}')", target, conversationId, role, username);
        sendSystemMessage(username, conversationId,
                ConversationAttributes.Roles.ADMIN.equals(role)
                        ? displayNameOf(target) + " назначен администратором группы"
                        : displayNameOf(target) + " больше не администратор группы");
        notifyMembersChanged(conversationId);
    }

    @Override
    public List<Conversation> findAll(String username) {
        return conversationPersistence.findAllSummariesFor(username).stream()
                .map(conversationMapper::toDto)
                .toList();
    }

    @Override
    public MessagesPage getMessages(String username, UUID conversationId, UUID beforeId, Integer limit) {
        requireMember(conversationId, username);
        MessagePage page = messagePersistence.findPage(conversationId, beforeId,
                normalizeLimit(limit, paginationProperties.defaultLimit(), paginationProperties.maxLimit()));
        log.debug("История {}: limit={}, beforeId={}, получено сообщений={}",
                conversationId, limit, beforeId, page.messages().size());
        MessagesPage response = new MessagesPage();
        List<Message> messages = page.messages().stream().map(messageMapper::toDto).toList();
        attachReactions(messages);
        response.setMessages(messages);
        response.setNextBeforeId(page.nextBeforeId() != null ? page.nextBeforeId().toString() : null);
        return response;
    }

    @Override
    public Message sendMessage(String username, UUID conversationId, String content, boolean encrypted, UUID replyToId) {
        requireMember(conversationId, username);
        if (replyToId != null) {
            requireMessageInConversation(replyToId, conversationId);
        }
        StoredMessage stored = messagePersistence.insert(
                new StoredMessage(null, username, content, null, conversationId, null, null, replyToId, null, null, encrypted, false));
        log.debug("Сообщение в {} от '{}' (encrypted={})", conversationId, username, encrypted);
        Message message = messageMapper.toDto(stored);
        message.setReactions(Collections.emptyList()); // маппер не знает про реакции — свежая запись их лишена
        // Realtime-доставка всем участникам, ВКЛЮЧАЯ автора: мульти-девайс —
        // другие устройства автора должны получить сообщение живьём.
        // Отправляющее устройство дедуплицирует его по id (локальное эхо уже на экране).
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            pushNotifier.pushMessage(member, conversationId, message);
        }
        return message;
    }

    @Override
    public void markRead(String username, UUID conversationId) {
        requireMember(conversationId, username);
        int updated = messagePersistence.markRead(conversationId, username);
        log.debug("Прочтение {} отмечено: '{}' пометил {} сообщений", conversationId, username, updated);
        // Авторы сообщений обновляют статусы «прочитано» без перезахода
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            if (!member.equals(username)) {
                pushNotifier.pushRead(member, conversationId, username);
            }
        }
    }

    @Override
    public void markDelivered(String username, UUID conversationId) {
        requireMember(conversationId, username);
        int updated = messagePersistence.markDelivered(conversationId, username);
        log.debug("Доставка {} отмечена: '{}' подтвердил получение {} сообщений", conversationId, username, updated);
        // Авторы сообщений обновляют статусы «доставлено» без перезахода
        conversationPersistence.findMemberUsernames(conversationId).stream()
                .filter(member -> !member.equals(username))
                .forEach(member -> pushNotifier.pushDelivered(member, conversationId, username));
    }

    @Override
    public void addReaction(String username, UUID conversationId, UUID messageId, String emoji) {
        requireMember(conversationId, username);
        requireActiveMessage(messageId, conversationId);
        if (!messageReactionPersistence.add(messageId, username, emoji)) {
            return; // такая реакция уже есть — no-op, пуш не нужен
        }
        log.debug("Реакция '{}' на {} в {} от '{}'", emoji, messageId, conversationId, username);
        conversationPersistence.findMemberUsernames(conversationId).stream()
                .filter(member -> !member.equals(username))
                .forEach(member -> pushNotifier.pushReactionAdded(member, conversationId, messageId, username, emoji));
    }

    @Override
    public void removeReaction(String username, UUID conversationId, UUID messageId, String emoji) {
        requireMember(conversationId, username);
        requireActiveMessage(messageId, conversationId);
        if (!messageReactionPersistence.remove(messageId, username, emoji)) {
            return; // реакции не было — no-op, пуш не нужен
        }
        log.debug("Реакция '{}' с {} в {} снята '{}'", emoji, messageId, conversationId, username);
        conversationPersistence.findMemberUsernames(conversationId).stream()
                .filter(member -> !member.equals(username))
                .forEach(member -> pushNotifier.pushReactionRemoved(member, conversationId, messageId, username, emoji));
    }

    @Override
    public Message editMessage(String username, UUID conversationId, UUID messageId, String content, boolean encrypted) {
        requireMember(conversationId, username);
        StoredMessage stored = messagePersistence.findByIdAndConversationId(messageId, conversationId)
                .orElseThrow(() -> new MessageNotFoundException(messageId.toString()));
        requireAuthorEditable(stored, username);
        if (stored.deletedAt() != null) {
            throw new IllegalArgumentException("deleted messages cannot be edited");
        }
        messagePersistence.markEdited(messageId, content, encrypted);
        log.debug("Сообщение {} в {} изменено '{}'", messageId, conversationId, username);
        Message message = messageMapper.toDto(
                messagePersistence.findByIdAndConversationId(messageId, conversationId).orElseThrow());
        attachReactions(message);
        // Всем участникам, включая автора: мульти-девайс — другие устройства автора
        // должны получить новое тело живьём (content в пуше — перерасшифровка без рефетча).
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            pushNotifier.pushMessageEdited(member, conversationId, messageId, content, encrypted);
        }
        return message;
    }

    @Override
    public void deleteMessage(String username, UUID conversationId, UUID messageId) {
        requireMember(conversationId, username);
        StoredMessage stored = messagePersistence.findByIdAndConversationId(messageId, conversationId)
                .orElseThrow(() -> new MessageNotFoundException(messageId.toString()));
        requireAuthorEditable(stored, username);
        if (!messagePersistence.softDelete(messageId)) {
            return; // уже удалено — no-op
        }
        log.debug("Сообщение {} в {} удалено '{}'", messageId, conversationId, username);
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            pushNotifier.pushMessageDeleted(member, conversationId, messageId);
        }
    }

    @Override
    public void signalTyping(String username, UUID conversationId) {
        requireMember(conversationId, username);
        // Частое событие: лог на debug, при «потопе» выключить уровень для пакета
        log.debug("Печатает в {}: '{}'", conversationId, username);
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            if (!member.equals(username)) {
                pushNotifier.pushTyping(member, conversationId, username);
            }
        }
    }

    @Override
    public String createInvite(String username, UUID conversationId) {
        requireGroupMember(conversationId, username);
        // hex из UUID — 32 символа, уникальность обеспечена генератором
        String code = UUID.randomUUID().toString().replace("-", "");
        invitePersistence.insert(code, conversationId, username);
        log.debug("Инвайт-код создан: группа {}, создатель '{}'", conversationId, username);
        return code;
    }

    @Override
    public Conversation joinByInvite(String username, String code) {
        StoredInvite invite = invitePersistence.findByCode(code)
                .orElseThrow(() -> new InviteNotFoundException(code));
        UUID conversationId = invite.conversationId();
        requireGroup(conversationId);
        if (!conversationPersistence.addMember(conversationId, username)) {
            throw new IllegalArgumentException("user is already a member");
        }
        log.debug("По инвайту '{}' в группу {} вступил '{}'", code, conversationId, username);
        sendSystemMessage(username, conversationId, "Новый участник группы: " + displayNameOf(username));
        notifyMembersChanged(conversationId);
        // Вступивший и прежние участники — новая аудитория друг для друга
        presenceService.syncPresenceFor(
                conversationPersistence.findMemberUsernames(conversationId).toArray(new String[0]));
        // Сводка как после создания: детали подтянутся следующим списком диалогов
        StoredConversation conversation = conversationPersistence.findById(conversationId).orElseThrow();
        return conversationMapper.toDto(new ConversationSummary(
                conversation.id(), null, null, conversation.type(), conversation.title(),
                conversation.createdAt(), null, null, null, false, 0));
    }

    /** Диалог существует и это группа (для действий не-участников, напр. вступления). */
    private void requireGroup(UUID conversationId) {
        StoredConversation conversation = conversationPersistence.findById(conversationId)
                .orElseThrow(() -> new IllegalArgumentException("conversation not found"));
        if (!ConversationAttributes.Types.GROUP.equals(conversation.type())) {
            throw new IllegalArgumentException("not a group conversation");
        }
    }

    /**
     * Сервисное сообщение события группы (V8): читаемый текст, не шифруется,
     * пишется от имени инициатора и уходит остальным участникам обычным NEW_MESSAGE-пушем.
     * Новый участник видит такие сообщения — они и размечают границу доступной ему истории.
     */
    private void sendSystemMessage(String actor, UUID conversationId, String text) {
        log.debug("Системное сообщение в {} от '{}': {}", conversationId, actor, text);
        StoredMessage stored = messagePersistence.insert(
                new StoredMessage(null, actor, text, null, conversationId, null, null, null, null, null, false, true));
        Message message = messageMapper.toDto(stored);
        // Всем участникам, включая инициатора: его другие устройства получают
        // событие живьём (отправляющее дедуплицирует по id).
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            pushNotifier.pushMessage(member, conversationId, message);
        }
    }

    /**
     * Рассылает MEMBERS_CHANGED текущим участникам (кроме инициатора — у него
     * состояние уже актуальное после собственного действия).
     */
    private void notifyMembersChanged(UUID conversationId) {
        for (String member : conversationPersistence.findMemberUsernames(conversationId)) {
            pushNotifier.pushMembersChanged(member, conversationId);
        }
    }

    /** true, если участник с таким логином состоит в диалоге и имеет роль admin. */
    private boolean isAdmin(UUID conversationId, String username) {
        return conversationPersistence.findMemberSummaries(conversationId).stream()
                .anyMatch(m -> m.username().equals(username) && ConversationAttributes.Roles.ADMIN.equals(m.role()));
    }

    /** Участник группы: диалог существует, тип group, username в составе. */
    private void requireGroupMember(UUID conversationId, String username) {
        StoredConversation conversation = conversationPersistence.findById(conversationId)
                .orElseThrow(() -> new IllegalArgumentException("conversation not found"));
        if (!ConversationAttributes.Types.GROUP.equals(conversation.type())) {
            throw new IllegalArgumentException("members are managed only for group conversations");
        }
        requireMember(conversationId, username);
    }

    /** Сообщение должно существовать в этом диалоге — иначе 404. */
    private void requireMessageInConversation(UUID messageId, UUID conversationId) {
        if (!messagePersistence.existsByIdAndConversationId(messageId, conversationId)) {
            throw new MessageNotFoundException(messageId.toString());
        }
    }

    /** Сообщение существует и не удалено — иначе 404 (реакции на надгробие не ставятся). */
    private void requireActiveMessage(UUID messageId, UUID conversationId) {
        StoredMessage stored = messagePersistence.findByIdAndConversationId(messageId, conversationId)
                .orElseThrow(() -> new MessageNotFoundException(messageId.toString()));
        if (stored.deletedAt() != null) {
            throw new MessageNotFoundException(messageId.toString());
        }
    }

    /** Править/удалять может только автор своего не-системного сообщения. */
    private void requireAuthorEditable(StoredMessage stored, String username) {
        if (stored.system()) {
            throw new IllegalArgumentException("system messages cannot be changed");
        }
        if (!stored.username().equals(username)) {
            throw new AccessDeniedException("Only the author can change the message");
        }
    }

    /** Проставляет агрегированные реакции одному сообщению. */
    private void attachReactions(Message message) {
        attachReactions(List.of(message));
    }

    /**
     * Проставляет каждому сообщению агрегированные реакции (emoji → логины
     * реагировавших, в порядке постановки). Без реакций — пустой список.
     */
    private void attachReactions(List<Message> messages) {
        if (messages.isEmpty()) {
            return;
        }
        Map<UUID, List<MessageReactionRow>> byMessage =
                messageReactionPersistence.findByMessageIds(messages.stream().map(m -> UUID.fromString(m.getId())).toList());
        for (Message message : messages) {
            List<MessageReaction> aggregated = byMessage.getOrDefault(UUID.fromString(message.getId()), List.of()).stream()
                    .collect(Collectors.groupingBy(
                            MessageReactionRow::emoji,
                            LinkedHashMap::new,
                            Collectors.mapping(MessageReactionRow::username, Collectors.toList())))
                    .entrySet().stream()
                    .map(e -> new MessageReaction().emoji(e.getKey()).usernames(e.getValue()))
                    .toList();
            message.setReactions(aggregated);
        }
    }

    /**
     * Отображаемое имя пользователя; при отсутствии профиля — сам логин.
     */
    private String displayNameOf(String username) {
        return profilePersistence.findByUsername(username)
                .map(StoredProfile::displayName)
                .orElse(username);
    }
}
