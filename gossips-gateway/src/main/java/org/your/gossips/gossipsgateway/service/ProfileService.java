package org.your.gossips.gossipsgateway.service;

import org.your.gossips.common.dto.Profile;
import org.your.gossips.common.dto.ProfileUpdateRequest;
import org.your.gossips.gossipsgateway.adapter.out.DownloadedAttachment;

/**
 * Профили: проксирование в app-сервис от имени аутентифицированного пользователя.
 */
public interface ProfileService {

    Profile get(String username);

    Profile update(String username, ProfileUpdateRequest request);

    /**
     * Загружает (или заменяет) аватар пользователя.
     *
     * @param fileName имя файла в multipart-части (пробрасывается как есть)
     * @param mimeType MIME-тип тела
     * @param body     байты картинки
     */
    void uploadAvatar(String username, String fileName, String mimeType, byte[] body);

    /**
     * Удаляет аватар пользователя, если он установлен.
     */
    void deleteAvatar(String username);

    /**
     * Аватар другого пользователя (любого — аватар публичен внутри сервиса).
     */
    DownloadedAttachment downloadAvatar(String username, String avatarOwner);
}
