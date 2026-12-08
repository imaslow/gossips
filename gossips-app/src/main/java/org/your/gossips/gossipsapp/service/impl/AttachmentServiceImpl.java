package org.your.gossips.gossipsapp.service.impl;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAttachment;
import org.your.gossips.gossipsapp.adapter.out.persistence.AttachmentPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.config.AttachmentProperties;
import org.your.gossips.gossipsapp.exception.AttachmentNotFoundException;
import org.your.gossips.gossipsapp.service.AttachmentService;

import java.util.UUID;

@Slf4j
@Service
public class AttachmentServiceImpl extends ConversationAwareService implements AttachmentService {

    private final AttachmentPersistence attachmentPersistence;
    private final AttachmentProperties attachmentProperties;

    public AttachmentServiceImpl(ConversationPersistence conversationPersistence,
                                 AttachmentPersistence attachmentPersistence,
                                 AttachmentProperties attachmentProperties) {
        super(conversationPersistence);
        this.attachmentPersistence = attachmentPersistence;
        this.attachmentProperties = attachmentProperties;
    }

    @Override
    public StoredAttachment upload(String username, UUID conversationId, String fileName, String mimeType,
                                   byte[] ciphertext) {
        requireMember(conversationId, username);
        long maxBytes = attachmentProperties.maxBytes();
        if (ciphertext.length > maxBytes) {
            throw new IllegalArgumentException("file is larger than " + maxBytes + " bytes");
        }
        StoredAttachment attachment = attachmentPersistence.insert(
                conversationId, username, fileName, mimeType, ciphertext);
        log.debug("Вложение сохранено: '{}' ({} байт) в диалог {} пользователем {}",
                fileName, ciphertext.length, conversationId, username);
        return attachment;
    }

    @Override
    public StoredAttachment download(String username, UUID conversationId, UUID attachmentId) {
        requireMember(conversationId, username);
        StoredAttachment attachment = attachmentPersistence.findById(attachmentId)
                .filter(a -> a.conversationId().equals(conversationId))
                .orElseThrow(() -> new AttachmentNotFoundException(attachmentId.toString()));
        log.debug("Вложение отдано: {} пользователю {}", attachmentId, username);
        return attachment;
    }
}
