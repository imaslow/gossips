package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.StoredAttachment;

import java.util.Optional;
import java.util.UUID;

/**
 * Порт для доступа к хранилищу вложений.
 */
public interface AttachmentPersistence {

    /**
     * Сохраняет шифротекст вложения.
     *
     * @param conversationId диалог-владелец
     * @param username       автор загрузки
     * @param fileName       исходное имя файла
     * @param mimeType       исходный MIME-тип
     * @param ciphertext     зашифрованное тело
     * @return сохранённое вложение
     */
    StoredAttachment insert(UUID conversationId, String username, String fileName, String mimeType,
                            byte[] ciphertext);

    /**
     * Вложение по id.
     *
     * @return вложение или {@link Optional#empty()}
     */
    Optional<StoredAttachment> findById(UUID attachmentId);
}
