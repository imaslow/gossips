package org.your.gossips.gossipsgateway.service;

import org.your.gossips.common.dto.AttachmentRef;
import org.your.gossips.gossipsgateway.adapter.out.DownloadedAttachment;

import java.util.UUID;

/**
 * Проксирование вложений к app-сервису.
 */
public interface AttachmentService {

    /**
     * Загрузка зашифрованного тела вложения в диалог.
     */
    AttachmentRef upload(String username, UUID conversationId, String fileName, String mimeType, byte[] body);

    /**
     * Скачивание зашифрованного тела вложения.
     */
    DownloadedAttachment download(String username, UUID conversationId, UUID attachmentId);
}
