package org.your.gossips.gossipsapp.exception;

/**
 * Аватар пользователя не установлен.
 */
public class AvatarNotFoundException extends RuntimeException {

    public AvatarNotFoundException(String username) {
        super("Avatar for user " + username + " not found");
    }
}
