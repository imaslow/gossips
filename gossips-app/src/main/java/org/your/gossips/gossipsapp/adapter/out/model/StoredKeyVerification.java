package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Запись верификации ключа устройства: verifier подтвердил отпечаток ключа
 * устройства deviceId пользователя verified. Зеркалит таблицу key_verifications.
 */
public record StoredKeyVerification(
        String verifierUsername,
        String verifiedUsername,
        UUID deviceId,
        String fingerprint,
        OffsetDateTime verifiedAt) {
}
