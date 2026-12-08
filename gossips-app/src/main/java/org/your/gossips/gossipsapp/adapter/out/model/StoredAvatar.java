package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;

/**
 * Аватар профиля, прочитанный из хранилища.
 * Зеркалит таблицу avatars — jOOQ маппит записи по именам полей.
 */
public record StoredAvatar(
        String username,
        String mimeType,
        Long byteSize,
        byte[] data,
        OffsetDateTime updatedAt) {
}
