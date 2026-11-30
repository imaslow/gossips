package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Одноразовый X3DH-prekey устройства. Зеркалит таблицу user_prekeys.
 * Выдаётся отправителю ровно один раз и сразу удаляется — повторная
 * выдача невозможна физически.
 */
public record StoredPrekey(
        String username,
        UUID deviceId,
        UUID keyId,
        String publicKey,
        OffsetDateTime createdAt) {
}
