package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Сохранённое вложение. Тело — только шифротекст: plaintext и file key
 * никогда не покидают устройства клиентов.
 */
public record StoredAttachment(
        UUID id,
        UUID conversationId,
        String username,
        String fileName,
        String mimeType,
        long byteSize,
        byte[] ciphertext,
        OffsetDateTime createdAt) {
}
