package org.your.gossips.gossipsapp.exception;

/**
 * Сообщение не найдено в указанном диалоге.
 */
public class MessageNotFoundException extends RuntimeException {

    public MessageNotFoundException(String messageId) {
        super("Message " + messageId + " not found in this conversation");
    }
}
