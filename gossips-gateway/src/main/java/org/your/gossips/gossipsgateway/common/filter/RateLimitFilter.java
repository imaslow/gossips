package org.your.gossips.gossipsgateway.common.filter;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.exception.ErrorCode;
import org.your.gossips.common.exception.ErrorResponse;
import org.your.gossips.gossipsgateway.config.RateLimitProperties;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static java.util.stream.Collectors.toMap;

/**
 * Rate limiting auth-эндпоинтов (login/register/password) по клиентскому IP.
 *
 * Лимитируются попытки, а не успехи: перебор пароля идёт потоком 401-х ответов.
 * IP берётся из первого хопа {@code X-Forwarded-For} (проставляет nginx web-контейнера),
 * без него — socket-адрес. Память — in-memory бакеты на JVM (для мультинодового
 * развёртывания нужен распределённый менеджер, см. roadmap).
 */
@Slf4j
@Component
@EnableConfigurationProperties(RateLimitProperties.class)
public class RateLimitFilter extends OncePerRequestFilter {

    /** Стандартный заголовок цепочки прокси: первый хоп — клиентский IP. */
    private static final String X_FORWARDED_FOR_HEADER = "X-Forwarded-For";

    /** Секунды до сброса лимита (RFC 9110). */
    private static final String RETRY_AFTER_HEADER = "Retry-After";

    /** Остаток токенов бакета на пропущенных запросах (нестандартный служебный заголовок). */
    private static final String RATE_LIMIT_REMAINING_HEADER = "X-Rate-Limit-Remaining";

    /** Страховка от бесконечного роста карты бакетов: сверх порога чистим целиком. */
    private static final int MAX_BUCKETS = 10_000;

    /** Группа лимита: auth-эндпоинт и своя конфигурация в {@code gossips.rate-limit.*}. */
    private enum LimitGroup {
        LOGIN(ApiPaths.Auth.LOGIN),
        REGISTER(ApiPaths.Auth.REGISTER),
        PASSWORD(ApiPaths.Auth.PASSWORD);

        private final String path;

        LimitGroup(String path) {
            this.path = path;
        }
    }

    /** Путь запроса -> группа лимита, собрано один раз из значений enum. */
    private static final Map<String, LimitGroup> GROUP_BY_PATH =
            Arrays.stream(LimitGroup.values()).collect(toMap(group -> group.path, group -> group));

    private final RateLimitProperties properties;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

    public RateLimitFilter(RateLimitProperties properties) {
        this.properties = properties;
    }

    /** Фильтр работает только на auth-эндпоинтах из {@link LimitGroup}. */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !GROUP_BY_PATH.containsKey(request.getRequestURI());
    }

    /**
     * Тратит токен бакета IP на auth-запрос; при пустом бакете обрезает запрос
     * ответом 429, не дёргая downstream.
     */
    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        LimitGroup group = GROUP_BY_PATH.get(request.getRequestURI());
        RateLimitProperties.Group limit = config(group);

        if (limit != null) {
            String key = group.name() + ":" + clientIp(request);
            Bucket bucket = buckets.computeIfAbsent(key, k -> newBucket(limit));
            if (!bucket.tryConsume(1)) {
                long retryAfterSeconds = limit.refillSeconds();
                log.debug("Rate limit исчерпан: {} для {}, повтор через {} с",
                        request.getRequestURI(), key, retryAfterSeconds);
                writeTooManyRequests(response, retryAfterSeconds);
                return;
            }
            response.setHeader(RATE_LIMIT_REMAINING_HEADER, String.valueOf(bucket.getAvailableTokens()));
        }
        chain.doFilter(request, response);
    }

    /** Ответ 429 с телом ErrorResponse и заголовком Retry-After. */
    private void writeTooManyRequests(HttpServletResponse response, long retryAfterSeconds) throws IOException {
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader(RETRY_AFTER_HEADER, String.valueOf(retryAfterSeconds));
        response.getWriter().write(objectMapper.writeValueAsString(
                ErrorResponse.of(ErrorCode.TOO_MANY_REQUESTS,
                        "Too many requests, retry in " + retryAfterSeconds + "s")));
    }

    /** Конфигурация группы из ямл; null — группа не настроена, лимит не применяется. */
    private RateLimitProperties.Group config(LimitGroup group) {
        return switch (group) {
            case LOGIN -> properties.login();
            case REGISTER -> properties.register();
            case PASSWORD -> properties.password();
        };
    }

    /** Создаёт бакет группы: ёмкость capacity, полное пополнение каждые refillSeconds. */
    private Bucket newBucket(RateLimitProperties.Group limit) {
        if (buckets.size() > MAX_BUCKETS) {
            buckets.clear();
        }
        return Bucket.builder()
                .addLimit(Bandwidth.simple(limit.capacity(), Duration.ofSeconds(limit.refillSeconds())))
                .build();
    }

    /** Первый хоп X-Forwarded-For (nginx web-контейнера), иначе socket-адрес. */
    private String clientIp(HttpServletRequest request) {
        String forwarded = request.getHeader(X_FORWARDED_FOR_HEADER);
        if (forwarded != null && !forwarded.isBlank()) {
            int comma = forwarded.indexOf(',');
            return (comma >= 0 ? forwarded.substring(0, comma) : forwarded).trim();
        }
        return request.getRemoteAddr();
    }
}
