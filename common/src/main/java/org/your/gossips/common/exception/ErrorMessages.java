package org.your.gossips.common.exception;

/**
 * Дефолтные тексты ошибок API (message в ErrorResponse) — только для людей,
 * клиенты свитчатся по ErrorCode. Единые формулировки во всех сервисах.
 */
public final class ErrorMessages {

    /** Дефолт при невалидном теле запроса, когда деталей по полям нет. */
    public static final String INVALID_REQUEST = "Invalid request";

    /** Дефолт при невалидных query-параметрах, когда деталей нет. */
    public static final String INVALID_REQUEST_PARAMETERS = "Invalid request parameters";

    /** Разделитель в детали «поле: сообщение» при ошибках валидации. */
    public static final String FIELD_SEPARATOR = ": ";

    /** Запрещающий конструктор — класс-хелдер констант сообщений. */
    private ErrorMessages() {
    }
}
