package org.your.gossips.gossipsapp.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyInfo;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.SignedPrekey;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;
import org.your.gossips.gossipsapp.adapter.out.model.StoredPrekey;
import org.your.gossips.gossipsapp.adapter.out.persistence.KeyPersistence;
import org.your.gossips.gossipsapp.exception.KeyNotFoundException;
import org.your.gossips.gossipsapp.mapper.KeyMapper;
import org.your.gossips.gossipsapp.service.KeyService;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class KeyServiceImpl implements KeyService {

    private final KeyPersistence keyPersistence;
    private final KeyMapper keyMapper;

    @Override
    public DeviceKeyInfo publishDevice(String username, UUID deviceId, DeviceKeyUpsertRequest request) {
        // Смена ключа устройства (новая эпоха браузера) делает мёртвым старый пул
        // prekeys: их приватники жили в стёртом хранилище устройства. Чистим сразу —
        // иначе сервер будет выдавать ключи, расшифровка на которых заведомо падает.
        keyPersistence.findDevice(username, deviceId)
                .filter(existing -> !existing.fingerprint().equals(request.getFingerprint()))
                .ifPresent(existing -> keyPersistence.deletePrekeys(username, deviceId));
        StoredDevice stored = keyPersistence.upsert(new StoredDevice(
                username,
                deviceId,
                request.getPublicKey(),
                request.getSigningPublicKey(),
                request.getSignedPrekey(),
                request.getPrekeySignature(),
                request.getFingerprint(),
                request.getLabel(),
                OffsetDateTime.now(),
                OffsetDateTime.now()));
        // Логируем fingerprint, а не сам ключ: публичный ключ и так публичный, но лог короче
        log.debug("Ключ устройства опубликован: '{}' (deviceId={}, fingerprint={})",
                username, deviceId, request.getFingerprint());
        return keyMapper.toDto(stored);
    }

    @Override
    public DeviceKeyBundle getOwnDevices(String username) {
        List<StoredDevice> devices = requireDevices(username);
        DeviceKeyBundle bundle = new DeviceKeyBundle();
        bundle.setDevices(devices.stream().map(keyMapper::toDto).toList());
        // Свои устройства для самого владельца не «верифицированы» — флаг про чужую верификацию
        bundle.getDevices().forEach(device -> device.setVerified(false));
        return bundle;
    }

    @Override
    public DeviceKeyBundle getUserDevices(String caller, String username) {
        List<StoredDevice> devices = requireDevices(username);
        DeviceKeyBundle bundle = new DeviceKeyBundle();
        bundle.setDevices(devices.stream()
                .map(device -> {
                    DeviceKeyInfo dto = keyMapper.toDto(device);
                    dto.setVerified(isVerifiedWith(caller, username, device.deviceId(), device.fingerprint()));
                    return dto;
                })
                .toList());
        log.debug("Связка устройств запрошена для E2E: caller='{}', owner='{}', devices={}",
                caller, username, bundle.getDevices().size());
        return bundle;
    }

    @Override
    public void revokeDevice(String username, UUID deviceId) {
        keyPersistence.deleteDevice(username, deviceId);
        log.debug("Устройство отозвано: '{}' (deviceId={})", username, deviceId);
    }

    @Override
    public VerificationInfo verify(String caller, String username, UUID deviceId, KeyVerifyRequest request) {
        // Верифицировать можно только существующее устройство
        requireDevice(username, deviceId);
        StoredKeyVerification saved = keyPersistence.upsertVerification(
                caller, username, deviceId, request.getFingerprint());
        log.debug("Ключ устройства верифицирован: caller='{}', owner='{}', deviceId={}", caller, username, deviceId);
        return keyMapper.toDto(saved);
    }

    @Override
    public void unverify(String caller, String username, UUID deviceId) {
        keyPersistence.deleteVerification(caller, username, deviceId);
        log.debug("Верификация ключа устройства снята: caller='{}', owner='{}', deviceId={}", caller, username, deviceId);
    }

    @Override
    public PrekeyPublishResult publishPrekeys(String username, UUID deviceId, List<PrekeyInfo> prekeys) {
        // Prekeys принимаем только от существующего устройства — иначе пул повисает мёртвым грузом
        requireDevice(username, deviceId);
        List<StoredPrekey> stored = prekeys.stream()
                .map(prekey -> new StoredPrekey(username, deviceId, prekey.getKeyId(),
                        prekey.getPublicKey(), OffsetDateTime.now()))
                .toList();
        keyPersistence.insertPrekeys(username, deviceId, stored);
        int remaining = keyPersistence.countPrekeys(username, deviceId);
        log.debug("Опубликованы одноразовые prekeys: '{}' (deviceId={}, добавлено={}, остаток={})",
                username, deviceId, prekeys.size(), remaining);
        PrekeyPublishResult result = new PrekeyPublishResult();
        result.setRemaining(remaining);
        return result;
    }

    @Override
    public X3dhBundle getX3dhBundle(String username, UUID deviceId) {
        StoredDevice device = requireDevice(username, deviceId);
        // Одноразовый prekey выдаётся и удаляется этим же запросом
        StoredPrekey oneTime = keyPersistence.consumePrekey(username, deviceId).orElse(null);
        X3dhBundle bundle = keyMapper.toX3dhBundle(device);
        if (device.signedPrekey() != null && device.prekeySignature() != null) {
            SignedPrekey signedPrekey = new SignedPrekey();
            signedPrekey.setPublicKey(device.signedPrekey());
            signedPrekey.setSignature(device.prekeySignature());
            bundle.setSignedPrekey(signedPrekey);
        }
        if (oneTime != null) {
            bundle.setOneTimePrekey(keyMapper.toOneTimePrekey(oneTime));
        }
        log.debug("X3DH-бандл выдан: owner='{}', deviceId={}, oneTimePrekey={}",
                username, deviceId, oneTime != null);
        return bundle;
    }

    /** Устройства пользователя; при отсутствии — KeyNotFoundException (404). */
    private List<StoredDevice> requireDevices(String username) {
        List<StoredDevice> devices = keyPersistence.findByUsername(username);
        if (devices.isEmpty()) {
            throw new KeyNotFoundException(username);
        }
        return devices;
    }

    /** Конкретное устройство пользователя; при отсутствии — KeyNotFoundException (404). */
    private StoredDevice requireDevice(String username, UUID deviceId) {
        return keyPersistence.findDevice(username, deviceId)
                .orElseThrow(() -> new KeyNotFoundException(username));
    }

    /**
     * Верификация действительна, только если caller верифицировал ровно этот отпечаток
     * на этом устройстве: смена ключа на устройстве делает старую верификацию недействительной.
     */
    private boolean isVerifiedWith(String caller, String username, UUID deviceId, String fingerprint) {
        return keyPersistence.findVerification(caller, username, deviceId)
                .map(verification -> verification.fingerprint().equals(fingerprint))
                .orElse(false);
    }
}
