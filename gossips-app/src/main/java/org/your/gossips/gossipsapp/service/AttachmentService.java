package org.your.gossips.gossipsapp.service;

import org.your.gossips.gossipsapp.adapter.out.model.StoredAttachment;

import java.util.UUID;

/**
 * Сервис вложений: хранение и выдача зашифрованных тел файлов.
 */
public interface AttachmentService {

    /**
     * Сохраняет шифротекст вложения. Только участники диалога.
     *
     * @param username автор загрузки
     * @return сохранённое вложение
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException не участник
     * @throws IllegalArgumentException                                     файл больше лимита
     */
    StoredAttachment upload(String username, UUID conversationId, String fileName, String mimeType, byte[] ciphertext);

    /**
     * Вложение для скачивания. Только участники диалога-владельца.
     *
     * @throws org.your.gossips.gossipsapp.exception.AccessDeniedException    не участник
     * @throws org.your.gossips.gossipsapp.exception.AttachmentNotFoundException нет такого
     */
    StoredAttachment download(String username, UUID conversationId, UUID attachmentId);
}
