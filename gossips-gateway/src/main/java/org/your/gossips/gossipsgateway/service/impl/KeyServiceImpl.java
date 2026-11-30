package org.your.gossips.gossipsgateway.service.impl;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyPublishRequest;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsgateway.adapter.out.AppServiceClient;
import org.your.gossips.gossipsgateway.service.KeyService;

import java.util.UUID;

@Service
@RequiredArgsConstructor
public class KeyServiceImpl implements KeyService {

    private final AppServiceClient appClient;

    @Override
    public DeviceKeyInfo publishDevice(String username, UUID deviceId, DeviceKeyUpsertRequest request) {
        return appClient.publishDeviceKey(username, deviceId, request);
    }

    @Override
    public DeviceKeyBundle getOwnDevices(String username) {
        return appClient.getOwnDevices(username);
    }

    @Override
    public DeviceKeyBundle getUserDevices(String caller, String username) {
        return appClient.getUserDeviceBundle(caller, username);
    }

    @Override
    public void revokeDevice(String username, UUID deviceId) {
        appClient.revokeDevice(username, deviceId);
    }

    @Override
    public VerificationInfo verify(String caller, String username, UUID deviceId, KeyVerifyRequest request) {
        return appClient.verifyDeviceKey(caller, username, deviceId, request);
    }

    @Override
    public void unverify(String caller, String username, UUID deviceId) {
        appClient.unverifyDeviceKey(caller, username, deviceId);
    }

    @Override
    public PrekeyPublishResult publishPrekeys(String username, UUID deviceId, PrekeyPublishRequest request) {
        return appClient.publishPrekeys(username, deviceId, request);
    }

    @Override
    public X3dhBundle getX3dhBundle(String caller, String username, UUID deviceId) {
        return appClient.getX3dhBundle(caller, username, deviceId);
    }
}
