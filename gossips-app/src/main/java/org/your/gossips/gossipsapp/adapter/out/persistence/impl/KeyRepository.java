package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;
import org.your.gossips.gossipsapp.adapter.out.model.StoredPrekey;
import org.your.gossips.gossipsapp.adapter.out.persistence.KeyPersistence;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.your.gossips.gossipsapp.jooq.tables.KeyVerifications.KEY_VERIFICATIONS;
import static org.your.gossips.gossipsapp.jooq.tables.UserDevices.USER_DEVICES;
import static org.your.gossips.gossipsapp.jooq.tables.UserPrekeys.USER_PREKEYS;

@Repository
@RequiredArgsConstructor
public class KeyRepository implements KeyPersistence {

    /**
     * Колонки под маппинг в StoredDevice. Проекция явная: DefaultRecordMapper
     * требует, чтобы каждая колонка результата легла на компонент рекорда.
     */
    private static final Field<?>[] DEVICE_COLUMNS = {
            USER_DEVICES.USERNAME,
            USER_DEVICES.DEVICE_ID,
            USER_DEVICES.PUBLIC_KEY,
            USER_DEVICES.SIGNING_PUBLIC_KEY,
            USER_DEVICES.SIGNED_PREKEY,
            USER_DEVICES.PREKEY_SIGNATURE,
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
                .set(USER_DEVICES.SIGNING_PUBLIC_KEY, device.signingPublicKey())
                .set(USER_DEVICES.SIGNED_PREKEY, device.signedPrekey())
                .set(USER_DEVICES.PREKEY_SIGNATURE, device.prekeySignature())
                .set(USER_DEVICES.FINGERPRINT, device.fingerprint())
                .set(USER_DEVICES.LABEL, device.label())
                .onConflict(USER_DEVICES.USERNAME, USER_DEVICES.DEVICE_ID)
                .doUpdate()
                .set(USER_DEVICES.PUBLIC_KEY, device.publicKey())
                .set(USER_DEVICES.SIGNING_PUBLIC_KEY, device.signingPublicKey())
                .set(USER_DEVICES.SIGNED_PREKEY, device.signedPrekey())
                .set(USER_DEVICES.PREKEY_SIGNATURE, device.prekeySignature())
                .set(USER_DEVICES.FINGERPRINT, device.fingerprint())
                .set(USER_DEVICES.LABEL, device.label())
                .set(USER_DEVICES.LAST_SEEN_AT, OffsetDateTime.now())
                .execute();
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

    @Override
    public int countPrekeys(String username, UUID deviceId) {
        return dsl.fetchCount(USER_PREKEYS,
                USER_PREKEYS.USERNAME.eq(username).and(USER_PREKEYS.DEVICE_ID.eq(deviceId)));
    }

    @Override
    public void insertPrekeys(String username, UUID deviceId, List<StoredPrekey> prekeys) {
        for (StoredPrekey prekey : prekeys) {
            dsl.insertInto(USER_PREKEYS)
                    .set(USER_PREKEYS.USERNAME, username)
                    .set(USER_PREKEYS.DEVICE_ID, deviceId)
                    .set(USER_PREKEYS.KEY_ID, prekey.keyId())
                    .set(USER_PREKEYS.PUBLIC_KEY, prekey.publicKey())
                    .onConflictDoNothing()
                    .execute();
        }
    }

    @Override
    public Optional<StoredPrekey> consumePrekey(String username, UUID deviceId) {
        // Два отправителя могут выбрать один key_id: удалится он один раз,
        // проигравший получит пусто и возьмёт следующий — до трёх попыток.
        // Порядок выдачи FIFO по created_at — пул опускается равномерно, старые ключи не залипают.
        for (int attempt = 0; attempt < 3; attempt++) {
            Optional<UUID> keyId = dsl.select(USER_PREKEYS.KEY_ID)
                    .from(USER_PREKEYS)
                    .where(USER_PREKEYS.USERNAME.eq(username))
                    .and(USER_PREKEYS.DEVICE_ID.eq(deviceId))
                    .orderBy(USER_PREKEYS.CREATED_AT.asc())
                    .limit(1)
                    .fetchOptional(USER_PREKEYS.KEY_ID);
            if (keyId.isEmpty()) {
                return Optional.empty();
            }
            Optional<StoredPrekey> consumed = dsl.deleteFrom(USER_PREKEYS)
                    .where(USER_PREKEYS.DEVICE_ID.eq(deviceId))
                    .and(USER_PREKEYS.KEY_ID.eq(keyId.get()))
                    .returning(USER_PREKEYS.USERNAME, USER_PREKEYS.DEVICE_ID,
                            USER_PREKEYS.KEY_ID, USER_PREKEYS.PUBLIC_KEY, USER_PREKEYS.CREATED_AT)
                    .fetchOptionalInto(StoredPrekey.class);
            if (consumed.isPresent()) {
                return consumed;
            }
        }
        return Optional.empty();
    }

    @Override
    public void deletePrekeys(String username, UUID deviceId) {
        dsl.deleteFrom(USER_PREKEYS)
                .where(USER_PREKEYS.USERNAME.eq(username))
                .and(USER_PREKEYS.DEVICE_ID.eq(deviceId))
                .execute();
    }
}
