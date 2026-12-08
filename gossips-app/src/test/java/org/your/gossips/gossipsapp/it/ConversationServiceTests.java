package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.your.gossips.common.dto.Conversation;
import org.your.gossips.common.dto.ConversationMember;
import org.your.gossips.common.dto.Message;
import org.your.gossips.common.dto.MessagesPage;
import org.your.gossips.gossipsapp.exception.AccessDeniedException;
import org.your.gossips.gossipsapp.exception.LastAdminException;
import org.your.gossips.gossipsapp.exception.MessageNotFoundException;
import org.your.gossips.gossipsapp.service.ConversationService;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Интеграционные тесты диалогов 1-на-1: дедуп создания, права доступа,
 * unread-счётчики, пагинация истории, флаг encrypted.
 * Классы делят одну БД, поэтому у каждого теста свои уникальные юзернеймы.
 */
class ConversationServiceTests extends PostgresIT {

    @Autowired
    private ConversationService conversationService;

    @Test
    void createIsIdempotentForPair() {
        Conversation first = conversationService.create("dedup-a", "dedup-b");
        Conversation again = conversationService.create("dedup-b", "dedup-a");

        assertThat(again.getId()).isEqualTo(first.getId());
        // peer всегда «другой участник» относительно вызывающего
        assertThat(first.getPeer()).isEqualTo("dedup-b");
        assertThat(again.getPeer()).isEqualTo("dedup-a");
    }

