package org.your.gossips.gossipsapp.service;

import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyInfo;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;

import java.util.List;
import java.util.UUID;

/**
 * Бизнес-логика директории публичных ключей устройств E2E.
 * Приватные ключи в сервисе никогда не появляются — только публикация/выдача публичных.
 */
public interface KeyService {

    /**
     * Публикует (создаёт или заменяет) ключ устройства пользователя.
     * Повторная публикация того же устройства обновляет ключ и lastSeenAt.
     * Замена ключа на устройстве обнуляет чужие верификации этого ключа
     * (меняется отпечаток).
     */
    DeviceKeyInfo publishDevice(String username, UUID deviceId, DeviceKeyUpsertRequest request);

    /**
     * Связка устройств самого пользователя.
     *
     * @throws org.your.gossips.gossipsapp.exception.KeyNotFoundException если у пользователя нет устройств с ключами
     */
    DeviceKeyBundle getOwnDevices(String username);

    /**
     * Связка устройств пользователя с флагами verified — верифицировал ли caller
     * именно этот отпечаток на каждом устройстве.
     *
     * @throws org.your.gossips.gossipsapp.exception.KeyNotFoundException если у пользователя нет устройств с ключами
     */
    DeviceKeyBundle getUserDevices(String caller, String username);

    /**
     * Отзыв устройства: отправители перестают печатать копии ключа под него.
     * Идемпотентно.
     */
    void revokeDevice(String username, UUID deviceId);

    /**
     * Сохраняет верификацию ключа устройства пользователя.
     *
     * @throws org.your.gossips.gossipsapp.exception.KeyNotFoundException если устройства не существует
     */
    VerificationInfo verify(String caller, String username, UUID deviceId, KeyVerifyRequest request);

    /**
     * Удаляет верификацию ключа устройства. Идемпотентно.
     */
    void unverify(String caller, String username, UUID deviceId);

    /**
     * Публикует пачку одноразовых prekeys устройства; возвращает остаток пула.
     *
     * @throws org.your.gossips.gossipsapp.exception.KeyNotFoundException если устройства не существует
     */
    PrekeyPublishResult publishPrekeys(String username, UUID deviceId, List<PrekeyInfo> prekeys);

    /**
     * X3DH-бандл устройства собеседника: identity/подписывающий ключи, подписанный
     * prekey и один одноразовый prekey (выданный и удалённый этим запросом;
     * null — пул пуст, X3DH без одноразового ключа).
     *
     * @throws org.your.gossips.gossipsapp.exception.KeyNotFoundException если устройства не существует
     */
    X3dhBundle getX3dhBundle(String username, UUID deviceId);
}
