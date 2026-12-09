package org.your.gossips.gossipssecurity.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.AuthResponse;
import org.your.gossips.common.dto.PasswordChangeRequest;
import org.your.gossips.common.dto.UserCredentials;
import org.your.gossips.gossipssecurity.adapter.out.model.StoredUser;
import org.your.gossips.gossipssecurity.adapter.out.persistence.RefreshTokenPersistence;
import org.your.gossips.gossipssecurity.adapter.out.persistence.UserPersistence;
import org.your.gossips.gossipssecurity.common.exception.InvalidCurrentPasswordException;
import org.your.gossips.gossipssecurity.common.exception.UserAlreadyExistsException;
import org.your.gossips.gossipssecurity.service.AuthService;
import org.your.gossips.gossipssecurity.service.TokenService;

/**
 * Регистрация и вход. Пароли хешируются BCrypt, сырые никуда дальше не уходят.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AuthServiceImpl implements AuthService {

    private final UserPersistence userPersistence;
    private final RefreshTokenPersistence refreshTokenPersistence;
    private final PasswordEncoder passwordEncoder;
    private final TokenService tokenService;

    @Override
    public AuthResponse register(UserCredentials userCredentials) {
        userPersistence.findByUsername(userCredentials.getUsername())
                .ifPresent(user -> {
                    throw new UserAlreadyExistsException(user.username());
                });

        String passwordHash = passwordEncoder.encode(userCredentials.getPassword());
        StoredUser saved = userPersistence.insert(new StoredUser(null, userCredentials.getUsername(), passwordHash, null));
        log.debug("Пользователь зарегистрирован: '{}' (id={})", saved.username(), saved.id());
        return tokenService.issueTokens(saved.id(), saved.username());
    }

    @Override
    public AuthResponse login(UserCredentials userCredentials) {
        StoredUser user = userPersistence.findByUsername(userCredentials.getUsername())
                .orElseThrow(() -> {
                    log.debug("Вход не выполнен: '{}' — пользователь не найден", userCredentials.getUsername());
                    return new BadCredentialsException("User not found");
                });

        if (!passwordEncoder.matches(userCredentials.getPassword(), user.passwordHash())) {
            log.debug("Вход не выполнен: '{}' — неверный пароль", user.username());
            throw new BadCredentialsException("Invalid password");
        }
        log.debug("Вход выполнен: '{}'", user.username());
        return tokenService.issueTokens(user.id(), user.username());
    }

    @Override
    public void changePassword(String username, PasswordChangeRequest request) {
        StoredUser user = userPersistence.findByUsername(username)
                .orElseThrow(() -> new BadCredentialsException("User not found"));

        if (!passwordEncoder.matches(request.getCurrentPassword(), user.passwordHash())) {
            log.debug("Смена пароля отклонена: '{}' — неверный текущий пароль", username);
            throw new InvalidCurrentPasswordException();
        }

        userPersistence.updatePasswordHash(user.id(), passwordEncoder.encode(request.getNewPassword()));
        // Все сессии отзываем: старый refresh больше не работает, клиент войдёт заново
        refreshTokenPersistence.revokeAllForUser(user.id());
        log.debug("Пароль изменён: '{}', все refresh-токены отозваны", username);
    }
}
