package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.gossipsapp.service.ConversationService;
import org.your.gossips.gossipsapp.service.PresenceService;

import java.util.List;

import static org.mockito.Mockito.verify;

/**
 * При появлении новых связей (pair/группа/вступление по инвайту) сервис диалогов
 * обязан синхронизировать presence сторон — иначе собеседники не увидят
 * «в сети» друг у друга до reconnect'а. Здесь PresenceService замокан,
 * реального WebSocket в IT нет.
 */
class PresenceSyncTests extends PostgresIT {

    @Autowired
    private ConversationService conversationService;

    @MockitoBean
    private PresenceService presenceService;

    @Test
    void createPairSyncsPresenceOfBothParties() {
        conversationService.create("sync-pair-a", "sync-pair-b");

        verify(presenceService).syncPresenceFor("sync-pair-a", "sync-pair-b");
    }

    @Test
    void createGroupSyncsPresenceOfAllMembers() {
        conversationService.createGroup("sync-grp-owner", List.of("sync-grp-b", "sync-grp-c"), "Синк-группа");

        verify(presenceService).syncPresenceFor("sync-grp-owner", "sync-grp-b", "sync-grp-c");
    }

    @Test
    void joinByInviteSyncsPresenceOfAllMembers() {
        Conversation group = conversationService.createGroup(
                "sync-inv-owner", List.of("sync-inv-b", "sync-inv-c"), "Группа с инвайтом");
        String code = conversationService.createInvite("sync-inv-owner", group.getId());

        conversationService.joinByInvite("sync-inv-new", code);

        verify(presenceService).syncPresenceFor("sync-inv-owner", "sync-inv-b", "sync-inv-c", "sync-inv-new");
    }
}
