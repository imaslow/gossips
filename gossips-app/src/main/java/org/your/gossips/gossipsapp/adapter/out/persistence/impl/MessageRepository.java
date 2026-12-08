package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.RecordMapper;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.persistence.MessagePersistence;
import org.your.gossips.gossipsapp.adapter.out.model.StoredMessage;
import org.your.gossips.gossipsapp.adapter.out.page.MessagePage;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.your.gossips.gossipsapp.jooq.tables.records.MessagesRecord;

import static org.your.gossips.gossipsapp.jooq.tables.MessageReactions.MESSAGE_REACTIONS;
import static org.your.gossips.gossipsapp.jooq.tables.Messages.MESSAGES;

@Repository
@RequiredArgsConstructor
public class MessageRepository implements MessagePersistence {

    /**
     * Явный маппер строки: порядок колонок таблицы (ALTER TABLE добавляет в конец)
     * и порядок компонентов record'а могут расходиться — fetchInto маппит
     * позиционно и на расхождении ломался (Boolean -> OffsetDateTime).
     */
    private static final RecordMapper<Record, StoredMessage> ROW_MAPPER = record -> new StoredMessage(
            record.get(MESSAGES.ID),
            record.get(MESSAGES.USERNAME),
            record.get(MESSAGES.CONTENT),
            record.get(MESSAGES.CREATED_AT),
            record.get(MESSAGES.CONVERSATION_ID),
            record.get(MESSAGES.READ_AT),
            record.get(MESSAGES.DELIVERED_AT),
            record.get(MESSAGES.REPLY_TO_ID),
            record.get(MESSAGES.EDITED_AT),
            record.get(MESSAGES.DELETED_AT),
            record.get(MESSAGES.ENCRYPTED),
            record.get(MESSAGES.SYSTEM));

    private final DSLContext dsl;

    @Override
    public StoredMessage insert(StoredMessage message) {
        // Поля с совпадающими именами (username, content, conversationId,
        // encrypted, system) копируются из record'а автоматически.
        MessagesRecord record = dsl.newRecord(MESSAGES, message);
        record.setId(UUID.randomUUID());
        return dsl.insertInto(MESSAGES)
                .set(record)
                .returning()
                .fetchOne(ROW_MAPPER);
    }

    @Override
    public MessagePage findPage(UUID conversationId, UUID beforeId, int limit) {
        // Курсор — позиция (created_at, id) сообщения: берём записи «старше» неё
        // (сортировка новые-первыми). Двойной ключ снимает коллизии created_at.
        Condition cursor = beforeId == null
                ? DSL.noCondition()
                : DSL.row(MESSAGES.CREATED_AT, MESSAGES.ID).lt(
                        dsl.select(MESSAGES.CREATED_AT, MESSAGES.ID)
                                .from(MESSAGES)
                                .where(MESSAGES.ID.eq(beforeId)));

        List<StoredMessage> rows = dsl.selectFrom(MESSAGES)
                .where(MESSAGES.CONVERSATION_ID.eq(conversationId))
                .and(cursor)
                .orderBy(MESSAGES.CREATED_AT.desc(), MESSAGES.ID.desc())
                .limit(limit + 1)  // +1 — детект «есть ли ещё»
                .fetch(ROW_MAPPER);

        boolean hasMore = rows.size() > limit;
        List<StoredMessage> page = hasMore ? rows.subList(0, limit) : rows;
        UUID nextBeforeId = hasMore ? page.get(page.size() - 1).id() : null;
        return new MessagePage(page, nextBeforeId);
    }

    @Override
    public int markRead(UUID conversationId, String readerUsername) {
        return dsl.update(MESSAGES)
                .set(MESSAGES.READ_AT, OffsetDateTime.now())
                .where(MESSAGES.CONVERSATION_ID.eq(conversationId))
                .and(MESSAGES.USERNAME.ne(readerUsername))
                .and(MESSAGES.READ_AT.isNull())
                .execute();
    }

    @Override
    public int markDelivered(UUID conversationId, String recipientUsername) {
        return dsl.update(MESSAGES)
                .set(MESSAGES.DELIVERED_AT, OffsetDateTime.now())
                .where(MESSAGES.CONVERSATION_ID.eq(conversationId))
                .and(MESSAGES.USERNAME.ne(recipientUsername))
                .and(MESSAGES.DELIVERED_AT.isNull())
                .execute();
    }

    @Override
    public boolean existsByIdAndConversationId(UUID messageId, UUID conversationId) {
        return dsl.fetchExists(dsl.selectFrom(MESSAGES)
                .where(MESSAGES.ID.eq(messageId))
                .and(MESSAGES.CONVERSATION_ID.eq(conversationId)));
    }

    @Override
    public Optional<StoredMessage> findByIdAndConversationId(UUID messageId, UUID conversationId) {
        return dsl.selectFrom(MESSAGES)
                .where(MESSAGES.ID.eq(messageId))
                .and(MESSAGES.CONVERSATION_ID.eq(conversationId))
                .fetchOptional(ROW_MAPPER);
    }

    @Override
    public boolean markEdited(UUID messageId, String content, boolean encrypted) {
        int updated = dsl.update(MESSAGES)
                .set(MESSAGES.CONTENT, content)
                .set(MESSAGES.ENCRYPTED, encrypted)
                .set(MESSAGES.EDITED_AT, OffsetDateTime.now())
                .where(MESSAGES.ID.eq(messageId))
                .and(MESSAGES.DELETED_AT.isNull())
                .execute();
        return updated == 1;
    }

    @Override
    public boolean softDelete(UUID messageId) {
        int updated = dsl.update(MESSAGES)
                .set(MESSAGES.DELETED_AT, OffsetDateTime.now())
                .set(MESSAGES.CONTENT, "")
                .where(MESSAGES.ID.eq(messageId))
                .and(MESSAGES.DELETED_AT.isNull())
                .execute();
        if (updated == 1) {
            // реакции на надгробие не нужны — стираем вместе с телом
            dsl.deleteFrom(MESSAGE_REACTIONS).where(MESSAGE_REACTIONS.MESSAGE_ID.eq(messageId)).execute();
        }
        return updated == 1;
    }
}
