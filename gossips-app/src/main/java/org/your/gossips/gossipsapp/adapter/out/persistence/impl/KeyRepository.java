package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;
import org.your.gossips.gossipsapp.adapter.out.persistence.KeyPersistence;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.your.gossips.gossipsapp.jooq.tables.KeyVerifications.KEY_VERIFICATIONS;
import static org.your.gossips.gossipsapp.jooq.tables.UserDevices.USER_DEVICES;

@Repository
@RequiredArgsConstructor
public class KeyRepository implements KeyPersistence {

    /**
     * Колонки под маппинг в StoredDevice. Колонки под X3DH (signed_prekey,
     * prekey_signature) не выбираем: DefaultRecordMapper требует, чтобы каждая
     * колонка результата легла на компонент рекорда.
     */
    private static final Field<?>[] DEVICE_COLUMNS = {
            USER_DEVICES.USERNAME,
            USER_DEVICES.DEVICE_ID,
            USER_DEVICES.PUBLIC_KEY,
            USER_DEVICES.FINGERPRINT,
            USER_DEVICES.LABEL,
            USER_DEVICES.CREATED_AT,
            USER_DEVICES.LAST_SEEN_AT,
    };

    private final DSLContext dsl;

    @Override
    public StoredDevice upsert(StoredDevice device) {
        // Атомарный upsert по (username, device_id): «select, затем insert/update» даёт
        // гонку при параллельных запросах (два insert с одним ключом -> duplicate key).
        // created_at не трогаем — время первой публикации устройства сохраняется.
        dsl.insertInto(USER_DEVICES)
                .set(USER_DEVICES.USERNAME, device.username())
                .set(USER_DEVICES.DEVICE_ID, device.deviceId())
                .set(USER_DEVICES.PUBLIC_KEY, device.publicKey())
                .set(USER_DEVICES.FINGERPRINT, device.fingerprint())
                .set(USER_DEVICES.LABEL, device.label())
                .onConflict(USER_DEVICES.USERNAME, USER_DEVICES.DEVICE_ID)
                .doUpdate()
                .set(USER_DEVICES.PUBLIC_KEY, device.publicKey())
                .set(USER_DEVICES.FINGERPRINT, device.fingerprint())
                .set(USER_DEVICES.LABEL, device.label())
                .set(USER_DEVICES.LAST_SEEN_AT, OffsetDateTime.now())
                .execute();
        // Колонки под X3DH (signed_prekey, prekey_signature) не маппим в StoredDevice,
        // поэтому читаем запись отдельным запросом с явной проекцией.
        return findDevice(device.username(), device.deviceId()).orElseThrow();
    }

    @Override
    public List<StoredDevice> findByUsername(String username) {
        return dsl.select(DEVICE_COLUMNS)
                .from(USER_DEVICES)
                .where(USER_DEVICES.USERNAME.eq(username))
                .orderBy(USER_DEVICES.CREATED_AT)
                .fetchInto(StoredDevice.class);
    }

    @Override
    public Optional<StoredDevice> findDevice(String username, UUID deviceId) {
        return dsl.select(DEVICE_COLUMNS)
                .from(USER_DEVICES)
                .where(USER_DEVICES.USERNAME.eq(username))
                .and(USER_DEVICES.DEVICE_ID.eq(deviceId))
                .fetchOptionalInto(StoredDevice.class);
    }

    @Override
    public void deleteDevice(String username, UUID deviceId) {
        dsl.deleteFrom(USER_DEVICES)
                .where(USER_DEVICES.USERNAME.eq(username))
                .and(USER_DEVICES.DEVICE_ID.eq(deviceId))
                .execute();
    }

    @Override
    public Optional<StoredKeyVerification> findVerification(
            String verifierUsername, String verifiedUsername, UUID deviceId) {
        return dsl.selectFrom(KEY_VERIFICATIONS)
                .where(KEY_VERIFICATIONS.VERIFIER_USERNAME.eq(verifierUsername))
                .and(KEY_VERIFICATIONS.VERIFIED_USERNAME.eq(verifiedUsername))
                .and(KEY_VERIFICATIONS.DEVICE_ID.eq(deviceId))
                .fetchOptionalInto(StoredKeyVerification.class);
    }

    @Override
    public StoredKeyVerification upsertVerification(
            String verifierUsername, String verifiedUsername, UUID deviceId, String fingerprint) {
        // jOOQ-запись нельзя собрать через newRecord: первичный ключ составной,
        // поэтому upsert делаем явно — сначала обновление существующей записи.
        int updated = dsl.update(KEY_VERIFICATIONS)
                .set(KEY_VERIFICATIONS.FINGERPRINT, fingerprint)
                .set(KEY_VERIFICATIONS.VERIFIED_AT, OffsetDateTime.now())
                .where(KEY_VERIFICATIONS.VERIFIER_USERNAME.eq(verifierUsername))
                .and(KEY_VERIFICATIONS.VERIFIED_USERNAME.eq(verifiedUsername))
                .and(KEY_VERIFICATIONS.DEVICE_ID.eq(deviceId))
                .execute();
        if (updated > 0) {
            return findVerification(verifierUsername, verifiedUsername, deviceId)
                    .orElseThrow();
        }
        return dsl.insertInto(KEY_VERIFICATIONS)
                .set(KEY_VERIFICATIONS.VERIFIER_USERNAME, verifierUsername)
                .set(KEY_VERIFICATIONS.VERIFIED_USERNAME, verifiedUsername)
                .set(KEY_VERIFICATIONS.DEVICE_ID, deviceId)
                .set(KEY_VERIFICATIONS.FINGERPRINT, fingerprint)
                .returning()
                .fetchOneInto(StoredKeyVerification.class);
    }

    @Override
    public void deleteVerification(String verifierUsername, String verifiedUsername, UUID deviceId) {
        dsl.deleteFrom(KEY_VERIFICATIONS)
                .where(KEY_VERIFICATIONS.VERIFIER_USERNAME.eq(verifierUsername))
                .and(KEY_VERIFICATIONS.VERIFIED_USERNAME.eq(verifiedUsername))
                .and(KEY_VERIFICATIONS.DEVICE_ID.eq(deviceId))
                .execute();
    }
}
