package org.your.gossips.gossipsapp.adapter.in;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationCreateRequest;
import org.your.gossips.common.dto.ConversationGroupCreateRequest;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.ConversationRoleUpdateRequest;
import org.your.gossips.common.dto.InviteJoinRequest;
import org.your.gossips.common.dto.InviteRef;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessageRequest;
import org.your.gossips.common.dto.MessagesPage;
import org.your.gossips.gossipsapp.api.ConversationsApi;
import org.your.gossips.gossipsapp.service.ConversationService;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class ConversationsController implements ConversationsApi {

    private final ConversationService conversationService;

    @Override
    public ResponseEntity<Conversation> createConversation(String xUsername, ConversationCreateRequest conversationCreateRequest) {
        return ResponseEntity.ok(conversationService.create(xUsername, conversationCreateRequest.getUsername()));
    }

    @Override
    public ResponseEntity<Conversation> createGroupConversation(String xUsername,
                                                              ConversationGroupCreateRequest conversationGroupCreateRequest) {
        return ResponseEntity.ok(conversationService.createGroup(
                xUsername, conversationGroupCreateRequest.getUsernames(), conversationGroupCreateRequest.getTitle()));
    }

    @Override
    public ResponseEntity<List<ConversationMember>> getConversationMembers(String xUsername, UUID conversationId) {
        return ResponseEntity.ok(conversationService.getMembers(xUsername, conversationId));
    }

    @Override
    public ResponseEntity<Void> addConversationMember(String xUsername, UUID conversationId, String username) {
        conversationService.addMember(xUsername, conversationId, username);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> removeConversationMember(String xUsername, UUID conversationId, String username) {
        conversationService.removeMember(xUsername, conversationId, username);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> updateConversationMemberRole(String xUsername, UUID conversationId, String username,
                                                             ConversationRoleUpdateRequest conversationRoleUpdateRequest) {
        conversationService.changeRole(xUsername, conversationId, username, conversationRoleUpdateRequest.getRole().getValue());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<InviteRef> createInvite(String xUsername, UUID conversationId) {
        return ResponseEntity.status(org.springframework.http.HttpStatus.CREATED)
                .body(new InviteRef().code(conversationService.createInvite(xUsername, conversationId)));
    }

    @Override
    public ResponseEntity<Conversation> joinByInvite(String xUsername, InviteJoinRequest inviteJoinRequest) {
        return ResponseEntity.ok(conversationService.joinByInvite(xUsername, inviteJoinRequest.getCode()));
    }

    @Override
    public ResponseEntity<List<Conversation>> getConversations(String xUsername) {
        return ResponseEntity.ok(conversationService.findAll(xUsername));
    }

    @Override
    public ResponseEntity<MessagesPage> getConversationMessages(String xUsername, UUID conversationId, UUID beforeId, Integer limit) {
        return ResponseEntity.ok(conversationService.getMessages(xUsername, conversationId, beforeId, limit));
    }

    @Override
    public ResponseEntity<Message> sendConversationMessage(String xUsername, UUID conversationId, MessageRequest messageRequest) {
        return ResponseEntity.ok(conversationService.sendMessage(
                xUsername, conversationId, messageRequest.getContent(),
                Boolean.TRUE.equals(messageRequest.getEncrypted()), messageRequest.getReplyToId()));
    }

    @Override
    public ResponseEntity<Void> markConversationRead(String xUsername, UUID conversationId) {
        conversationService.markRead(xUsername, conversationId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> markConversationDelivered(String xUsername, UUID conversationId) {
        conversationService.markDelivered(xUsername, conversationId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> addReaction(String xUsername, UUID conversationId, UUID id, String emoji) {
        conversationService.addReaction(xUsername, conversationId, id, emoji);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> removeReaction(String xUsername, UUID conversationId, UUID id, String emoji) {
        conversationService.removeReaction(xUsername, conversationId, id, emoji);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Message> editMessage(String xUsername, UUID conversationId, UUID id, MessageRequest messageRequest) {
        return ResponseEntity.ok(conversationService.editMessage(
                xUsername, conversationId, id, messageRequest.getContent(), messageRequest.getEncrypted()));
    }

    @Override
    public ResponseEntity<Void> deleteMessage(String xUsername, UUID conversationId, UUID id) {
        conversationService.deleteMessage(xUsername, conversationId, id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> signalTyping(String xUsername, UUID conversationId) {
        conversationService.signalTyping(xUsername, conversationId);
        return ResponseEntity.noContent().build();
    }
}
