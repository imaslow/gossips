package org.your.gossips.gossipsapp.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.your.gossips.gossipsapp.adapter.out.model.StoredContact;
import org.your.gossips.gossipsapp.adapter.out.persistence.ContactPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ConversationPersistence;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.adapter.realtime.WebSocketSessionRegistry;
import org.your.gossips.gossipsapp.adapter.realtime.WsEvents;
import org.your.gossips.gossipsapp.service.impl.PresenceServiceImpl;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Юнит-тесты {@link PresenceServiceImpl}: состав аудитории (контакты обеих сторон
 * + участники диалогов, без самого себя), конверты PRESENCE_* и last_seen при offline.
 */
@ExtendWith(MockitoExtension.class)
class PresenceServiceImplTests {

    @Mock
    private WebSocketSessionRegistry registry;
    @Mock
    private ContactPersistence contactPersistence;
    @Mock
    private ConversationPersistence conversationPersistence;
    @Mock
    private ProfilePersistence profilePersistence;

    @InjectMocks
    private PresenceServiceImpl presenceService;

    /** Аудитория alice: кто держит её в контактах (bob), её контакты (carol), собеседники по диалогам (dave). */
    private void stubAudienceOfAlice() {
        UUID dialogId = UUID.randomUUID();
        when(contactPersistence.findOwnersByContact("alice")).thenReturn(List.of("bob"));
        when(contactPersistence.findAllByOwner("alice"))
                .thenReturn(List.of(new StoredContact("alice", "carol", "carol", OffsetDateTime.now())));
        when(conversationPersistence.findConversationIdsOf("alice")).thenReturn(List.of(dialogId));
        when(conversationPersistence.findMemberUsernames(dialogId)).thenReturn(List.of("alice", "dave"));
    }

    @Test
    void userConnectedNotifiesOnlineAudienceAndSendsStateToConnector() {
        stubAudienceOfAlice();
        when(registry.isOnline("bob")).thenReturn(true);
        when(registry.isOnline("carol")).thenReturn(false);
        when(registry.isOnline("dave")).thenReturn(true);

        presenceService.userConnected("alice");

        // онлайн-члены аудитории получили PRESENCE_ONLINE с логином alice
        Map<String, Object> online = capturePayload("bob");
        assertThat(online.get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_ONLINE);
        assertThat(online.get(WsEvents.Fields.USERNAME)).isEqualTo("alice");
        assertThat(capturePayload("dave").get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_ONLINE);
        // офлайн-члену (carol) ничего не ушло
        verify(registry, never()).sendToUser(eq("carol"), any());
        // подключившейся alice — снимок online-аудитории без неё самой
        Map<String, Object> state = capturePayload("alice");
        assertThat(state.get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_STATE);
        assertThat(state.get(WsEvents.Fields.USERNAMES)).isEqualTo(List.of("bob", "dave"));
    }

    @Test
    void userDisconnectedPersistsLastSeenAndNotifiesOnlineAudience() {
        stubAudienceOfAlice();
        when(registry.isOnline("bob")).thenReturn(true);
        when(registry.isOnline("carol")).thenReturn(false);
        when(registry.isOnline("dave")).thenReturn(false);
        OffsetDateTime lastSeen = OffsetDateTime.now().minusMinutes(5);
        when(profilePersistence.findLastSeen("alice")).thenReturn(java.util.Optional.of(lastSeen));

        presenceService.userDisconnected("alice");

        // last_seen зафиксирован, офлайн-конверт ушёл только онлайн-члену аудитории
        verify(profilePersistence).updateLastSeen("alice");
        Map<String, Object> offline = capturePayload("bob");
        assertThat(offline.get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_OFFLINE);
        assertThat(offline.get(WsEvents.Fields.USERNAME)).isEqualTo("alice");
        assertThat(offline.get(WsEvents.Fields.LAST_SEEN)).isEqualTo(lastSeen.toString());
        verify(registry, never()).sendToUser(eq("dave"), any());
        verify(registry, never()).sendToUser(eq("alice"), any());
    }

    @Test
    void syncPresenceForSkipsOfflineUsersAndSendsActualOnlineAudience() {
        stubAudienceOfAlice();
        when(registry.isOnline("alice")).thenReturn(true);
        when(registry.isOnline("bob")).thenReturn(true);
        when(registry.isOnline("carol")).thenReturn(true);
        when(registry.isOnline("dave")).thenReturn(false);

        presenceService.syncPresenceFor("alice", "mallory");

        // mallory офлайн — ей снимок не отправлен (isOnline она всё же дёрнула проверку)
        verify(registry, never()).sendToUser(eq("mallory"), any());
        Map<String, Object> state = capturePayload("alice");
        assertThat(state.get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_STATE);
        assertThat(state.get(WsEvents.Fields.USERNAMES)).isEqualTo(List.of("bob", "carol"));
    }

    @Test
    void audienceExcludesConnectorHimself() {
        // диалог без собеседников — аудитория пуста, сам себе не шлём
        UUID ownDialog = UUID.randomUUID();
        when(contactPersistence.findOwnersByContact("solo")).thenReturn(List.of());
        when(contactPersistence.findAllByOwner("solo")).thenReturn(List.of());
        when(conversationPersistence.findConversationIdsOf("solo")).thenReturn(List.of(ownDialog));
        when(conversationPersistence.findMemberUsernames(ownDialog)).thenReturn(List.of("solo"));

        presenceService.userConnected("solo");

        Map<String, Object> state = capturePayload("solo");
        assertThat(state.get(WsEvents.Fields.TYPE)).isEqualTo(WsEvents.Types.PRESENCE_STATE);
        assertThat(state.get(WsEvents.Fields.USERNAMES)).isEqualTo(List.of());
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> capturePayload(String username) {
        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(registry).sendToUser(eq(username), captor.capture());
        return (Map<String, Object>) captor.getValue();
    }
}
