package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyInfo;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsapp.exception.KeyNotFoundException;
import org.your.gossips.gossipsapp.service.KeyService;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Интеграционные тесты E2E-директории ключей устройств: публикация, мульти-девайс,
 * отзыв устройства, верификация отпечатка и её инвалидация при ротации ключа,
 * публикация одноразовых prekeys и выдача X3DH-бандлов.
 */
class KeyServiceTests extends PostgresIT {

    private static final DeviceKeyUpsertRequest KEY_V1 = keyRequest(
            "public-key-material-v1-0123456789abcdef", "fp-v1-0123");
    private static final DeviceKeyUpsertRequest KEY_V2 = keyRequest(
            "public-key-material-v2-fedcba9876543210", "fp-v2-4567");

    /** Полный запрос публикации ключа — все поля, обязательные для X3DH. */
    private static DeviceKeyUpsertRequest keyRequest(String publicKey, String fingerprint) {
        DeviceKeyUpsertRequest request = new DeviceKeyUpsertRequest(
                publicKey,
                "signing-key-material-0123456789abcdef",
                "signed-prekey-material-0123456789abcdef",
                "prekey-signature-material-0123456789abcdef",
                fingerprint);
        return request;
    }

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

    @Test
    void prekeysOfUnknownDeviceThrow() {
        assertThatThrownBy(() -> keyService.publishPrekeys(
                "ghost-bob", UUID.randomUUID(), List.of(new PrekeyInfo(UUID.randomUUID(), "prekey-material-0123456789abcdef"))))
                .isInstanceOf(KeyNotFoundException.class);
    }

    @Test
    void x3dhBundleOfUnknownDeviceThrows() {
        assertThatThrownBy(() -> keyService.getX3dhBundle("ghost-bob", UUID.randomUUID()))
                .isInstanceOf(KeyNotFoundException.class);
    }

    @Test
    void prekeysArePublishedAndCounted() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("prekey-bob", deviceId, KEY_V1);

        PrekeyPublishResult result = keyService.publishPrekeys("prekey-bob", deviceId, List.of(
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-aaa-0123456789abcdef"),
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-bbb-0123456789abcdef")));
        assertThat(result.getRemaining()).isEqualTo(2);

        // повторная публикация добавляется к пулу
        PrekeyPublishResult more = keyService.publishPrekeys("prekey-bob", deviceId, List.of(
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-ccc-0123456789abcdef")));
        assertThat(more.getRemaining()).isEqualTo(3);
    }

    @Test
    void x3dhBundleConsumesOneTimePrekey() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("x3dh-bob", deviceId, KEY_V1);
        // Первый prekey публикуем отдельным вызовом: его created_at гарантированно меньше —
        // FIFO-выдача отдаст именно его, тест не зависит от меток времени внутри одного пакета.
        UUID oneTimeId = UUID.randomUUID();
        keyService.publishPrekeys("x3dh-bob", deviceId, List.of(
                new PrekeyInfo(oneTimeId, "prekey-material-aaa-0123456789abcdef")));
        keyService.publishPrekeys("x3dh-bob", deviceId, List.of(
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-bbb-0123456789abcdef")));

        X3dhBundle bundle = keyService.getX3dhBundle("x3dh-bob", deviceId);
        assertThat(bundle.getUsername()).isEqualTo("x3dh-bob");
        assertThat(bundle.getDeviceId()).isEqualTo(deviceId);
        assertThat(bundle.getIdentityKey()).isEqualTo(KEY_V1.getPublicKey());
        assertThat(bundle.getSigningKey()).isEqualTo(KEY_V1.getSigningPublicKey());
        assertThat(bundle.getSignedPrekey()).isNotNull();
        assertThat(bundle.getSignedPrekey().getPublicKey()).isEqualTo(KEY_V1.getSignedPrekey());
        assertThat(bundle.getSignedPrekey().getSignature()).isEqualTo(KEY_V1.getPrekeySignature());
        assertThat(bundle.getOneTimePrekey()).isNotNull();
        assertThat(bundle.getOneTimePrekey().getKeyId()).isEqualTo(oneTimeId);
        assertThat(bundle.getOneTimePrekey().getPublicKey()).isEqualTo("prekey-material-aaa-0123456789abcdef");

        // одноразовый prekey выдан и удалён — повторный запрос присылает следующий
        X3dhBundle second = keyService.getX3dhBundle("x3dh-bob", deviceId);
        assertThat(second.getOneTimePrekey()).isNotNull();
        assertThat(second.getOneTimePrekey().getKeyId()).isNotEqualTo(oneTimeId);

        // пул исчерпан — бандл всё ещё выдаётся, но без одноразового ключа
        X3dhBundle third = keyService.getX3dhBundle("x3dh-bob", deviceId);
        assertThat(third.getOneTimePrekey()).isNull();
        assertThat(third.getSignedPrekey()).isNotNull();
    }

    @Test
    void x3dhBundleWithoutPrekeysStillReturnsSignedPrekey() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("bare-bob", deviceId, KEY_V1);

        X3dhBundle bundle = keyService.getX3dhBundle("bare-bob", deviceId);
        assertThat(bundle.getOneTimePrekey()).isNull();
        assertThat(bundle.getSignedPrekey()).isNotNull();
        assertThat(bundle.getSignedPrekey().getPublicKey()).isEqualTo(KEY_V1.getSignedPrekey());
    }

    @Test
    void keyRotationWipesPrekeyPoolButSameKeyKeepsIt() {
        UUID deviceId = UUID.randomUUID();
        keyService.publishDevice("wipe-bob", deviceId, KEY_V1);
        keyService.publishPrekeys("wipe-bob", deviceId, List.of(
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-aaa-0123456789abcdef"),
                new PrekeyInfo(UUID.randomUUID(), "prekey-material-bbb-0123456789abcdef")));

        // повторная публикация того же ключа — пул не трогаем
        keyService.publishDevice("wipe-bob", deviceId, KEY_V1);
        assertThat(keyService.getX3dhBundle("wipe-bob", deviceId).getOneTimePrekey()).isNotNull();

        // новая эпоха ключа (другой отпечаток) — старый пул мёртв, чистим
        keyService.publishDevice("wipe-bob", deviceId, KEY_V2);
        X3dhBundle afterRotation = keyService.getX3dhBundle("wipe-bob", deviceId);
        assertThat(afterRotation.getOneTimePrekey()).isNull();
        assertThat(afterRotation.getIdentityKey()).isEqualTo(KEY_V2.getPublicKey());
    }
}
