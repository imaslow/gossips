package org.your.gossips.gossipssecurity.service;

import org.your.gossips.common.dto.AuthResponse;
import org.your.gossips.common.dto.PasswordChangeRequest;
import org.your.gossips.common.dto.UserCredentials;

/**
 * Бизнес-логика регистрации и входа: проверка уникальности, хеширование паролей,
 * выпуск пар токенов.
 */
public interface AuthService {

    /**
     * Регистрирует нового пользователя и сразу выпускает пару токенов.
     *
     * @param userCredentials логин и сырой пароль
     * @return пара access/refresh токенов
     * @throws org.your.gossips.gossipssecurity.common.exception.UserAlreadyExistsException если логин занят
     */
    AuthResponse register(UserCredentials userCredentials);

    /**
     * Аутентифицирует пользователя по логину и паролю.
     *
     * @param userCredentials логин и сырой пароль
     * @return пара access/refresh токенов
     * @throws org.springframework.security.authentication.BadCredentialsException если пара логин/пароль неверна
     */
    AuthResponse login(UserCredentials userCredentials);

    /**
     * Меняет пароль пользователя и отзывает все его refresh-токены —
     * после смены нужен повторный вход с новым паролем.
     *
     * @param username логин владельца (из заголовка {@code X-Username}, проставленного gateway)
     * @param request текущий и новый пароль
     * @throws org.springframework.security.authentication.BadCredentialsException если пользователь
     *         не найден или текущий пароль не совпал
     */
    void changePassword(String username, PasswordChangeRequest request);
}
