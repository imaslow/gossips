package org.your.gossips.gossipsapp.mapper;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.OneTimePrekey;
import org.your.gossips.common.dto.PrekeyInfo;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;
import org.your.gossips.gossipsapp.adapter.out.model.StoredPrekey;

@Mapper(componentModel = "spring")
public interface KeyMapper {

    /**
     * Базовый маппинг ключа устройства; поле verified выставляет сервис
     * (зависит от того, кто запрашивает).
     */
    DeviceKeyInfo toDto(StoredDevice device);

    @Mapping(source = "verifiedUsername", target = "username")
    VerificationInfo toDto(StoredKeyVerification verification);

    @Mapping(source = "keyId", target = "keyId")
    PrekeyInfo toDto(StoredPrekey prekey);

    /** Одноразовый prekey в составе X3DH-бандла (та же пара полей, другой DTO). */
    @Mapping(source = "keyId", target = "keyId")
    OneTimePrekey toOneTimePrekey(StoredPrekey prekey);

    /**
     * X3DH-бандл устройства; одноразовый prekey сервис выставляет отдельно
     * (выдаётся и удаляется своим запросом), signedPrekey тоже — собирается
     * вручную, чтобы null-колонки не превращались в объект с null-полями.
     */
    @Mapping(target = "oneTimePrekey", ignore = true)
    @Mapping(target = "signedPrekey", ignore = true)
    @Mapping(target = "identityKey", source = "publicKey")
    @Mapping(target = "signingKey", source = "signingPublicKey")
    X3dhBundle toX3dhBundle(StoredDevice device);
}
