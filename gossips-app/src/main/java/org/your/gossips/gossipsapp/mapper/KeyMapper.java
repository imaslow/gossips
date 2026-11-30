package org.your.gossips.gossipsapp.mapper;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.gossipsapp.adapter.out.model.StoredDevice;
import org.your.gossips.gossipsapp.adapter.out.model.StoredKeyVerification;

@Mapper(componentModel = "spring")
public interface KeyMapper {

    /**
     * Базовый маппинг ключа устройства; поле verified выставляет сервис
     * (зависит от того, кто запрашивает).
     */
    DeviceKeyInfo toDto(StoredDevice device);

    @Mapping(source = "verifiedUsername", target = "username")
    VerificationInfo toDto(StoredKeyVerification verification);
}
