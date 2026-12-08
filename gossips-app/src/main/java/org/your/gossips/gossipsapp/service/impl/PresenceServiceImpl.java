package org.your.gossips.gossipsapp.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.gossipsapp.adapter.out.model.StoredContact;
import org.your.gossips.gossipsapp.adapter.out.persistence.ContactPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.adapter.realtime.WebSocketSessionRegistry;
import org.your.gossips.gossipsapp.adapter.realtime.WsEvents;
import org.your.gossips.gossipsapp.service.PresenceService;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Реализация {@link PresenceService}: собирает аудиторию (контакты обеих сторон
 * + участники всех диалогов) и рассылает статусы по WebSocket.
 * Конверты — по контракту {@link WsEvents}, тот же набор полей ждёт клиент gossips-web.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PresenceServiceImpl implements PresenceService {

    private final WebSocketSessionRegistry registry;
    private final ContactPersistence contactPersistence;
    private final ConversationPersistence conversationPersistence;
    private final ProfilePersistence profilePersistence;

    @Override
    public void userConnected(String username) {
        Set<String> audience = audienceOf(username);
        Map<String, Object> online = new LinkedHashMap<>();
        online.put(WsEvents.Fields.TYPE, WsEvents.Types.PRESENCE_ONLINE);
        online.put(WsEvents.Fields.USERNAME, username);
        for (String member : audience) {
            if (registry.isOnline(member)) {
                log.debug("WS → '{}': PRESENCE_ONLINE ('{}')", member, username);
                registry.sendToUser(member, online);
            }
        }
        List<String> onlineMembers = audience.stream().filter(registry::isOnline).toList();
        log.debug("WS → '{}': PRESENCE_STATE ({} online)", username, onlineMembers.size());
        registry.sendToUser(username, stateEnvelope(onlineMembers));
    }

    @Override
    public void syncPresenceFor(String... usernames) {
        for (String username : usernames) {
            if (!registry.isOnline(username)) {
                continue;
            }
            List<String> onlineMembers = audienceOf(username).stream().filter(registry::isOnline).toList();
            log.debug("WS → '{}': PRESENCE_STATE ({} online, sync)", username, onlineMembers.size());
            registry.sendToUser(username, stateEnvelope(onlineMembers));
        }
    }

    @Override
    public void userDisconnected(String username) {
        profilePersistence.updateLastSeen(username);
        OffsetDateTime lastSeen = profilePersistence.findLastSeen(username)
                .orElse(OffsetDateTime.now());
        Map<String, Object> offline = new LinkedHashMap<>();
        offline.put(WsEvents.Fields.TYPE, WsEvents.Types.PRESENCE_OFFLINE);
        offline.put(WsEvents.Fields.USERNAME, username);
        offline.put(WsEvents.Fields.LAST_SEEN, lastSeen.toString());
        for (String member : audienceOf(username)) {
            if (registry.isOnline(member)) {
                log.debug("WS → '{}': PRESENCE_OFFLINE ('{}')", member, username);
                registry.sendToUser(member, offline);
            }
        }
    }

    /** Конверт PRESENCE_STATE: полный снимок online-аудитории. */
    private Map<String, Object> stateEnvelope(List<String> onlineMembers) {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put(WsEvents.Fields.TYPE, WsEvents.Types.PRESENCE_STATE);
        state.put(WsEvents.Fields.USERNAMES, onlineMembers);
        return state;
    }

    /** Аудитория присутствия: контакты обеих сторон + участники всех диалогов пользователя. */
    private Set<String> audienceOf(String username) {
        Set<String> audience = new LinkedHashSet<>();
        audience.addAll(contactPersistence.findOwnersByContact(username));
        for (StoredContact contact : contactPersistence.findAllByOwner(username)) {
            audience.add(contact.contactUsername());
        }
        for (UUID conversationId : conversationPersistence.findConversationIdsOf(username)) {
            audience.addAll(conversationPersistence.findMemberUsernames(conversationId));
        }
        audience.remove(username);
        return audience;
    }
}
