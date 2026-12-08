package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.StoredInvite;
import org.your.gossips.gossipsapp.adapter.out.persistence.InvitePersistence;
import org.your.gossips.gossipsapp.jooq.tables.records.InvitesRecord;

import java.util.Optional;
import java.util.UUID;

import static org.your.gossips.gossipsapp.jooq.tables.Invites.INVITES;

@Repository
@RequiredArgsConstructor
public class InviteRepository implements InvitePersistence {

    private final DSLContext dsl;

    @Override
    public StoredInvite insert(String code, UUID conversationId, String createdBy) {
        InvitesRecord record = dsl.newRecord(INVITES);
        record.setCode(code);
        record.setConversationId(conversationId);
        record.setCreatedBy(createdBy);
        return dsl.insertInto(INVITES)
                .set(record)
                .returning()
                .fetchOneInto(StoredInvite.class);
    }

    @Override
    public Optional<StoredInvite> findByCode(String code) {
        return dsl.selectFrom(INVITES)
                .where(INVITES.CODE.eq(code))
                .fetchOptionalInto(StoredInvite.class);
    }
}
