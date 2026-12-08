package org.your.gossips.gossipsapp.service;

import org.your.gossips.gossipsapp.adapter.out.model.StoredAvatar;

import java.util.Optional;

/**
 * Бизнес-логика аватаров профилей.
 */
public interface AvatarService {

    /**
     * Сохраняет (или заменяет) аватар пользователя.
     *
     * @throws IllegalArgumentException не image/* MIME или превышен gossips.avatars.max-bytes
     */
    StoredAvatar save(String username, String mimeType, byte[] data);

    /**
     * Аватар пользователя, если он установлен.
     */
    Optional<StoredAvatar> find(String username);

    /**
     * Удаляет аватар пользователя, если он установлен.
     */
    void delete(String username);
}
