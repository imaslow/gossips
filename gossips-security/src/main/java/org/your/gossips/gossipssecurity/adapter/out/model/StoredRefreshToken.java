package org.your.gossips.gossipssecurity.adapter.out.model;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Refresh-токен, сохранённый в хранилище.
 * В БД лежит только SHA-256 хеш — сырой токен в объект не попадает.
 *
 * @param rotated отозван ли токен ротацией (true) или logout/сменой пароля (false);
 *                повторная подача ротированного токена — признак перехвата,
 *                сервис отзывает все сессии пользователя
 */
public record StoredRefreshToken(
        UUID id,
        Long userId,
        String tokenHash,
        OffsetDateTime createdAt,
        OffsetDateTime expiresAt,
        OffsetDateTime revokedAt,
        boolean rotated) {

    /**
     * @return true, если токен не отозван и не просрочен
     */
    public boolean isActive() {
        return revokedAt == null && expiresAt.isAfter(OffsetDateTime.now());
    }
}
