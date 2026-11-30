package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Порт хранения публичных ключей E2E устройств и их верификаций.
 * Приватные ключи через этот порт не проходят — только опубликованные клиентом.
 */
public interface KeyPersistence {

    /**
     * Публикует (создаёт или заменяет) ключ устройства.
     * Повторная публикация того же устройства обновляет ключ и lastSeenAt,
     * createdAt сохраняется.
     */
    StoredDevice upsert(StoredDevice device);

    /**
     * Все устройства пользователя с опубликованными ключами
     * (в порядке первой публикации).
     */
    List<StoredDevice> findByUsername(String username);

    /**
     * Конкретное устройство пользователя, если оно опубликовало ключ.
     */
    Optional<StoredDevice> findDevice(String username, UUID deviceId);

    /**
     * Удаляет устройство из директории. Идемпотентно — отсутствующее не ошибка.
     */
    void deleteDevice(String username, UUID deviceId);

    /**
     * Запись о верификации: кем, чьё устройство, какой отпечаток.
     */
    Optional<StoredKeyVerification> findVerification(
            String verifierUsername, String verifiedUsername, UUID deviceId);

    /**
     * Сохраняет (создаёт или заменяет) верификацию ключа устройства.
     */
    StoredKeyVerification upsertVerification(
            String verifierUsername, String verifiedUsername, UUID deviceId, String fingerprint);

    /**
     * Удаляет верификацию. Идемпотентно — отсутствующая верификация не ошибка.
     */
    void deleteVerification(String verifierUsername, String verifiedUsername, UUID deviceId);
}
