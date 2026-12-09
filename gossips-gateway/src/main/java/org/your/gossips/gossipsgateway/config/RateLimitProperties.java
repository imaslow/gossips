package org.your.gossips.gossipsgateway.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Лимиты rate limiting на auth-эндпоинтах gateway.
 * Ключ — клиентский IP (первый хоп X-Forwarded-For), бакет — token bucket.
 */
@ConfigurationProperties(prefix = "gossips.rate-limit")
public record RateLimitProperties(
        Group login,
        Group register,
        Group password) {

    /**
     * Лимит одной группы эндпоинтов: бакет ёмкостью {@code capacity},
     * полностью пополняющийся каждые {@code refillSeconds} секунд.
     */
    public record Group(int capacity, int refillSeconds) {
    }
}
