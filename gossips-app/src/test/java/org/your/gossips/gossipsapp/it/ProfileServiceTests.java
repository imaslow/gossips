package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.your.gossips.common.dto.Profile;
import org.your.gossips.common.dto.ProfileUpdateRequest;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.service.ProfileService;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Интеграционные тесты профилей: дефолт без сохранения, создание через update,
 * перезапись значений, очистка bio.
 */
class ProfileServiceTests extends PostgresIT {

    @Autowired
    private ProfileService profileService;

    @Autowired
    private ProfilePersistence profilePersistence;

    @Test
    void defaultProfileFallsBackToUsername() {
        Profile profile = profileService.get("prof-default");

        assertThat(profile.getUsername()).isEqualTo("prof-default");
        assertThat(profile.getDisplayName()).isEqualTo("prof-default");
        assertThat(profile.getBio()).isNull();
    }

    @Test
    void updateCreatesProfileVisibleInGet() {
        ProfileUpdateRequest request = new ProfileUpdateRequest();
        request.setDisplayName("Инженер Боб");
        request.setBio("пишу код и тесты");
        Profile updated = profileService.update("prof-create", request);

        assertThat(updated.getDisplayName()).isEqualTo("Инженер Боб");
        assertThat(updated.getBio()).isEqualTo("пишу код и тесты");

        // читается тем же значением из хранилища (не только в ответе update)
        Profile stored = profileService.get("prof-create");
        assertThat(stored.getDisplayName()).isEqualTo("Инженер Боб");
        assertThat(stored.getBio()).isEqualTo("пишу код и тесты");
    }

    @Test
    void updateOverwritesAndCanClearBio() {
        ProfileUpdateRequest first = new ProfileUpdateRequest();
        first.setDisplayName("Старое имя");
        first.setBio("старое био");
        profileService.update("prof-overwrite", first);

        ProfileUpdateRequest second = new ProfileUpdateRequest();
        second.setDisplayName("Новое имя");
        // bio не передали — upsert с null затирает прежнее значение
        Profile updated = profileService.update("prof-overwrite", second);

        assertThat(updated.getDisplayName()).isEqualTo("Новое имя");
        assertThat(updated.getBio()).isNull();
        assertThat(profileService.get("prof-overwrite").getBio()).isNull();
    }

    @Test
    void lastSeenAbsentBeforeFirstDisconnect() {
        assertThat(profilePersistence.findLastSeen("prof-never-seen")).isEmpty();
    }

    @Test
    void updateLastSeenCreatesLazyProfileAndOverwrites() {
        // профиля ещё нет — upsert создаёт заглушку (displayName = логин) и фиксирует время
        profilePersistence.updateLastSeen("prof-last-seen");
        assertThat(profilePersistence.findLastSeen("prof-last-seen")).isPresent();
        assertThat(profileService.get("prof-last-seen").getDisplayName()).isEqualTo("prof-last-seen");

        // повторный уход офлайн перезаписывает метку
        profilePersistence.updateLastSeen("prof-last-seen");
        assertThat(profilePersistence.findLastSeen("prof-last-seen")).isPresent();
    }
}
