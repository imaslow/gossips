package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Инвайт-код группы, прочитанный из хранилища.
 * Зеркалит таблицу invites — jOOQ маппит записи по именам полей.
 */
public record StoredInvite(
        String code,
        UUID conversationId,
        String createdBy,
        OffsetDateTime createdAt) {
}
