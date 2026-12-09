package org.your.gossips.gossipssecurity.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.AuthResponse;
import org.your.gossips.common.security.JwtProperties;
import org.your.gossips.common.security.JwtService;
import org.your.gossips.gossipssecurity.adapter.out.model.StoredRefreshToken;
import org.your.gossips.gossipssecurity.adapter.out.model.StoredUser;
import org.your.gossips.gossipssecurity.adapter.out.persistence.RefreshTokenPersistence;
import org.your.gossips.gossipssecurity.adapter.out.persistence.UserPersistence;
import org.your.gossips.gossipssecurity.common.exception.InvalidRefreshTokenException;
import org.your.gossips.gossipssecurity.service.TokenService;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.HexFormat;

@Slf4j
@Service
@RequiredArgsConstructor
public class TokenServiceImpl implements TokenService {

    private static final SecureRandom RANDOM = new SecureRandom();

    private final JwtService jwtService;
    private final JwtProperties jwtProperties;
    private final RefreshTokenPersistence refreshTokenPersistence;
    private final UserPersistence userPersistence;

    @Override
    public AuthResponse issueTokens(Long userId, String username) {
        log.debug("Выпуск пары токенов: userId={}", userId);
        return buildResponse(userId, username, generateRefreshToken());
    }

    @Override
    public AuthResponse rotate(String refreshToken) {
        StoredRefreshToken stored = findStored(refreshToken);
        if (stored.revokedAt() != null) {
            throw onRevokedReplay(stored);
        }
        if (!stored.expiresAt().isAfter(OffsetDateTime.now())) {
            log.debug("Refresh-токен просрочен: tokenId={}", stored.id());
            throw new InvalidRefreshTokenException();
        }
        refreshTokenPersistence.revokeAsRotated(stored.id());
        StoredUser user = userPersistence.findById(stored.userId())
                .orElseThrow(InvalidRefreshTokenException::new);
        log.debug("Refresh-токен ротирован: userId={}", user.id());
        return buildResponse(user.id(), user.username(), generateRefreshToken());
    }

    @Override
    public void revoke(String refreshToken) {
        StoredRefreshToken stored = requireActive(refreshToken);
        refreshTokenPersistence.revoke(stored.id());
        log.debug("Refresh-токен отозван: tokenId={}", stored.id());
    }

    /**
     * Повторная подача отозванного токена. Если он был заменён ротацией —
     * типичный признак перехвата (легитимный клиент уже получил следующий токен
     * пары, живой копии старого у него быть не должно): отзываем все сессии
     * пользователя. Отозванный logout'ом или сменой пароля — просто мёртв,
     * каскада не делаем.
     */
    private InvalidRefreshTokenException onRevokedReplay(StoredRefreshToken stored) {
        if (stored.rotated()) {
            refreshTokenPersistence.revokeAllForUser(stored.userId());
            log.warn("Повтор ротированного refresh-токена: userId={} — все сессии отозваны",
                    stored.userId());
        } else {
            log.debug("Повтор отозванного (logout/смена пароля) refresh-токена: userId={}",
                    stored.userId());
        }
        return new InvalidRefreshTokenException();
    }

    /** Токен по хешу без проверок статуса — решение принимает вызывающий код. */
    private StoredRefreshToken findStored(String refreshToken) {
        return refreshTokenPersistence.findByHash(hash(refreshToken))
                .orElseThrow(() -> {
                    log.debug("Refresh-токен не найден в хранилище");
                    return new InvalidRefreshTokenException();
                });
    }

    /** Пара «свежий refresh в базу (хеш) + подписанный access в ответ». */
    private AuthResponse buildResponse(Long userId, String username, String rawRefreshToken) {
        refreshTokenPersistence.insert(new StoredRefreshToken(
                null,
                userId,
                hash(rawRefreshToken),
                null,
                OffsetDateTime.now().plus(jwtProperties.refreshExpiration()),
                null,
                false
        ));

        AuthResponse response = new AuthResponse();
        response.setToken(jwtService.generateToken(username));
        response.setRefreshToken(rawRefreshToken);
        response.setUsername(username);
        return response;
    }

    /** Активный (не отозванный, не просроченный) refresh-токен по сырому значению; иначе 401. */
    private StoredRefreshToken requireActive(String refreshToken) {
        return refreshTokenPersistence.findByHash(hash(refreshToken))
                .filter(StoredRefreshToken::isActive)
                .orElseThrow(() -> {
                    log.debug("Refresh-токен не найден, отозван или просрочен");
                    return new InvalidRefreshTokenException();
                });
    }

    /** 32 случайных байта в hex (64 символа); сырой токен уходит клиенту, в базе лежит только хеш. */
    private String generateRefreshToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    /** SHA-256 в hex; сырые refresh-токены в базе не хранятся никогда. */
    private String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes()));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
