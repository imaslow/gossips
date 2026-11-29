package org.your.gossips.gossipsapp.exception;

/**
 * Нарушение инварианта группы: например, единственный админ пытается выйти
 * или снять с себя админку, не передав права другому участнику.
 */
public class LastAdminException extends RuntimeException {

    public LastAdminException(String message) {
        super(message);
    }
}
