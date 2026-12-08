package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.StoredAvatar;

import java.util.Optional;

/**
 * Хранение аватаров профилей.
 */
public interface AvatarPersistence {

    /**
     * Сохраняет (или заменяет) аватар пользователя.
     */
    StoredAvatar upsert(String username, String mimeType, byte[] data);

    /**
     * Аватар пользователя, если он установлен.
     */
    Optional<StoredAvatar> findByUsername(String username);

    /**
     * Удаляет аватар пользователя, если он установлен.
     */
    void deleteByUsername(String username);
}
