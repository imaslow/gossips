package org.your.gossips.gossipsgateway.adapter.in;

import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.dto.AttachmentRef;
import org.your.gossips.common.dto.AuthResponse;
import org.your.gossips.common.dto.Contact;
import org.your.gossips.common.dto.ContactAddRequest;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationCreateRequest;
import org.your.gossips.common.dto.ConversationGroupCreateRequest;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.ConversationRoleUpdateRequest;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessageRequest;
import org.your.gossips.common.dto.MessagesPage;
import org.your.gossips.common.dto.PasswordChangeRequest;
import org.your.gossips.common.dto.Profile;
import org.your.gossips.common.dto.ProfileUpdateRequest;
import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.RefreshTokenRequest;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.InviteJoinRequest;
import org.your.gossips.common.dto.InviteRef;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyPublishRequest;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.common.dto.UserCredentials;
import org.your.gossips.gossipsgateway.adapter.out.DownloadedAttachment;
import org.your.gossips.gossipsgateway.api.GatewayAuthApi;
import org.your.gossips.gossipsgateway.service.AccessService;
import org.your.gossips.gossipsgateway.service.AttachmentService;
import org.your.gossips.gossipsgateway.service.AuthService;
import org.your.gossips.gossipsgateway.service.ContactService;
import org.your.gossips.gossipsgateway.service.ConversationService;
import org.your.gossips.gossipsgateway.service.KeyService;
import org.your.gossips.gossipsgateway.service.ProfileService;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

/**
 * Точка входа gateway. JWT-гейт и вся логика — в {@link AccessService} и доменных сервисах,
 * здесь только снятие identity с токена и делегирование.
 */
@RestController
@RequiredArgsConstructor
public class GatewayController implements GatewayAuthApi {

    private final AccessService accessService;
    private final AuthService authService;
    private final ConversationService conversationService;
    private final AttachmentService attachmentService;
    private final ContactService contactService;
    private final KeyService keyService;
    private final ProfileService profileService;

    @Override
    public ResponseEntity<AuthResponse> gatewayRegister(UserCredentials userCredentials) {
        return ResponseEntity.ok(authService.register(userCredentials));
    }

    @Override
    public ResponseEntity<AuthResponse> gatewayLogin(UserCredentials userCredentials) {
        return ResponseEntity.ok(authService.login(userCredentials));
    }

