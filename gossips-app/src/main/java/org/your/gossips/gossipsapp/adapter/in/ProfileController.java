package org.your.gossips.gossipsapp.adapter.in;

import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.dto.Profile;
import org.your.gossips.common.dto.ProfileUpdateRequest;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAvatar;
import org.your.gossips.gossipsapp.api.ProfilesApi;
import org.your.gossips.gossipsapp.exception.AvatarNotFoundException;
import org.your.gossips.gossipsapp.service.AvatarService;
import org.your.gossips.gossipsapp.service.ProfileService;

import java.io.IOException;

@RestController
@RequiredArgsConstructor
public class ProfileController implements ProfilesApi {

    private final ProfileService profileService;
    private final AvatarService avatarService;

    @Override
    public ResponseEntity<Profile> getMyProfile(String xUsername) {
        return ResponseEntity.ok(profileService.get(xUsername));
    }

    @Override
    public ResponseEntity<Profile> updateMyProfile(String xUsername, ProfileUpdateRequest profileUpdateRequest) {
        return ResponseEntity.ok(profileService.update(xUsername, profileUpdateRequest));
    }

    @Override
    public ResponseEntity<Void> uploadMyAvatar(String xUsername, MultipartFile file) {
        try {
            avatarService.save(xUsername, file.getContentType(), file.getBytes());
        } catch (IOException e) {
            throw new IllegalArgumentException(ApiPaths.Attachments.UPLOAD_READ_ERROR);
        }
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> deleteMyAvatar(String xUsername) {
        avatarService.delete(xUsername);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Resource> downloadAvatar(String xUsername, String username) {
        StoredAvatar avatar = avatarService.find(username)
                .orElseThrow(() -> new AvatarNotFoundException(username));
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(avatar.byteSize())
                .header(ApiPaths.AttachmentHeaders.MIME_TYPE, avatar.mimeType())
                .body(new ByteArrayResource(avatar.data()));
    }
}
