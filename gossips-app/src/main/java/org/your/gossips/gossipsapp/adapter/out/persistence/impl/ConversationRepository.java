package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.adapter.out.model.ConversationMember;
import org.your.gossips.gossipsapp.conversation.ConversationAttributes;
import org.your.gossips.gossipsapp.adapter.out.model.ConversationSummary;
import org.your.gossips.gossipsapp.adapter.out.model.StoredConversation;
import org.your.gossips.gossipsapp.jooq.tables.records.ConversationMembersRecord;
import org.your.gossips.gossipsapp.jooq.tables.records.ConversationsRecord;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.jooq.impl.DSL.coalesce;
import static org.your.gossips.gossipsapp.jooq.tables.ConversationMembers.CONVERSATION_MEMBERS;
import static org.your.gossips.gossipsapp.jooq.tables.Conversations.CONVERSATIONS;
import static org.your.gossips.gossipsapp.jooq.tables.Messages.MESSAGES;
import static org.your.gossips.gossipsapp.jooq.tables.Profiles.PROFILES;

@Repository
@RequiredArgsConstructor
public class ConversationRepository implements ConversationPersistence {

    private final DSLContext dsl;

    @Override
    public Optional<StoredConversation> findByPair(String userA, String userB) {
        var m1 = CONVERSATION_MEMBERS.asTable("m1");
        var m2 = CONVERSATION_MEMBERS.asTable("m2");
        return dsl.select(CONVERSATIONS.ID, CONVERSATIONS.CREATED_AT,
                        CONVERSATIONS.TYPE, CONVERSATIONS.TITLE, CONVERSATIONS.CREATED_BY)
                .from(CONVERSATIONS)
                .join(m1).on(m1.field(CONVERSATION_MEMBERS.CONVERSATION_ID).eq(CONVERSATIONS.ID))
                .join(m2).on(m2.field(CONVERSATION_MEMBERS.CONVERSATION_ID).eq(CONVERSATIONS.ID))
                .where(m1.field(CONVERSATION_MEMBERS.USERNAME).eq(userA))
                .and(m2.field(CONVERSATION_MEMBERS.USERNAME).eq(userB))
                .and(CONVERSATIONS.TYPE.eq(ConversationAttributes.Types.PAIR))
                .fetchOptionalInto(StoredConversation.class);
    }

    @Override
    public Optional<StoredConversation> findById(UUID conversationId) {
        return dsl.select(CONVERSATIONS.ID, CONVERSATIONS.CREATED_AT,
                        CONVERSATIONS.TYPE, CONVERSATIONS.TITLE, CONVERSATIONS.CREATED_BY)
                .from(CONVERSATIONS)
                .where(CONVERSATIONS.ID.eq(conversationId))
                .fetchOptionalInto(StoredConversation.class);
    }

    @Override
    @Transactional
    public StoredConversation createForPair(String userA, String userB) {
        ConversationsRecord conversation = dsl.insertInto(CONVERSATIONS)
                .set(CONVERSATIONS.ID, UUID.randomUUID())
                .set(CONVERSATIONS.TYPE, ConversationAttributes.Types.PAIR)
                .set(CONVERSATIONS.CREATED_BY, userA)
                .returning()
                .fetchOne();

        for (String username : new String[]{userA, userB}) {
            ConversationMembersRecord member = dsl.newRecord(CONVERSATION_MEMBERS);
            member.setConversationId(conversation.getId());
            member.setUsername(username);
            member.insert();
        }
        return new StoredConversation(conversation.getId(), conversation.getCreatedAt(),
                conversation.getType(), conversation.getTitle(), conversation.getCreatedBy());
    }

    @Override
    @Transactional
    public StoredConversation createGroup(String creator, List<String> members, String title) {
        ConversationsRecord conversation = dsl.insertInto(CONVERSATIONS)
                .set(CONVERSATIONS.ID, UUID.randomUUID())
                .set(CONVERSATIONS.TYPE, ConversationAttributes.Types.GROUP)
                .set(CONVERSATIONS.TITLE, title)
                .set(CONVERSATIONS.CREATED_BY, creator)
                .returning()
                .fetchOne();

        for (String username : members) {
            ConversationMembersRecord member = dsl.newRecord(CONVERSATION_MEMBERS);
            member.setConversationId(conversation.getId());
            member.setUsername(username);
            // Создатель — первый админ группы, остальные входят обычными участниками
            member.setRole(username.equals(creator) ? ConversationAttributes.Roles.ADMIN : ConversationAttributes.Roles.MEMBER);
            member.insert();
        }
        return new StoredConversation(conversation.getId(), conversation.getCreatedAt(),
                conversation.getType(), conversation.getTitle(), conversation.getCreatedBy());
    }

