package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Публичный ключ E2E одного устройства (браузера) пользователя.
 * Зеркалит таблицу user_devices — jOOQ маппит записи по именам полей.
 */
public record StoredDevice(
        String username,
        UUID deviceId,
        String publicKey,
        String fingerprint,
        String label,
        OffsetDateTime createdAt,
        OffsetDateTime lastSeenAt) {
}
