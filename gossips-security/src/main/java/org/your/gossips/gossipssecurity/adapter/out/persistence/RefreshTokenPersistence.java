package org.your.gossips.gossipssecurity.adapter.out.persistence;

import org.your.gossips.gossipssecurity.adapter.out.model.StoredRefreshToken;

import java.util.Optional;
import java.util.UUID;

/**
 * Порт для доступа к хранилищу refresh-токенов.
 */
public interface RefreshTokenPersistence {

    /**
     * Ищет токен по хешу (вне зависимости от статуса — активность проверяет вызывающий код).
     */
    Optional<StoredRefreshToken> findByHash(String tokenHash);

    StoredRefreshToken insert(StoredRefreshToken token);

    /**
     * Отзывает токен (проставляет {@code revoked_at}).
     */
    void revoke(UUID id);

    /**
     * Отзывает токен как ротированный: {@code revoked_at} + флаг {@code rotated}.
     * Повторная подача такого токена трактуется как перехват.
     */
    void revokeAsRotated(UUID id);

    /**
     * Отзывает все активные токены пользователя (проставляет {@code revoked_at}).
     *
     * @param userId идентификатор пользователя — владельца токенов
     */
    void revokeAllForUser(Long userId);
}
