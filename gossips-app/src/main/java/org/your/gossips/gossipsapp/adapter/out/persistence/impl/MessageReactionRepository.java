package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.MessageReactionRow;
import org.your.gossips.gossipsapp.adapter.out.persistence.MessageReactionPersistence;

import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.your.gossips.gossipsapp.jooq.tables.MessageReactions.MESSAGE_REACTIONS;

@Repository
@RequiredArgsConstructor
public class MessageReactionRepository implements MessageReactionPersistence {

    private final DSLContext dsl;

    @Override
    public Map<UUID, List<MessageReactionRow>> findByMessageIds(Collection<UUID> messageIds) {
        if (messageIds == null || messageIds.isEmpty()) {
            return Collections.emptyMap();
        }
        return dsl.select(MESSAGE_REACTIONS.MESSAGE_ID, MESSAGE_REACTIONS.EMOJI, MESSAGE_REACTIONS.USERNAME)
                .from(MESSAGE_REACTIONS)
                .where(MESSAGE_REACTIONS.MESSAGE_ID.in(messageIds))
                .orderBy(MESSAGE_REACTIONS.CREATED_AT.asc())
                .fetch()
                .stream()
                .map(r -> Map.entry(
                        r.get(MESSAGE_REACTIONS.MESSAGE_ID),
                        new MessageReactionRow(r.get(MESSAGE_REACTIONS.EMOJI), r.get(MESSAGE_REACTIONS.USERNAME))))
                .collect(Collectors.groupingBy(
                        Map.Entry::getKey,
                        Collectors.mapping(Map.Entry::getValue, Collectors.toList())));
    }

    @Override
    public boolean add(UUID messageId, String username, String emoji) {
        int inserted = dsl.insertInto(MESSAGE_REACTIONS)
                .set(MESSAGE_REACTIONS.ID, UUID.randomUUID())
                .set(MESSAGE_REACTIONS.MESSAGE_ID, messageId)
                .set(MESSAGE_REACTIONS.USERNAME, username)
                .set(MESSAGE_REACTIONS.EMOJI, emoji)
                .onConflictDoNothing()
                .execute();
        return inserted == 1;
    }

    @Override
    public boolean remove(UUID messageId, String username, String emoji) {
        int deleted = dsl.deleteFrom(MESSAGE_REACTIONS)
                .where(MESSAGE_REACTIONS.MESSAGE_ID.eq(messageId))
                .and(MESSAGE_REACTIONS.USERNAME.eq(username))
                .and(MESSAGE_REACTIONS.EMOJI.eq(emoji))
                .execute();
        return deleted == 1;
    }
}
