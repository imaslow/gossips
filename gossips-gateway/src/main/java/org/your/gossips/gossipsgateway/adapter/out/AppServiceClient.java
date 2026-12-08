package org.your.gossips.gossipsgateway.adapter.out;

import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.ResourceAccessException;
import org.your.gossips.common.ApiHeaders;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.dto.AttachmentRef;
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
import org.your.gossips.common.dto.Profile;
import org.your.gossips.common.dto.ProfileUpdateRequest;
import org.your.gossips.common.dto.DeviceKeyBundle;
import org.your.gossips.common.dto.DeviceKeyInfo;
import org.your.gossips.common.dto.DeviceKeyUpsertRequest;
import org.your.gossips.common.dto.VerificationInfo;
import org.your.gossips.common.dto.InviteJoinRequest;
import org.your.gossips.common.dto.InviteRef;
import org.your.gossips.common.dto.KeyVerifyRequest;
import org.your.gossips.common.dto.PrekeyPublishRequest;
import org.your.gossips.common.dto.PrekeyPublishResult;
import org.your.gossips.common.dto.X3dhBundle;
import org.your.gossips.gossipsgateway.adapter.out.DownloadedAttachment;
import org.your.gossips.gossipsgateway.common.exception.ServiceUnavailableException;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

@Component
@RequiredArgsConstructor
public class AppServiceClient {

    private final RestClient appRestClient;

    public Profile getProfile(String username) {
        return execute(() -> appRestClient.get()
                .uri(ApiPaths.Profiles.ME)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(Profile.class));
    }

    public Profile updateProfile(String username, ProfileUpdateRequest request) {
        return execute(() -> appRestClient.put()
                .uri(ApiPaths.Profiles.ME)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(Profile.class));
    }

    public void uploadAvatar(String username, String fileName, String mimeType, byte[] body) {
        execute(() -> {
            // ByteArrayResource с именем — одна multipart-часть "file";
            // filename пробрасывается в Content-Disposition части
            ByteArrayResource filePart = new ByteArrayResource(body) {
                @Override
                public String getFilename() {
                    return fileName;
                }
            };
            MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
            form.add(ApiPaths.Attachments.MULTIPART_PART, filePart);
            return appRestClient.put()
                    .uri(ApiPaths.Profiles.AVATAR_ME)
                    .header(ApiHeaders.X_USERNAME, username)
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(form)
                    .retrieve()
                    .toBodilessEntity();
        });
    }

