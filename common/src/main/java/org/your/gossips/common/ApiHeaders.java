package org.your.gossips.common;

/**
 * Имена HTTP-заголовков внутреннего контракта между сервисами.
 * Gateway извлекает личность из JWT и передаёт её downstream в app.
 */
public final class ApiHeaders {

    /** Логин владельца токена: проставляется gateway, читается контроллерами app. */
    public static final String X_USERNAME = "X-Username";

    /** Запрещающий конструктор — класс-хелдер констант заголовков. */
    private ApiHeaders() {
    }
}
