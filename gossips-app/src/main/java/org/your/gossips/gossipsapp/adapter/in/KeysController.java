package org.your.gossips.gossipsapp.adapter.in;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyPublishRequest;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsapp.api.KeysApi;
import org.your.gossips.gossipsapp.service.KeyService;

import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class KeysController implements KeysApi {

    private final KeyService keyService;

    @Override
    public ResponseEntity<DeviceKeyBundle> getMyDevices(String xUsername) {
        return ResponseEntity.ok(keyService.getOwnDevices(xUsername));
    }

    @Override
    public ResponseEntity<DeviceKeyInfo> publishMyDeviceKey(
            String xUsername, UUID deviceId, DeviceKeyUpsertRequest deviceKeyUpsertRequest) {
        return ResponseEntity.ok(keyService.publishDevice(xUsername, deviceId, deviceKeyUpsertRequest));
    }

    @Override
    public ResponseEntity<Void> revokeMyDevice(String xUsername, UUID deviceId) {
        keyService.revokeDevice(xUsername, deviceId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<DeviceKeyBundle> getUserKeyBundle(String xUsername, String username) {
        return ResponseEntity.ok(keyService.getUserDevices(xUsername, username));
    }

    @Override
    public ResponseEntity<VerificationInfo> verifyUserDeviceKey(
            String xUsername, String username, UUID deviceId, KeyVerifyRequest keyVerifyRequest) {
        return ResponseEntity.ok(keyService.verify(xUsername, username, deviceId, keyVerifyRequest));
    }

    @Override
    public ResponseEntity<Void> unverifyUserDeviceKey(String xUsername, String username, UUID deviceId) {
        keyService.unverify(xUsername, username, deviceId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<PrekeyPublishResult> publishMyPrekeys(
            String xUsername, UUID deviceId, PrekeyPublishRequest prekeyPublishRequest) {
        return ResponseEntity.ok(
                keyService.publishPrekeys(xUsername, deviceId, prekeyPublishRequest.getPrekeys()));
    }

    @Override
    public ResponseEntity<X3dhBundle> getX3dhBundle(String xUsername, String username, UUID deviceId) {
        return ResponseEntity.ok(keyService.getX3dhBundle(username, deviceId));
    }
}