    @Test
    void createWithSelfIsRejected() {
        assertThatThrownBy(() -> conversationService.create("self-user", "self-user"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void nonMemberCannotReadOrWrite() {
        Conversation conversation = conversationService.create("member-a", "member-b");

        assertThatThrownBy(() -> conversationService.getMessages("outsider", conversation.getId(), null, 10))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.sendMessage("outsider", conversation.getId(), "hi", false, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.markRead("outsider", conversation.getId()))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.markDelivered("outsider", conversation.getId()))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void sendMessageKeepsEncryptedFlag() {
        Conversation conversation = conversationService.create("enc-a", "enc-b");

        Message plain = conversationService.sendMessage("enc-a", conversation.getId(), "hello", false, null);
        Message encrypted = conversationService.sendMessage("enc-b", conversation.getId(), "ciphertext", true, null);

        assertThat(plain.getEncrypted()).isFalse();
        assertThat(encrypted.getEncrypted()).isTrue();
    }

    @Test
    void unreadCountTracksPeerMessagesAndMarkReadClearsThem() {
        Conversation conversation = conversationService.create("unread-a", "unread-b");
        conversationService.sendMessage("unread-a", conversation.getId(), "one", false, null);
        conversationService.sendMessage("unread-a", conversation.getId(), "two", false, null);

        Conversation forBob = onlyConversation(conversationService.findAll("unread-b"));
        assertThat(forBob.getUnreadCount()).isEqualTo(2);
        assertThat(forBob.getLastMessage()).isEqualTo("two");

        // свои сообщения в чужом unread не попадают
        Conversation forAlice = onlyConversation(conversationService.findAll("unread-a"));
        assertThat(forAlice.getUnreadCount()).isZero();

        conversationService.markRead("unread-b", conversation.getId());
        assertThat(onlyConversation(conversationService.findAll("unread-b")).getUnreadCount()).isZero();
    }

    @Test
    void markDeliveredFlagsPeerMessagesButNotOwn() {
        Conversation conversation = conversationService.create("dlv-a", "dlv-b");
        conversationService.sendMessage("dlv-a", conversation.getId(), "one", false, null);
        conversationService.sendMessage("dlv-b", conversation.getId(), "own", false, null);

        // до подтверждения получателя — не доставлено
        Message before = conversationService.getMessages("dlv-b", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(before.getDelivered()).isFalse();

        conversationService.markDelivered("dlv-b", conversation.getId());

        // «доставлено» ставится только чужим сообщениям — свои не трогаем
        MessagesPage page = conversationService.getMessages("dlv-b", conversation.getId(), null, 10);
        Message one = page.getMessages().stream().filter(m -> m.getContent().equals("one")).findFirst().orElseThrow();
        assertThat(one.getDelivered()).isTrue();
        Message own = page.getMessages().stream().filter(m -> m.getContent().equals("own")).findFirst().orElseThrow();
        assertThat(own.getDelivered()).isFalse();
        // вид отправителя совпадает: «one» доставлено, «own» — нет
        MessagesPage forA = conversationService.getMessages("dlv-a", conversation.getId(), null, 10);
        assertThat(forA.getMessages().stream().filter(m -> m.getContent().equals("one")).findFirst().orElseThrow().getDelivered()).isTrue();
        assertThat(forA.getMessages().stream().filter(m -> m.getContent().equals("own")).findFirst().orElseThrow().getDelivered()).isFalse();

        // идемпотентно: повторный вызов ничего не ломает
        conversationService.markDelivered("dlv-b", conversation.getId());
        assertThat(conversationService.getMessages("dlv-a", conversation.getId(), null, 10).getMessages().stream()
                .filter(m -> m.getContent().equals("one")).findFirst().orElseThrow().getDelivered()).isTrue();
    }

    @Test
    void reactionsAggregateByEmojiAndToggle() {
        Conversation conversation = conversationService.create("react-a", "react-b");
        Message sent = conversationService.sendMessage("react-a", conversation.getId(), "hello", false, null);

        // реакция от получателя видна обеим сторонам
        conversationService.addReaction("react-b", conversation.getId(), UUID.fromString(sent.getId()), "👍");
        Message withReaction = conversationService.getMessages("react-a", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(withReaction.getReactions()).hasSize(1);
        assertThat(withReaction.getReactions().getFirst().getEmoji()).isEqualTo("👍");
        assertThat(withReaction.getReactions().getFirst().getUsernames()).containsExactly("react-b");

        // повтор того же эмодзи — no-op (дубль не появляется)
        conversationService.addReaction("react-b", conversation.getId(), UUID.fromString(sent.getId()), "👍");
        assertThat(conversationService.getMessages("react-a", conversation.getId(), null, 10).getMessages().getFirst()
                .getReactions().getFirst().getUsernames()).containsExactly("react-b");

        // второй участник — та же группа, счёт растёт
        conversationService.addReaction("react-a", conversation.getId(), UUID.fromString(sent.getId()), "👍");
        conversationService.addReaction("react-a", conversation.getId(), UUID.fromString(sent.getId()), "❤️");
        Message aggregated = conversationService.getMessages("react-b", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(aggregated.getReactions()).hasSize(2);
        assertThat(aggregated.getReactions().stream().filter(r -> r.getEmoji().equals("👍")).findFirst().orElseThrow()
                .getUsernames()).containsExactly("react-b", "react-a");

        // снятие убирает только свой логин из группы; пустая группа исчезает
        conversationService.removeReaction("react-b", conversation.getId(), UUID.fromString(sent.getId()), "👍");
        Message afterRemove = conversationService.getMessages("react-a", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(afterRemove.getReactions().stream().filter(r -> r.getEmoji().equals("👍")).findFirst().orElseThrow()
                .getUsernames()).containsExactly("react-a");
        conversationService.removeReaction("react-a", conversation.getId(), UUID.fromString(sent.getId()), "👍");
        conversationService.removeReaction("react-a", conversation.getId(), UUID.fromString(sent.getId()), "❤️");
        assertThat(conversationService.getMessages("react-a", conversation.getId(), null, 10).getMessages().getFirst()
                .getReactions()).isEmpty();

        // снятие отсутствующей реакции — no-op, без исключений
        conversationService.removeReaction("react-b", conversation.getId(), UUID.fromString(sent.getId()), "👍");
    }

    @Test
    void reactionsRequireMembershipAndExistingMessage() {
        Conversation conversation = conversationService.create("rea2-a", "rea2-b");
        Message sent = conversationService.sendMessage("rea2-a", conversation.getId(), "hi", false, null);

        assertThatThrownBy(() -> conversationService.addReaction(
                "outsider", conversation.getId(), UUID.fromString(sent.getId()), "👍"))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.removeReaction(
                "outsider", conversation.getId(), UUID.fromString(sent.getId()), "👍"))
                .isInstanceOf(AccessDeniedException.class);
        UUID ghostMessage = UUID.randomUUID();
        assertThatThrownBy(() -> conversationService.addReaction(
                "rea2-a", conversation.getId(), ghostMessage, "👍"))
                .isInstanceOf(MessageNotFoundException.class);
        // id существует, но в другом диалоге — для участника того диалога это 404
        Conversation other = conversationService.create("rea2-a", "rea2-c");
        assertThatThrownBy(() -> conversationService.addReaction(
                "rea2-a", other.getId(), UUID.fromString(sent.getId()), "👍"))
                .isInstanceOf(MessageNotFoundException.class);
    }

    @Test
    void replyAnchorIsStoredAndValidated() {
        Conversation conversation = conversationService.create("reply-a", "reply-b");
        Message original = conversationService.sendMessage("reply-a", conversation.getId(), "original", false, null);

        // ответ сохраняет якорь; без него — null
        Message answered = conversationService.sendMessage("reply-b", conversation.getId(), "answer", false,
                UUID.fromString(original.getId()));
        Message plain = conversationService.sendMessage("reply-b", conversation.getId(), "plain", false, null);
        assertThat(answered.getReplyToId()).isEqualTo(original.getId());
        assertThat(plain.getReplyToId()).isNull();

        MessagesPage page = conversationService.getMessages("reply-a", conversation.getId(), null, 10);
        assertThat(page.getMessages().stream().filter(m -> m.getContent().equals("answer")).findFirst().orElseThrow()
                .getReplyToId()).isEqualTo(original.getId());

        // якорь из чужого диалога — 404
        Conversation other = conversationService.create("reply-a", "reply-c");
        assertThatThrownBy(() -> conversationService.sendMessage("reply-c", other.getId(), "wrong", false,
                UUID.fromString(original.getId())))
                .isInstanceOf(MessageNotFoundException.class);
        // несуществующий якорь — тоже 404
        assertThatThrownBy(() -> conversationService.sendMessage("reply-a", conversation.getId(), "wrong", false,
                        UUID.randomUUID()))
                .isInstanceOf(MessageNotFoundException.class);
    }

    @Test
    void editReplacesContentAndFlagsEdited() {
        Conversation conversation = conversationService.create("edit-a", "edit-b");
        Message sent = conversationService.sendMessage("edit-a", conversation.getId(), "hello", false, null);
        UUID messageId = UUID.fromString(sent.getId());

        // автор правит — тело заменено, флаг edited поднят, флаг encrypted сохранён
        Message edited = conversationService.editMessage("edit-a", conversation.getId(), messageId, "edited text", false);
        assertThat(edited.getContent()).isEqualTo("edited text");
        assertThat(edited.getEdited()).isTrue();
        assertThat(edited.getDeleted()).isFalse();

        // свежая запись видна и получателю
        Message seenByPeer = conversationService.getMessages("edit-b", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(seenByPeer.getContent()).isEqualTo("edited text");
        assertThat(seenByPeer.getEdited()).isTrue();

        // чужое править нельзя — 403
        assertThatThrownBy(() -> conversationService.editMessage(
                "edit-b", conversation.getId(), messageId, "hijack", false))
                .isInstanceOf(AccessDeniedException.class);
        // несуществующее — 404
        assertThatThrownBy(() -> conversationService.editMessage(
                "edit-a", conversation.getId(), UUID.randomUUID(), "ghost", false))
                .isInstanceOf(MessageNotFoundException.class);
    }

    @Test
    void deleteWipesContentAndRejectsReactions() {
        Conversation conversation = conversationService.create("del-a", "del-b");
        Message sent = conversationService.sendMessage("del-a", conversation.getId(), "to delete", false, null);
        UUID messageId = UUID.fromString(sent.getId());
        conversationService.addReaction("del-b", conversation.getId(), messageId, "👍");

        // чужое удалить нельзя — 403
        assertThatThrownBy(() -> conversationService.deleteMessage("del-b", conversation.getId(), messageId))
                .isInstanceOf(AccessDeniedException.class);

        // автор удаляет — тело стёрто, флаг deleted, реакции больше не агрегируются
        conversationService.deleteMessage("del-a", conversation.getId(), messageId);
        Message tombstone = conversationService.getMessages("del-b", conversation.getId(), null, 10).getMessages().getFirst();
        assertThat(tombstone.getDeleted()).isTrue();
        assertThat(tombstone.getContent()).isEmpty();
        assertThat(tombstone.getReactions()).isEmpty();

        // реакция на удалённое — 404; повторное удаление — no-op
        assertThatThrownBy(() -> conversationService.addReaction("del-b", conversation.getId(), messageId, "👍"))
                .isInstanceOf(MessageNotFoundException.class);
        conversationService.deleteMessage("del-a", conversation.getId(), messageId);

        // удалённое править нельзя — 400
        assertThatThrownBy(() -> conversationService.editMessage("del-a", conversation.getId(), messageId, "revive", false))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void editAndDeleteRejectSystemMessages() {
        Conversation group = conversationService.createGroup("sys-a", List.of("sys-b", "sys-c"), "sys-group");
        // создание группы пишет системное сообщение от создателя
        Message system = conversationService.getMessages("sys-a", group.getId(), null, 10).getMessages().stream()
                .filter(Message::getSystem)
                .findFirst()
                .orElseThrow();
        UUID messageId = UUID.fromString(system.getId());

        assertThatThrownBy(() -> conversationService.editMessage("sys-a", group.getId(), messageId, "hijack", false))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> conversationService.deleteMessage("sys-a", group.getId(), messageId))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void historyIsNewestFirstWithCursor() {
        Conversation conversation = conversationService.create("hist-a", "hist-b");
        for (int i = 1; i <= 5; i++) {
            conversationService.sendMessage("hist-a", conversation.getId(), "m" + i, false, null);
        }

        MessagesPage firstPage = conversationService.getMessages("hist-b", conversation.getId(), null, 3);
        assertThat(firstPage.getMessages()).hasSize(3);
        assertThat(firstPage.getMessages().getFirst().getContent()).isEqualTo("m5");
        assertThat(firstPage.getNextBeforeId()).isNotNull();

        UUID beforeId = UUID.fromString(firstPage.getNextBeforeId());
        MessagesPage secondPage = conversationService.getMessages("hist-b", conversation.getId(), beforeId, 3);
        assertThat(secondPage.getMessages()).hasSize(2);
        assertThat(secondPage.getMessages().getFirst().getContent()).isEqualTo("m2");
        assertThat(secondPage.getNextBeforeId()).isNull();
    }

    @Test
    void conversationsAreSortedByLastActivity() {
        Conversation quiet = conversationService.create("sort-a", "sort-b");
        conversationService.create("sort-a", "sort-c");
        conversationService.sendMessage("sort-a", quiet.getId(), "wake up", false, null);

        List<Conversation> conversations = conversationService.findAll("sort-a");
        assertThat(conversations).hasSize(2);
        assertThat(conversations.getFirst().getId()).isEqualTo(quiet.getId());
    }

    @Test
    void groupCreationAddsCreatorAndReturnsMembersWithTitle() {
        Conversation group = conversationService.createGroup(
                "grp-creator", List.of("grp-one", "grp-two"), "Test group");

        assertThat(group.getType()).isEqualTo(Conversation.TypeEnum.GROUP);
        assertThat(group.getTitle()).isEqualTo("Test group");
        assertThat(group.getPeer()).isNull();

        List<ConversationMember> members = conversationService.getMembers("grp-creator", group.getId());
        // порядок не контракт: joined_at в одной транзакции может совпасть
        assertThat(members).extracting(ConversationMember::getUsername)
                .containsExactlyInAnyOrder("grp-creator", "grp-one", "grp-two");

        // участники видят группу в списке с названием и без peer
        Conversation forMember = conversationService.findAll("grp-one").getFirst();
        assertThat(forMember.getType()).isEqualTo(Conversation.TypeEnum.GROUP);
        assertThat(forMember.getTitle()).isEqualTo("Test group");
        assertThat(forMember.getPeer()).isNull();
    }

    @Test
    void groupRequiresAtLeastTwoOthersAndNoCreatorInList() {
        assertThatThrownBy(() -> conversationService.createGroup("grp-solo", List.of("grp-x"), "Small"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> conversationService.createGroup(
                "grp-self", List.of("grp-self", "grp-y"), "Self inside"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void groupMessagesReachAllMembersAndUnreadCountsPerMember() {
        Conversation group = conversationService.createGroup(
                "grp-msg-a", List.of("grp-msg-b", "grp-msg-c"), "Chatters");

        conversationService.sendMessage("grp-msg-a", group.getId(), "hello all", false, null);
        conversationService.sendMessage("grp-msg-b", group.getId(), "hi", false, null);

        // unread включает сервисное сообщение о создании группы (автор — creator)
        assertThat(onlyConversation(conversationService.findAll("grp-msg-c")).getUnreadCount()).isEqualTo(3);
        // авторы своих сообщений не видят в непрочитанных
        assertThat(onlyConversation(conversationService.findAll("grp-msg-a")).getUnreadCount()).isEqualTo(1);

        conversationService.markRead("grp-msg-c", group.getId());
        assertThat(onlyConversation(conversationService.findAll("grp-msg-c")).getUnreadCount()).isZero();
    }

    @Test
    void nonMemberCannotListGroupMembers() {
        Conversation group = conversationService.createGroup(
                "grp-priv-a", List.of("grp-priv-b", "grp-priv-c"), "Private");

        assertThatThrownBy(() -> conversationService.getMembers("grp-outsider", group.getId()))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void pairAndGroupCoexistWithoutHijack() {
        // оба участника пары входят в одну группу — pair-поиск не должен вернуть группу
        Conversation pair = conversationService.create("mix-a", "mix-b");
        Conversation group = conversationService.createGroup("mix-a", List.of("mix-b", "mix-c"), "Mixed");

        Conversation again = conversationService.create("mix-b", "mix-a");
        assertThat(again.getId()).isEqualTo(pair.getId());
        assertThat(again.getId()).isNotEqualTo(group.getId());
        assertThat(again.getType()).isEqualTo(Conversation.TypeEnum.PAIR);
    }

    @Test
    void creatorIsAdminOthersAreMembers() {
        Conversation group = conversationService.createGroup(
                "role-creator", List.of("role-m1", "role-m2"), "Roles");

        List<ConversationMember> members = conversationService.getMembers("role-creator", group.getId());
        assertThat(members).filteredOn(m -> m.getUsername().equals("role-creator"))
                .singleElement().extracting(ConversationMember::getRole).isEqualTo(ConversationMember.RoleEnum.ADMIN);
        assertThat(members).filteredOn(m -> !m.getUsername().equals("role-creator"))
                .allSatisfy(m -> assertThat(m.getRole()).isEqualTo(ConversationMember.RoleEnum.MEMBER));
    }

    @Test
    void anyMemberCanAddButNotDoubleAdd() {
        Conversation group = conversationService.createGroup(
                "add-creator", List.of("add-m1", "add-m2"), "Adders");

        // обычный участник добавляет нового
        conversationService.addMember("add-m1", group.getId(), "add-new");
        assertThat(conversationService.getMembers("add-creator", group.getId()))
                .extracting(ConversationMember::getUsername).contains("add-new");

        // повторное добавление и добавление по парному диалогу — 400
        assertThatThrownBy(() -> conversationService.addMember("add-m1", group.getId(), "add-new"))
                .isInstanceOf(IllegalArgumentException.class);
        Conversation pair = conversationService.create("add-m1", "add-creator");
        assertThatThrownBy(() -> conversationService.addMember("add-m1", pair.getId(), "add-new"))
                .isInstanceOf(IllegalArgumentException.class);

        // не участник добавлять не может
        assertThatThrownBy(() -> conversationService.addMember("outsider", group.getId(), "add-other"))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void removeRulesAdminOrSelfOnly() {
        Conversation group = conversationService.createGroup(
                "rm-creator", List.of("rm-m1", "rm-m2"), "Removers");

        // не-админ не может исключить другого
        assertThatThrownBy(() -> conversationService.removeMember("rm-m1", group.getId(), "rm-m2"))
                .isInstanceOf(AccessDeniedException.class);

        // любой может выйти сам
        conversationService.removeMember("rm-m2", group.getId(), "rm-m2");
        assertThat(conversationService.getMembers("rm-creator", group.getId()))
                .extracting(ConversationMember::getUsername).doesNotContain("rm-m2");

        // админ исключает другого
        conversationService.removeMember("rm-creator", group.getId(), "rm-m1");
        assertThat(conversationService.getMembers("rm-creator", group.getId()))
                .extracting(ConversationMember::getUsername)
                .containsExactlyInAnyOrder("rm-creator");

        // удаление по парному диалогу — 400
        Conversation pair = conversationService.create("rm-m1", "rm-creator");
        assertThatThrownBy(() -> conversationService.removeMember("rm-creator", pair.getId(), "rm-m1"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void lastAdminCannotLeaveOrStepDown() {
        Conversation group = conversationService.createGroup(
                "last-creator", List.of("last-m1", "last-m2"), "Lonely admin");

        // единственный админ не может выйти и не может снять с себя роль
        assertThatThrownBy(() -> conversationService.removeMember("last-creator", group.getId(), "last-creator"))
                .isInstanceOf(LastAdminException.class);
        assertThatThrownBy(() -> conversationService.changeRole("last-creator", group.getId(), "last-creator", "member"))
                .isInstanceOf(LastAdminException.class);

        // назначает второго админа — теперь может выйти сам
        conversationService.changeRole("last-creator", group.getId(), "last-m1", "admin");
        conversationService.removeMember("last-creator", group.getId(), "last-creator");
        assertThat(conversationService.getMembers("last-m1", group.getId()))
                .extracting(ConversationMember::getUsername)
                .containsExactlyInAnyOrder("last-m1", "last-m2");
    }

    @Test
    void roleChangesRequireAdminAndGroup() {
        Conversation group = conversationService.createGroup(
                "chg-creator", List.of("chg-m1", "chg-m2"), "Changers");

        // не-админ не меняет роли
        assertThatThrownBy(() -> conversationService.changeRole("chg-m1", group.getId(), "chg-m2", "admin"))
                .isInstanceOf(AccessDeniedException.class);

        // админ повышает и понижает
        conversationService.changeRole("chg-creator", group.getId(), "chg-m1", "admin");
        assertThat(conversationService.getMembers("chg-creator", group.getId()))
                .filteredOn(m -> m.getUsername().equals("chg-m1"))
                .singleElement().extracting(ConversationMember::getRole).isEqualTo(ConversationMember.RoleEnum.ADMIN);
        conversationService.changeRole("chg-creator", group.getId(), "chg-m1", "member");
        assertThat(conversationService.getMembers("chg-creator", group.getId()))
                .filteredOn(m -> m.getUsername().equals("chg-m1"))
                .singleElement().extracting(ConversationMember::getRole).isEqualTo(ConversationMember.RoleEnum.MEMBER);

        // невалидная роль — 400
        assertThatThrownBy(() -> conversationService.changeRole("chg-creator", group.getId(), "chg-m1", "superuser"))
                .isInstanceOf(IllegalArgumentException.class);

        // смена роли по парному диалогу — 400
        Conversation pair = conversationService.create("chg-creator", "chg-m1");
        assertThatThrownBy(() -> conversationService.changeRole("chg-creator", pair.getId(), "chg-m1", "admin"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void groupLifecycleEventsBecomeSystemMessages() {
        Conversation group = conversationService.createGroup(
                "sys-creator", List.of("sys-m1", "sys-m2"), "События");

        conversationService.addMember("sys-m1", group.getId(), "sys-m3");
        conversationService.changeRole("sys-creator", group.getId(), "sys-m1", "admin");
        conversationService.removeMember("sys-m2", group.getId(), "sys-m2");

        MessagesPage page = conversationService.getMessages("sys-creator", group.getId(), null, 50);
        List<Message> system = page.getMessages().stream().filter(Message::getSystem).toList();
        // создание, вступление, роль, выход — всё размечено; новые первыми
        assertThat(system).hasSize(4);
        assertThat(system).allSatisfy(m -> {
            assertThat(m.getEncrypted()).isFalse();
            assertThat(m.getContent()).isNotBlank();
        });
        assertThat(system.get(0).getContent()).contains("покинул группу");
        assertThat(system.get(1).getContent()).contains("администратором");
        assertThat(system.get(2).getContent()).contains("Новый участник");
        assertThat(system.get(3).getContent()).contains("создана");
    }

    @Test
    void membersExposeJoinedAtAsHistoryBoundary() {
        Conversation group = conversationService.createGroup(
                "jr-creator", List.of("jr-m1", "jr-m2"), "Граница");
        conversationService.sendMessage("jr-creator", group.getId(), "до вступления", false, null);
        conversationService.addMember("jr-m1", group.getId(), "jr-m3");

        List<ConversationMember> members = conversationService.getMembers("jr-m3", group.getId());
        ConversationMember creator = members.stream()
                .filter(m -> m.getUsername().equals("jr-creator")).findFirst().orElseThrow();
        ConversationMember late = members.stream()
                .filter(m -> m.getUsername().equals("jr-m3")).findFirst().orElseThrow();
        // вступивший позже видит границу: сообщения раньше его joinedAt ему не расшифровать
        assertThat(late.getJoinedAt()).isAfter(creator.getJoinedAt());
    }

    @Test
    void unknownConversationIsDeniedForAllOperations() {
        UUID ghost = UUID.randomUUID();

        assertThatThrownBy(() -> conversationService.getMessages("ghost-user", ghost, null, 10))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.sendMessage("ghost-user", ghost, "hi", false, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.markRead("ghost-user", ghost))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.markDelivered("ghost-user", ghost))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> conversationService.getMembers("ghost-user", ghost))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void historyPaginationRejectsOutOfRangeLimits() {
        Conversation conversation = conversationService.create("lim-a", "lim-b");

        assertThatThrownBy(() -> conversationService.getMessages("lim-a", conversation.getId(), null, 0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> conversationService.getMessages("lim-a", conversation.getId(), null, 101))
                .isInstanceOf(IllegalArgumentException.class);
        // null — дефолт страницы, корректный лимит проходит
        assertThat(conversationService.getMessages("lim-a", conversation.getId(), null, null).getMessages()).isEmpty();
        assertThat(conversationService.getMessages("lim-a", conversation.getId(), null, 100).getMessages()).isEmpty();
    }

    @Test
    void emptyHistoryHasNoCursor() {
        Conversation conversation = conversationService.create("empty-a", "empty-b");

        MessagesPage page = conversationService.getMessages("empty-a", conversation.getId(), null, 10);

        assertThat(page.getMessages()).isEmpty();
        assertThat(page.getNextBeforeId()).isNull();
    }

    @Test
    void typingSignalsRequireMembership() {
        Conversation conversation = conversationService.create("typ-a", "typ-b");

        // участнику — ок (сигнал эфемерный, состояния нет)
        conversationService.signalTyping("typ-a", conversation.getId());

        assertThatThrownBy(() -> conversationService.signalTyping("outsider", conversation.getId()))
                .isInstanceOf(AccessDeniedException.class);
    }

    private Conversation onlyConversation(List<Conversation> conversations) {
        assertThat(conversations).hasSize(1);
        return conversations.getFirst();
    }
}