    public void deleteAvatar(String username) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Profiles.AVATAR_ME)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public DownloadedAttachment downloadAvatar(String username, String avatarOwner) {
        return execute(() -> {
            ResponseEntity<byte[]> response = appRestClient.get()
                    .uri(ApiPaths.Profiles.AVATAR, avatarOwner)
                    .header(ApiHeaders.X_USERNAME, username)
                    .retrieve()
                    .toEntity(byte[].class);
            HttpHeaders headers = response.getHeaders();
            String mimeType = headers.getFirst(ApiPaths.AttachmentHeaders.MIME_TYPE);
            byte[] body = response.getBody() == null ? new byte[0] : response.getBody();
            return new DownloadedAttachment(
                    avatarOwner,
                    mimeType == null ? ApiPaths.Attachments.DEFAULT_MIME_TYPE : mimeType,
                    body.length,
                    body);
        });
    }

    public Conversation createConversation(String username, ConversationCreateRequest request) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.BASE)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(Conversation.class));
    }

    public Conversation createGroupConversation(String username, ConversationGroupCreateRequest request) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.GROUP)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(Conversation.class));
    }

    public List<Conversation> getConversations(String username) {
        return execute(() -> {
            Conversation[] conversations = appRestClient.get()
                    .uri(ApiPaths.Conversations.BASE)
                    .header(ApiHeaders.X_USERNAME, username)
                    .retrieve()
                    .body(Conversation[].class);
            return conversations == null ? List.of() : Arrays.asList(conversations);
        });
    }

    public List<ConversationMember> getConversationMembers(String username, UUID conversationId) {
        return execute(() -> {
            ConversationMember[] members = appRestClient.get()
                    .uri(ApiPaths.Conversations.MEMBERS, conversationId)
                    .header(ApiHeaders.X_USERNAME, username)
                    .retrieve()
                    .body(ConversationMember[].class);
            return members == null ? List.of() : Arrays.asList(members);
        });
    }

    public MessagesPage getConversationMessages(String username, UUID conversationId, UUID beforeId, Integer limit) {
        return execute(() -> appRestClient.get()
                .uri(uriBuilder -> {
                    var builder = uriBuilder.path(ApiPaths.Conversations.MESSAGES);
                    if (beforeId != null) {
                        builder = builder.queryParam("beforeId", beforeId);
                    }
                    if (limit != null) {
                        builder = builder.queryParam("limit", limit);
                    }
                    return builder.build(conversationId);
                })
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(MessagesPage.class));
    }

    public Message sendConversationMessage(String username, UUID conversationId, MessageRequest messageRequest) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.MESSAGES, conversationId)
                .header(ApiHeaders.X_USERNAME, username)
                .body(messageRequest)
                .retrieve()
                .body(Message.class));
    }

    public AttachmentRef uploadAttachment(String username, UUID conversationId, String fileName, String mimeType,
                                          byte[] body) {
        return execute(() -> {
            // ByteArrayResource с именем — одна multipart-часть "file";
            // filename пробрасывается в Content-Disposition части
            ByteArrayResource filePart = new ByteArrayResource(body) {
                @Override
                public String getFilename() {
                    return fileName;
                }
            };
            MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
            form.add(ApiPaths.Attachments.MULTIPART_PART, filePart);
            return appRestClient.post()
                    .uri(ApiPaths.Conversations.ATTACHMENTS, conversationId)
                    .header(ApiHeaders.X_USERNAME, username)
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(form)
                    .retrieve()
                    .body(AttachmentRef.class);
        });
    }

    public DownloadedAttachment downloadAttachment(String username, UUID conversationId, UUID attachmentId) {
        return execute(() -> {
            ResponseEntity<byte[]> response = appRestClient.get()
                    .uri(ApiPaths.Conversations.ATTACHMENT, conversationId, attachmentId)
                    .header(ApiHeaders.X_USERNAME, username)
                    .retrieve()
                    .toEntity(byte[].class);
            HttpHeaders headers = response.getHeaders();
            String fileName = headers.getFirst(ApiPaths.AttachmentHeaders.FILE_NAME);
            String mimeType = headers.getFirst(ApiPaths.AttachmentHeaders.MIME_TYPE);
            long size = parseSize(headers.getFirst(ApiPaths.AttachmentHeaders.FILE_SIZE));
            byte[] body = response.getBody() == null ? new byte[0] : response.getBody();
            return new DownloadedAttachment(
                    fileName == null ? ApiPaths.Attachments.DEFAULT_FILE_NAME : fileName,
                    mimeType == null ? ApiPaths.Attachments.DEFAULT_MIME_TYPE : mimeType,
                    size >= 0 ? size : body.length,
                    body);
        });
    }

    private long parseSize(String raw) {
        try {
            return raw == null ? -1 : Long.parseLong(raw);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    public List<Contact> getContacts(String username) {
        return execute(() -> {
            Contact[] contacts = appRestClient.get()
                    .uri(ApiPaths.Contacts.BASE)
                    .header(ApiHeaders.X_USERNAME, username)
                    .retrieve()
                    .body(Contact[].class);
            return contacts == null ? List.of() : Arrays.asList(contacts);
        });
    }

    public Contact addContact(String username, ContactAddRequest request) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Contacts.BASE)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(Contact.class));
    }

    public void removeContact(String username, String contactUsername) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Contacts.BY_USERNAME, contactUsername)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void markConversationRead(String username, UUID conversationId) {
        execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.READ, conversationId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void markConversationDelivered(String username, UUID conversationId) {
        execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.DELIVERED, conversationId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void addReaction(String username, UUID conversationId, UUID messageId, String emoji) {
        execute(() -> appRestClient.put()
                .uri(ApiPaths.Conversations.REACTION, conversationId, messageId, emoji)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void removeReaction(String username, UUID conversationId, UUID messageId, String emoji) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Conversations.REACTION, conversationId, messageId, emoji)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public Message editMessage(String username, UUID conversationId, UUID messageId, MessageRequest request) {
        return execute(() -> appRestClient.patch()
                .uri(ApiPaths.Conversations.MESSAGE, conversationId, messageId)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(Message.class));
    }

    public void deleteMessage(String username, UUID conversationId, UUID messageId) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Conversations.MESSAGE, conversationId, messageId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void addConversationMember(String username, UUID conversationId, String targetUsername) {
        execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.MEMBER, conversationId, targetUsername)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void removeConversationMember(String username, UUID conversationId, String targetUsername) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Conversations.MEMBER, conversationId, targetUsername)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public void updateConversationMemberRole(String username, UUID conversationId, String targetUsername,
                                             ConversationRoleUpdateRequest request) {
        execute(() -> appRestClient.put()
                .uri(ApiPaths.Conversations.MEMBER_ROLE, conversationId, targetUsername)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .toBodilessEntity());
    }

    public void signalTyping(String username, UUID conversationId) {
        execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.TYPING, conversationId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public InviteRef createInvite(String username, UUID conversationId) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.INVITES, conversationId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(InviteRef.class));
    }

    public Conversation joinByInvite(String username, String code) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Conversations.JOIN)
                .header(ApiHeaders.X_USERNAME, username)
                .body(new InviteJoinRequest().code(code))
                .retrieve()
                .body(Conversation.class));
    }

    public DeviceKeyInfo publishDeviceKey(String username, UUID deviceId, DeviceKeyUpsertRequest request) {
        return execute(() -> appRestClient.put()
                .uri(ApiPaths.Keys.MY_DEVICE, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(DeviceKeyInfo.class));
    }

    public DeviceKeyBundle getOwnDevices(String username) {
        return execute(() -> appRestClient.get()
                .uri(ApiPaths.Keys.ME)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(DeviceKeyBundle.class));
    }

    public DeviceKeyBundle getUserDeviceBundle(String username, String keyOwner) {
        return execute(() -> appRestClient.get()
                .uri(ApiPaths.Keys.USER, keyOwner)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(DeviceKeyBundle.class));
    }

    public void revokeDevice(String username, UUID deviceId) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Keys.MY_DEVICE, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public VerificationInfo verifyDeviceKey(
            String username, String keyOwner, UUID deviceId, KeyVerifyRequest request) {
        return execute(() -> appRestClient.put()
                .uri(ApiPaths.Keys.DEVICE_VERIFY, keyOwner, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(VerificationInfo.class));
    }

    public void unverifyDeviceKey(String username, String keyOwner, UUID deviceId) {
        execute(() -> appRestClient.delete()
                .uri(ApiPaths.Keys.DEVICE_VERIFY, keyOwner, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .toBodilessEntity());
    }

    public PrekeyPublishResult publishPrekeys(String username, UUID deviceId, PrekeyPublishRequest request) {
        return execute(() -> appRestClient.post()
                .uri(ApiPaths.Keys.MY_DEVICE_PREKEYS, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .body(request)
                .retrieve()
                .body(PrekeyPublishResult.class));
    }

    public X3dhBundle getX3dhBundle(String username, String keyOwner, UUID deviceId) {
        return execute(() -> appRestClient.get()
                .uri(ApiPaths.Keys.DEVICE_X3DH, keyOwner, deviceId)
                .header(ApiHeaders.X_USERNAME, username)
                .retrieve()
                .body(X3dhBundle.class));
    }

    /**
     * Обёртка вызова к app: сбой соединения (сервис лежит) — 503 SERVICE_UNAVAILABLE,
     * HTTP-ошибки downstream пробрасываются как есть.
     */
    private <T> T execute(Supplier<T> call) {
        try {
            return call.get();
        } catch (ResourceAccessException e) {
            // Только сбой сети — 503. HTTP-ошибки downstream (4xx/5xx)
            // пробрасываются наверх и маппятся GlobalExceptionHandler'ом gateway.
            throw new ServiceUnavailableException("app", e);
        }
    }
}
