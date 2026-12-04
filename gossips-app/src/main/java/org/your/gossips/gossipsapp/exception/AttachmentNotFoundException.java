package org.your.gossips.gossipsapp.exception;

/**
 * Вложение не найдено.
 */
public class AttachmentNotFoundException extends RuntimeException {

    public AttachmentNotFoundException(String attachmentId) {
        super("Attachment " + attachmentId + " not found");
    }
}