    @Override
    public ResponseEntity<AuthResponse> gatewayRefresh(RefreshTokenRequest refreshTokenRequest) {
        return ResponseEntity.ok(authService.refresh(refreshTokenRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayLogout(RefreshTokenRequest refreshTokenRequest) {
        authService.logout(refreshTokenRequest);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayChangePassword(
            PasswordChangeRequest passwordChangeRequest, String authorization) {
        authService.changePassword(accessService.requireUsername(authorization), passwordChangeRequest);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Conversation> gatewayCreateConversation(ConversationCreateRequest conversationCreateRequest,
                                                                String authorization) {
        return ResponseEntity.ok(conversationService.create(
                accessService.requireUsername(authorization), conversationCreateRequest));
    }

    @Override
    public ResponseEntity<Conversation> gatewayCreateGroupConversation(ConversationGroupCreateRequest conversationGroupCreateRequest,
                                                                       String authorization) {
        return ResponseEntity.ok(conversationService.createGroup(
                accessService.requireUsername(authorization), conversationGroupCreateRequest));
    }

    @Override
    public ResponseEntity<List<Conversation>> gatewayGetConversations(String authorization) {
        return ResponseEntity.ok(conversationService.findAll(accessService.requireUsername(authorization)));
    }

    @Override
    public ResponseEntity<List<ConversationMember>> gatewayGetConversationMembers(UUID conversationId, String authorization) {
        return ResponseEntity.ok(conversationService.getMembers(
                accessService.requireUsername(authorization), conversationId));
    }

    @Override
    public ResponseEntity<MessagesPage> gatewayGetConversationMessages(UUID conversationId, String authorization,
                                                                       UUID beforeId, Integer limit) {
        return ResponseEntity.ok(conversationService.getMessages(
                accessService.requireUsername(authorization), conversationId, beforeId, limit));
    }

    @Override
    public ResponseEntity<Message> gatewaySendConversationMessage(UUID conversationId, MessageRequest messageRequest,
                                                                String authorization) {
        return ResponseEntity.ok(conversationService.sendMessage(
                accessService.requireUsername(authorization), conversationId, messageRequest));
    }

    @Override
    public ResponseEntity<AttachmentRef> gatewayUploadAttachment(UUID conversationId, MultipartFile file,
                                                                 String authorization) {
        try {
            String originalName = file.getOriginalFilename();
            String fileName = originalName == null || originalName.isBlank()
                    ? ApiPaths.Attachments.DEFAULT_FILE_NAME
                    : originalName;
            String contentType = file.getContentType();
            String mimeType = contentType == null || contentType.isBlank()
                    ? ApiPaths.Attachments.DEFAULT_MIME_TYPE
                    : contentType;
            return ResponseEntity.ok(attachmentService.upload(
                    accessService.requireUsername(authorization), conversationId, fileName, mimeType, file.getBytes()));
        } catch (IOException e) {
            throw new IllegalArgumentException(ApiPaths.Attachments.UPLOAD_READ_ERROR);
        }
    }

    @Override
    public ResponseEntity<Resource> gatewayDownloadAttachment(UUID conversationId, UUID attachmentId,
                                                              String authorization) {
        DownloadedAttachment attachment = attachmentService.download(
                accessService.requireUsername(authorization), conversationId, attachmentId);
        String encodedName = URLEncoder.encode(attachment.fileName(), StandardCharsets.UTF_8).replace("+", "%20");
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(attachment.body().length)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encodedName)
                .header(ApiPaths.AttachmentHeaders.FILE_NAME, attachment.fileName())
                .header(ApiPaths.AttachmentHeaders.MIME_TYPE, attachment.mimeType())
                .header(ApiPaths.AttachmentHeaders.FILE_SIZE, String.valueOf(attachment.size()))
                .body(new ByteArrayResource(attachment.body()));
    }

    @Override
    public ResponseEntity<Void> gatewayMarkConversationRead(UUID conversationId, String authorization) {
        conversationService.markRead(accessService.requireUsername(authorization), conversationId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayMarkConversationDelivered(UUID conversationId, String authorization) {
        conversationService.markDelivered(accessService.requireUsername(authorization), conversationId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayAddReaction(UUID conversationId, UUID id, String emoji, String authorization) {
        conversationService.addReaction(accessService.requireUsername(authorization), conversationId, id, emoji);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayRemoveReaction(UUID conversationId, UUID id, String emoji, String authorization) {
        conversationService.removeReaction(accessService.requireUsername(authorization), conversationId, id, emoji);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Message> gatewayEditMessage(UUID conversationId, UUID id, MessageRequest messageRequest,
                                                      String authorization) {
        return ResponseEntity.ok(conversationService.editMessage(
                accessService.requireUsername(authorization), conversationId, id, messageRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayDeleteMessage(UUID conversationId, UUID id, String authorization) {
        conversationService.deleteMessage(accessService.requireUsername(authorization), conversationId, id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewaySignalTyping(UUID conversationId, String authorization) {
        conversationService.signalTyping(accessService.requireUsername(authorization), conversationId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<InviteRef> gatewayCreateInvite(UUID conversationId, String authorization) {
        return ResponseEntity.status(org.springframework.http.HttpStatus.CREATED)
                .body(conversationService.createInvite(accessService.requireUsername(authorization), conversationId));
    }

    @Override
    public ResponseEntity<Conversation> gatewayJoinByInvite(InviteJoinRequest inviteJoinRequest,
                                                            String authorization) {
        return ResponseEntity.ok(conversationService.joinByInvite(
                accessService.requireUsername(authorization), inviteJoinRequest.getCode()));
    }

    @Override
    public ResponseEntity<Void> gatewayAddConversationMember(UUID conversationId, String username, String authorization) {
        conversationService.addMember(accessService.requireUsername(authorization), conversationId, username);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayRemoveConversationMember(UUID conversationId, String username, String authorization) {
        conversationService.removeMember(accessService.requireUsername(authorization), conversationId, username);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayUpdateConversationMemberRole(UUID conversationId, String username,
                                                                    ConversationRoleUpdateRequest conversationRoleUpdateRequest,
                                                                    String authorization) {
        conversationService.changeRole(accessService.requireUsername(authorization), conversationId, username,
                conversationRoleUpdateRequest);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<DeviceKeyBundle> gatewayGetMyDevices(String authorization) {
        return ResponseEntity.ok(keyService.getOwnDevices(accessService.requireUsername(authorization)));
    }

    @Override
    public ResponseEntity<DeviceKeyInfo> gatewayPublishMyDeviceKey(
            UUID deviceId, DeviceKeyUpsertRequest deviceKeyUpsertRequest, String authorization) {
        return ResponseEntity.ok(keyService.publishDevice(
                accessService.requireUsername(authorization), deviceId, deviceKeyUpsertRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayRevokeMyDevice(UUID deviceId, String authorization) {
        keyService.revokeDevice(accessService.requireUsername(authorization), deviceId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<DeviceKeyBundle> gatewayGetUserKeyBundle(String username, String authorization) {
        return ResponseEntity.ok(keyService.getUserDevices(
                accessService.requireUsername(authorization), username));
    }

    @Override
    public ResponseEntity<VerificationInfo> gatewayVerifyUserDeviceKey(
            String username, UUID deviceId, KeyVerifyRequest keyVerifyRequest, String authorization) {
        return ResponseEntity.ok(keyService.verify(
                accessService.requireUsername(authorization), username, deviceId, keyVerifyRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayUnverifyUserDeviceKey(String username, UUID deviceId, String authorization) {
        keyService.unverify(accessService.requireUsername(authorization), username, deviceId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<PrekeyPublishResult> gatewayPublishMyPrekeys(
            UUID deviceId, PrekeyPublishRequest prekeyPublishRequest, String authorization) {
        return ResponseEntity.ok(keyService.publishPrekeys(
                accessService.requireUsername(authorization), deviceId, prekeyPublishRequest));
    }

    @Override
    public ResponseEntity<X3dhBundle> gatewayGetX3dhBundle(String username, UUID deviceId, String authorization) {
        return ResponseEntity.ok(keyService.getX3dhBundle(
                accessService.requireUsername(authorization), username, deviceId));
    }

    @Override
    public ResponseEntity<List<Contact>> gatewayGetContacts(String authorization) {
        return ResponseEntity.ok(contactService.findAll(accessService.requireUsername(authorization)));
    }

    @Override
    public ResponseEntity<Contact> gatewayAddContact(ContactAddRequest contactAddRequest, String authorization) {
        return ResponseEntity.ok(contactService.add(
                accessService.requireUsername(authorization), contactAddRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayRemoveContact(String username, String authorization) {
        contactService.remove(accessService.requireUsername(authorization), username);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Profile> gatewayGetMyProfile(String authorization) {
        return ResponseEntity.ok(profileService.get(accessService.requireUsername(authorization)));
    }

    @Override
    public ResponseEntity<Profile> gatewayUpdateMyProfile(ProfileUpdateRequest profileUpdateRequest,
                                                          String authorization) {
        return ResponseEntity.ok(profileService.update(
                accessService.requireUsername(authorization), profileUpdateRequest));
    }

    @Override
    public ResponseEntity<Void> gatewayUploadMyAvatar(MultipartFile file, String authorization) {
        String username = accessService.requireUsername(authorization);
        try {
            String originalName = file.getOriginalFilename();
            String fileName = originalName == null || originalName.isBlank()
                    ? ApiPaths.Attachments.DEFAULT_FILE_NAME
                    : originalName;
            String contentType = file.getContentType();
            profileService.uploadAvatar(username, fileName,
                    contentType == null || contentType.isBlank()
                            ? ApiPaths.Attachments.DEFAULT_MIME_TYPE
                            : contentType,
                    file.getBytes());
        } catch (IOException e) {
            throw new IllegalArgumentException(ApiPaths.Attachments.UPLOAD_READ_ERROR);
        }
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> gatewayDeleteMyAvatar(String authorization) {
        profileService.deleteAvatar(accessService.requireUsername(authorization));
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Resource> gatewayDownloadAvatar(String username, String authorization) {
        DownloadedAttachment avatar = profileService.downloadAvatar(
                accessService.requireUsername(authorization), username);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(avatar.size())
                .header(ApiPaths.AttachmentHeaders.MIME_TYPE, avatar.mimeType())
                .body(new ByteArrayResource(avatar.body()));
    }
}
