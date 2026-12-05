package org.your.gossips.gossipsapp.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessagesPage;
import org.your.gossips.gossipsapp.adapter.out.model.ConversationSummary;
import org.your.gossips.gossipsapp.adapter.out.model.StoredConversation;
import org.your.gossips.gossipsapp.adapter.out.model.StoredMessage;
import org.your.gossips.gossipsapp.adapter.out.model.StoredProfile;
import org.your.gossips.gossipsapp.adapter.realtime.PushNotifier;
import org.your.gossips.gossipsapp.adapter.out.page.MessagePage;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.MessagePersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.config.PaginationProperties;
import org.your.gossips.gossipsapp.conversation.ConversationAttributes;
import org.your.gossips.gossipsapp.exception.AccessDeniedException;
import org.your.gossips.gossipsapp.exception.LastAdminException;
import org.your.gossips.gossipsapp.mapper.ConversationMapper;
import org.your.gossips.gossipsapp.mapper.MessageMapper;
import org.your.gossips.gossipsapp.service.ConversationService;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;

import static org.your.gossips.gossipsapp.util.PaginationUtils.normalizeLimit;

@Slf4j
@Service
@RequiredArgsConstructor
public class ConversationServiceImpl implements ConversationService {

    private final ConversationPersistence conversationPersistence;
    private final MessagePersistence messagePersistence;
    private final ProfilePersistence profilePersistence;
    private final PushNotifier pushNotifier;
    private final ConversationMapper conversationMapper;
    private final MessageMapper messageMapper;
    private final PaginationProperties paginationProperties;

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
        response.setMessages(page.messages().stream().map(messageMapper::toDto).toList());
        response.setNextBeforeId(page.nextBeforeId() != null ? page.nextBeforeId().toString() : null);
        return response;
    }

    @Override
    public Message sendMessage(String username, UUID conversationId, String content, boolean encrypted) {
        requireMember(conversationId, username);
        StoredMessage stored = messagePersistence.insert(
                new StoredMessage(null, username, content, null, conversationId, null, null, encrypted, false));
        log.debug("Сообщение в {} от '{}' (encrypted={})", conversationId, username, encrypted);
        Message message = messageMapper.toDto(stored);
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

    /**
     * Сервисное сообщение события группы (V8): читаемый текст, не шифруется,
     * пишется от имени инициатора и уходит остальным участникам обычным NEW_MESSAGE-пушем.
     * Новый участник видит такие сообщения — они и размечают границу доступной ему истории.
     */
    private void sendSystemMessage(String actor, UUID conversationId, String text) {
        log.debug("Системное сообщение в {} от '{}': {}", conversationId, actor, text);
        StoredMessage stored = messagePersistence.insert(
                new StoredMessage(null, actor, text, null, conversationId, null, null, false, true));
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

    /** Гейт доступа к диалогу: не участник — сразу 403, без обращений к истории/участникам. */
    private void requireMember(UUID conversationId, String username) {
        if (!conversationPersistence.isMember(conversationId, username)) {
            throw new AccessDeniedException("Not a member of this conversation");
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
