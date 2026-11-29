package org.your.gossips.gossipsgateway.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.security.JwtService;
import org.your.gossips.gossipsgateway.common.exception.UnauthorizedException;
import org.your.gossips.gossipsgateway.service.AccessService;

/**
 * Локальная валидация JWT (подпись проверяется тем же секретом, что и в security).
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AccessServiceImpl implements AccessService {

    private final JwtService jwtService;

    @Override
    public String requireUsername(String authorization) {
        if (authorization == null || !jwtService.isTokenValid(authorization)) {
            // Причину отказа (подпись/срок) пишет JwtService — тут только факт 401
            log.debug("Запрос отклонён: заголовок Authorization отсутствует или токен невалиден");
            throw new UnauthorizedException();
        }
        String username = jwtService.extractUsername(authorization);
        log.debug("Токен принят: user='{}'", username);
        return username;
    }
}
