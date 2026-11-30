package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;
import org.your.gossips.gossipsapp.adapter.out.model.StoredPrekey;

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
     * Сколько одноразовых prekeys осталось в пуле устройства.
     */
    int countPrekeys(String username, UUID deviceId);

    /**
     * Добавляет пачку одноразовых prekeys в пул устройства.
     */
    void insertPrekeys(String username, UUID deviceId, List<StoredPrekey> prekeys);

    /**
     * Выдаёт и УДАЛЯЕТ один одноразовый prekey пула устройства.
     * Пусто — пул исчерпан (X3DH падает в 3-DH без одноразового ключа).
     */
    Optional<StoredPrekey> consumePrekey(String username, UUID deviceId);

    /**
     * Очищает пул одноразовых prekeys устройства. Вызывается при смене ключа
     * устройства: приватники старого пула жили в браузере старой эпохи ключа,
     * их выдача давала бы расшифровку, заведомо падающую на получателе.
     */
    void deletePrekeys(String username, UUID deviceId);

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
