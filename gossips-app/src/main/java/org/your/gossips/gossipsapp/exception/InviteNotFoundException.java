package org.your.gossips.gossipsapp.exception;

/**
 * Инвайт-код группы не найден (или группа удалена).
 */
public class InviteNotFoundException extends RuntimeException {

    public InviteNotFoundException(String code) {
        super("Invite " + code + " not found");
    }
}
