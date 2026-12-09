package org.your.gossips.gossipssecurity.common.exception;

/** Текущий пароль не совпал при попытке смены пароля. */
public class InvalidCurrentPasswordException extends RuntimeException {

    public InvalidCurrentPasswordException() {
        super("Current password does not match");
    }
}
