package org.your.gossips.gossipsapp.adapter.realtime;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.your.gossips.common.dto.Message;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Реализация realtime-доставки через WebSocket.
 * Envelope собирается вручную: в модуле нет jackson-jsr310,
 * OffsetDateTime сериализуем строкой (ISO-8601, тот же формат, что у API).
 * Контракт конверта — {@link WsEvents}, тот же набор полей ждёт клиент gossips-web.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class WebSocketPushNotifier implements PushNotifier {

    private final WebSocketSessionRegistry registry;

    @Override
    public void pushMessage(String username, UUID conversationId, Message message) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.NEW_MESSAGE);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.MESSAGE, toPayload(message));
        log.debug("WS → '{}': NEW_MESSAGE (conv {})", username, conversationId);
        registry.sendToUser(username, envelope);
    }

    @Override
    public void pushConversationUpdated(String username, UUID conversationId) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.CONVERSATION_UPDATED);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        log.debug("WS → '{}': CONVERSATION_UPDATED (conv {})", username, conversationId);
        registry.sendToUser(username, envelope);
    }

    @Override
    public void pushTyping(String toUsername, UUID conversationId, String typingUsername) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.TYPING);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.USERNAME, typingUsername);
        log.debug("WS → '{}': TYPING (conv {}, от '{}')", toUsername, conversationId, typingUsername);
        registry.sendToUser(toUsername, envelope);
    }

    @Override
    public void pushRead(String toUsername, UUID conversationId, String readUsername) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.MESSAGES_READ);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.USERNAME, readUsername);
        log.debug("WS → '{}': MESSAGES_READ (conv {}, прочитано '{}')", toUsername, conversationId, readUsername);
        registry.sendToUser(toUsername, envelope);
    }

    @Override
    public void pushDelivered(String toUsername, UUID conversationId, String deliveredUsername) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.MESSAGES_DELIVERED);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.USERNAME, deliveredUsername);
        log.debug("WS → '{}': MESSAGES_DELIVERED (conv {}, доставлено '{}')", toUsername, conversationId, deliveredUsername);
        registry.sendToUser(toUsername, envelope);
    }

    @Override
    public void pushReactionAdded(String toUsername, UUID conversationId, UUID messageId,
                                  String reactorUsername, String emoji) {
        pushReaction(toUsername, conversationId, messageId, reactorUsername, emoji, WsEvents.Types.REACTION_ADDED);
    }

    @Override
    public void pushReactionRemoved(String toUsername, UUID conversationId, UUID messageId,
                                    String reactorUsername, String emoji) {
        pushReaction(toUsername, conversationId, messageId, reactorUsername, emoji, WsEvents.Types.REACTION_REMOVED);
    }

    @Override
    public void pushMessageEdited(String toUsername, UUID conversationId, UUID messageId,
                                  String content, boolean encrypted) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.MESSAGE_EDITED);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.MESSAGE_ID, messageId.toString());
        envelope.put(WsEvents.Fields.CONTENT, content);
        envelope.put(WsEvents.Fields.ENCRYPTED, encrypted);
        log.debug("WS → '{}': MESSAGE_EDITED (conv {}, сообщение {})", toUsername, conversationId, messageId);
        registry.sendToUser(toUsername, envelope);
    }

    @Override
    public void pushMessageDeleted(String toUsername, UUID conversationId, UUID messageId) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.MESSAGE_DELETED);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.MESSAGE_ID, messageId.toString());
        log.debug("WS → '{}': MESSAGE_DELETED (conv {}, сообщение {})", toUsername, conversationId, messageId);
        registry.sendToUser(toUsername, envelope);
    }

    @Override
    public void pushMembersChanged(String toUsername, UUID conversationId) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, WsEvents.Types.MEMBERS_CHANGED);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        log.debug("WS → '{}': MEMBERS_CHANGED (conv {})", toUsername, conversationId);
        registry.sendToUser(toUsername, envelope);
    }

    /** Общий конверт реакций: REACTION_ADDED/REACTION_REMOVED с messageId/emoji/username. */
    private void pushReaction(String toUsername, UUID conversationId, UUID messageId,
                              String reactorUsername, String emoji, String type) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put(WsEvents.Fields.TYPE, type);
        envelope.put(WsEvents.Fields.CONVERSATION_ID, conversationId.toString());
        envelope.put(WsEvents.Fields.MESSAGE_ID, messageId.toString());
        envelope.put(WsEvents.Fields.USERNAME, reactorUsername);
        envelope.put(WsEvents.Fields.EMOJI, emoji);
        log.debug("WS → '{}': {} (conv {}, сообщение {}, '{}' → {})",
                toUsername, type, conversationId, messageId, reactorUsername, emoji);
        registry.sendToUser(toUsername, envelope);
    }

    /** Message в JSON-совместимый Map-вид (timestamp — строкой, ISO-8601). */
    private Map<String, Object> toPayload(Message message) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put(WsEvents.Fields.ID, message.getId());
        payload.put(WsEvents.Fields.USERNAME, message.getUsername());
        payload.put(WsEvents.Fields.CONTENT, message.getContent());
        payload.put(WsEvents.Fields.TIMESTAMP, message.getTimestamp() != null ? message.getTimestamp().toString() : null);
        payload.put(WsEvents.Fields.READ, message.getRead());
        payload.put(WsEvents.Fields.DELIVERED, message.getDelivered());
        payload.put(WsEvents.Fields.ENCRYPTED, message.getEncrypted());
        return payload;
    }
}
