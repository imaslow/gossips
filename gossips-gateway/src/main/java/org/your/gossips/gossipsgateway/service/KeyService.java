package org.your.gossips.gossipsgateway.service;

import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyPublishRequest;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;

import java.util.UUID;

/**
 * Директория E2E-ключей устройств: проксирование в app-сервис от имени аутентифицированного пользователя.
 */
public interface KeyService {

    DeviceKeyInfo publishDevice(String username, UUID deviceId, DeviceKeyUpsertRequest request);

    DeviceKeyBundle getOwnDevices(String username);

    DeviceKeyBundle getUserDevices(String caller, String username);

    void revokeDevice(String username, UUID deviceId);

    VerificationInfo verify(String caller, String username, UUID deviceId, KeyVerifyRequest request);

    void unverify(String caller, String username, UUID deviceId);

    PrekeyPublishResult publishPrekeys(String username, UUID deviceId, PrekeyPublishRequest request);

    X3dhBundle getX3dhBundle(String caller, String username, UUID deviceId);
}