    @Override
    public List<ConversationSummary> findAllSummariesFor(String username) {
        // Собеседник берём только для pair-диалогов: у групп N-1 строк в members,
        // scalar-подзапрос без фильтра по типу вернул бы мусор.
        // displayName — отдельный самодостаточный подзапрос: Postgres не разрешает
        // ссылаться на псевдоним колонки внутри выражений SELECT (только ORDER BY).
        Field<String> peerUsername = dsl.select(CONVERSATION_MEMBERS.USERNAME)
                .from(CONVERSATION_MEMBERS)
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .and(CONVERSATION_MEMBERS.USERNAME.ne(username))
                .and(CONVERSATIONS.TYPE.eq(ConversationAttributes.Types.PAIR))
                .limit(1)
                .asField("peer");
        Field<String> peerDisplayName = dsl.select(coalesce(PROFILES.DISPLAY_NAME, CONVERSATION_MEMBERS.USERNAME))
                .from(CONVERSATION_MEMBERS)
                .leftJoin(PROFILES).on(PROFILES.USERNAME.eq(CONVERSATION_MEMBERS.USERNAME))
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .and(CONVERSATION_MEMBERS.USERNAME.ne(username))
                .and(CONVERSATIONS.TYPE.eq(ConversationAttributes.Types.PAIR))
                .limit(1)
                .asField(Aliases.DISPLAY_NAME);

        Field<OffsetDateTime> lastMessageAt = dsl.select(MESSAGES.CREATED_AT)
                .from(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .orderBy(MESSAGES.CREATED_AT.desc(), MESSAGES.ID.desc())
                .limit(1)
                .asField("lastMessageAt");
        Field<String> lastMessage = dsl.select(MESSAGES.CONTENT)
                .from(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .orderBy(MESSAGES.CREATED_AT.desc(), MESSAGES.ID.desc())
                .limit(1)
                .asField("lastMessage");
        Field<Boolean> lastMessageEncrypted = dsl.select(MESSAGES.ENCRYPTED)
                .from(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .orderBy(MESSAGES.CREATED_AT.desc(), MESSAGES.ID.desc())
                .limit(1)
                .asField("lastMessageEncrypted");
        Field<String> lastMessageSender = dsl.select(MESSAGES.USERNAME)
                .from(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .orderBy(MESSAGES.CREATED_AT.desc(), MESSAGES.ID.desc())
                .limit(1)
                .asField("lastMessageSender");
        Field<Integer> unreadCount = dsl.selectCount()
                .from(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .and(MESSAGES.USERNAME.ne(username))
                .and(MESSAGES.READ_AT.isNull())
                .asField("unreadCount");

        return dsl.select(
                        CONVERSATIONS.ID,
                        peerUsername,
                        peerDisplayName,
                        CONVERSATIONS.TYPE,
                        CONVERSATIONS.TITLE,
                        CONVERSATIONS.CREATED_AT,
                        lastMessage,
                        lastMessageAt,
                        lastMessageSender,
                        lastMessageEncrypted,
                        unreadCount)
                .from(CONVERSATIONS)
                .join(CONVERSATION_MEMBERS)
                .on(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                .and(CONVERSATION_MEMBERS.USERNAME.eq(username))
                .orderBy(lastMessageAt.desc().nullsLast(), CONVERSATIONS.CREATED_AT.desc())
                .fetchInto(ConversationSummary.class);
    }

    @Override
    public List<UUID> findConversationIdsOf(String username) {
        return dsl.select(CONVERSATION_MEMBERS.CONVERSATION_ID)
                .from(CONVERSATION_MEMBERS)
                .where(CONVERSATION_MEMBERS.USERNAME.eq(username))
                .fetch(CONVERSATION_MEMBERS.CONVERSATION_ID);
    }

    @Override
    public boolean isMember(UUID conversationId, String username) {
        return dsl.fetchExists(
                dsl.selectOne()
                        .from(CONVERSATION_MEMBERS)
                        .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                        .and(CONVERSATION_MEMBERS.USERNAME.eq(username)));
    }

    @Override
    public List<String> findMemberUsernames(UUID conversationId) {
        return dsl.select(CONVERSATION_MEMBERS.USERNAME)
                .from(CONVERSATION_MEMBERS)
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                .fetchInto(String.class);
    }

    @Override
    public List<ConversationMember> findMemberSummaries(UUID conversationId) {
        return dsl.select(CONVERSATION_MEMBERS.USERNAME,
                        coalesce(PROFILES.DISPLAY_NAME, CONVERSATION_MEMBERS.USERNAME).as(Aliases.DISPLAY_NAME),
                        CONVERSATION_MEMBERS.ROLE,
                        CONVERSATION_MEMBERS.JOINED_AT)
                .from(CONVERSATION_MEMBERS)
                .leftJoin(PROFILES).on(PROFILES.USERNAME.eq(CONVERSATION_MEMBERS.USERNAME))
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                .orderBy(CONVERSATION_MEMBERS.JOINED_AT.asc())
                .fetchInto(ConversationMember.class);
    }

    @Override
    public boolean addMember(UUID conversationId, String username) {
        // ON CONFLICT DO NOTHING: повторное добавление — не ошибка, просто no-op
        return dsl.insertInto(CONVERSATION_MEMBERS)
                .set(CONVERSATION_MEMBERS.CONVERSATION_ID, conversationId)
                .set(CONVERSATION_MEMBERS.USERNAME, username)
                .onConflictDoNothing()
                .execute() > 0;
    }

    @Override
    public boolean removeMember(UUID conversationId, String username) {
        return dsl.deleteFrom(CONVERSATION_MEMBERS)
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                .and(CONVERSATION_MEMBERS.USERNAME.eq(username))
                .execute() > 0;
    }

    @Override
    public void updateRole(UUID conversationId, String username, String role) {
        dsl.update(CONVERSATION_MEMBERS)
                .set(CONVERSATION_MEMBERS.ROLE, role)
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                .and(CONVERSATION_MEMBERS.USERNAME.eq(username))
                .execute();
    }

    @Override
    public int countAdmins(UUID conversationId) {
        // Агрегат без GROUP BY возвращает ровно одну строку (fetchSingle, а не fetchOne),
        // а COUNT(*) семантически не NULL — дефолт 0 гасит @Nullable-аннотацию jOOQ.
        Integer count = dsl.selectCount()
                .from(CONVERSATION_MEMBERS)
                .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
                .and(CONVERSATION_MEMBERS.ROLE.eq(ConversationAttributes.Roles.ADMIN))
                .fetchSingle(0, Integer.class);
        return count == null ? 0 : count;
    }
}
