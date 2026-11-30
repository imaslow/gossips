package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.gossipsapp.exception.KeyNotFoundException;
import org.your.gossips.gossipsapp.service.KeyService;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Интеграционные тесты E2E-директории ключей устройств: публикация, мульти-девайс,
 * отзыв устройства, верификация отпечатка и её инвалидация при ротации ключа.
 */
class KeyServiceTests extends PostgresIT {

    private static final DeviceKeyUpsertRequest KEY_V1 = new DeviceKeyUpsertRequest(
            "public-key-material-v1-0123456789abcdef", "fp-v1-0123");
    private static final DeviceKeyUpsertRequest KEY_V2 = new DeviceKeyUpsertRequest(
            "public-key-material-v2-fedcba9876543210", "fp-v2-4567");

    @Autowired
    private KeyService keyService;

    @Test
    void deviceKeyIsPublishedAndNeverSelfVerified() {
        UUID deviceId = UUID.randomUUID();
        DeviceKeyInfo published = keyService.publishDevice("key-bob", deviceId, KEY_V1);

        assertThat(published.getDeviceId()).isEqualTo(deviceId);
        assertThat(published.getPublicKey()).isEqualTo(KEY_V1.getPublicKey());
        assertThat(published.getFingerprint()).isEqualTo(KEY_V1.getFingerprint());

        List<DeviceKeyInfo> own = keyService.getOwnDevices("key-bob").getDevices();
        assertThat(own).hasSize(1);
        assertThat(own.getFirst().getVerified()).isFalse();
    }

    @Test
    void userCanHaveSeveralDevicesInBundle() {
        UUID phone = UUID.randomUUID();
        UUID laptop = UUID.randomUUID();
        keyService.publishDevice("multi-bob", phone, KEY_V1);
        keyService.publishDevice("multi-bob", laptop, KEY_V2);

        // повторная публикация того же устройства не плодит записи
        keyService.publishDevice("multi-bob", phone, KEY_V1);

        List<DeviceKeyInfo> devices = keyService.getUserDevices("multi-alice", "multi-bob").getDevices();
        assertThat(devices).hasSize(2);
        assertThat(devices.stream().map(DeviceKeyInfo::getDeviceId)).containsExactlyInAnyOrder(phone, laptop);
        assertThat(devices.stream().map(DeviceKeyInfo::getFingerprint))
                .containsExactlyInAnyOrder(KEY_V1.getFingerprint(), KEY_V2.getFingerprint());
    }

    @Test
    void revokedDeviceLeavesBundle() {
        UUID keep = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        keyService.publishDevice("revoke-bob", keep, KEY_V1);
        keyService.publishDevice("revoke-bob", gone, KEY_V2);

        keyService.revokeDevice("revoke-bob", gone);
        // отзыв идемпотентен — повторный не ошибка
        keyService.revokeDevice("revoke-bob", gone);

        List<DeviceKeyInfo> devices = keyService.getUserDevices("revoke-alice", "revoke-bob").getDevices();
        assertThat(devices).hasSize(1);
        assertThat(devices.getFirst().getDeviceId()).isEqualTo(keep);
    }

    @Test
    void unknownBundleThrows() {
        assertThatThrownBy(() -> keyService.getOwnDevices("key-ghost"))
                .isInstanceOf(KeyNotFoundException.class);
        assertThatThrownBy(() -> keyService.getUserDevices("key-alice", "key-ghost"))
                .isInstanceOf(KeyNotFoundException.class);
    }

    @Test
    void verifyOfUnknownDeviceThrows() {
        keyService.publishDevice("verify-bob", UUID.randomUUID(), KEY_V1);

        assertThatThrownBy(() -> keyService.verify(
                "verify-alice", "verify-bob", UUID.randomUUID(), new KeyVerifyRequest(KEY_V1.getFingerprint())))
                .isInstanceOf(KeyNotFoundException.class);
    }

    @Test
    void verificationIsPerDeviceAndSurvivesOnlyForMatchingFingerprint() {
        UUID phone = UUID.randomUUID();
        UUID laptop = UUID.randomUUID();
        keyService.publishDevice("rotate-bob", phone, KEY_V1);
        keyService.publishDevice("rotate-bob", laptop, KEY_V2);

        DeviceKeyInfo phoneBefore = deviceOf("rotate-alice", "rotate-bob", phone);
        assertThat(phoneBefore.getVerified()).isFalse();

        keyService.verify("rotate-alice", "rotate-bob", phone, new KeyVerifyRequest(KEY_V1.getFingerprint()));
        // верификация одного устройства не распространяется на другое
        assertThat(deviceOf("rotate-alice", "rotate-bob", phone).getVerified()).isTrue();
        assertThat(deviceOf("rotate-alice", "rotate-bob", laptop).getVerified()).isFalse();

        // ротация ключа на устройстве меняет отпечаток — старая верификация больше не считается
        keyService.publishDevice("rotate-bob", phone, KEY_V2);
        assertThat(deviceOf("rotate-alice", "rotate-bob", phone).getVerified()).isFalse();

        // верификация нового отпечатка восстанавливает флаг
        keyService.verify("rotate-alice", "rotate-bob", phone, new KeyVerifyRequest(KEY_V2.getFingerprint()));
        assertThat(deviceOf("rotate-alice", "rotate-bob", phone).getVerified()).isTrue();
    }

    @Test
    void mismatchedFingerprintNeverCountsAsVerified() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("mismatch-bob", deviceId, KEY_V1);

        // сверка с ошибочным отпечатком сохраняется, но флаг не взводится
        keyService.verify("mismatch-alice", "mismatch-bob", deviceId,
                new KeyVerifyRequest("fp-that-does-not-match"));
        assertThat(deviceOf("mismatch-alice", "mismatch-bob", deviceId).getVerified()).isFalse();

        // поверх неё верификация правильного отпечатка работает
        keyService.verify("mismatch-alice", "mismatch-bob", deviceId,
                new KeyVerifyRequest(KEY_V1.getFingerprint()));
        assertThat(deviceOf("mismatch-alice", "mismatch-bob", deviceId).getVerified()).isTrue();
    }

    @Test
    void unverifyRemovesVerification() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("unverify-bob", deviceId, KEY_V1);
        keyService.verify("unverify-alice", "unverify-bob", deviceId,
                new KeyVerifyRequest(KEY_V1.getFingerprint()));
        keyService.unverify("unverify-alice", "unverify-bob", deviceId);

        assertThat(deviceOf("unverify-alice", "unverify-bob", deviceId).getVerified()).isFalse();
    }

    /** Устройство из связки собеседника. */
    private DeviceKeyInfo deviceOf(String caller, String owner, UUID deviceId) {
        return keyService.getUserDevices(caller, owner).getDevices().stream()
                .filter(device -> device.getDeviceId().equals(deviceId))
                .findFirst()
                .orElseThrow();
    }
}
