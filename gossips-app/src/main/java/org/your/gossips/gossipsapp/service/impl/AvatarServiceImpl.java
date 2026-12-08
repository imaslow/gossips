package org.your.gossips.gossipsapp.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.MimeTypes;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAvatar;
import org.your.gossips.gossipsapp.adapter.out.model.StoredProfile;
import org.your.gossips.gossipsapp.adapter.out.persistence.AvatarPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.config.AvatarProperties;
import org.your.gossips.gossipsapp.service.AvatarService;

import java.util.Optional;

@Slf4j
@Service
@RequiredArgsConstructor
public class AvatarServiceImpl implements AvatarService {

    private final AvatarPersistence avatarPersistence;
    private final ProfilePersistence profilePersistence;
    private final AvatarProperties avatarProperties;

    @Override
    public StoredAvatar save(String username, String mimeType, byte[] data) {
        if (mimeType == null || !mimeType.startsWith(MimeTypes.IMAGE_PREFIX)) {
            throw new IllegalArgumentException("avatar must be an image (image/*), got: " + mimeType);
        }
        long maxBytes = avatarProperties.maxBytes();
        if (data.length > maxBytes) {
            throw new IllegalArgumentException("avatar is larger than " + maxBytes + " bytes");
        }
        ensureProfile(username);
        StoredAvatar avatar = avatarPersistence.upsert(username, mimeType, data);
        log.debug("Аватар сохранён: '{}' ({} байт)", username, data.length);
        return avatar;
    }

    /**
     * Профили создаются лениво первым обновлением, а аватар может быть
     * загружен раньше — FK avatars.username → profiles требует строку профиля.
     * Создаём дефолт (displayName = username), как это делает ProfileService.
     */
    private void ensureProfile(String username) {
        if (profilePersistence.findByUsername(username).isEmpty()) {
            profilePersistence.upsert(new StoredProfile(username, username, null, null, null, null));
            log.debug("Профиль создан автоматически при загрузке аватара: '{}'", username);
        }
    }

    @Override
    public Optional<StoredAvatar> find(String username) {
        return avatarPersistence.findByUsername(username);
    }

    @Override
    public void delete(String username) {
        avatarPersistence.deleteByUsername(username);
        log.debug("Аватар удалён: '{}'", username);
    }
}
