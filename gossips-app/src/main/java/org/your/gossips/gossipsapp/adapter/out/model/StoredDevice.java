package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Публичный ключ E2E одного устройства (браузера) пользователя.
 * Зеркалит таблицу user_devices — jOOQ маппит записи по именам полей.
 *
 * X3DH-поля (signing/signed prekey + подпись) опциональны: публикация поэтапная,
 * устройства без них читаются по старой схеме до включения X3DH-шифрования.
 */
public record StoredDevice(
        String username,
        UUID deviceId,
        String publicKey,
        String signingPublicKey,
        String signedPrekey,
        String prekeySignature,
        String fingerprint,
        String label,
        OffsetDateTime createdAt,
        OffsetDateTime lastSeenAt) {
}
