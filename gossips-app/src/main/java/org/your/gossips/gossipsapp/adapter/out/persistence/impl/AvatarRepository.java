package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAvatar;
import org.your.gossips.gossipsapp.adapter.out.persistence.AvatarPersistence;
import org.your.gossips.gossipsapp.jooq.tables.records.AvatarsRecord;

import java.util.Optional;

import static org.your.gossips.gossipsapp.jooq.tables.Avatars.AVATARS;

@Repository
@RequiredArgsConstructor
public class AvatarRepository implements AvatarPersistence {

    private final DSLContext dsl;

    @Override
    public StoredAvatar upsert(String username, String mimeType, byte[] data) {
        AvatarsRecord record = dsl.newRecord(AVATARS);
        record.setUsername(username);
        record.setMimeType(mimeType);
        record.setByteSize((long) data.length);
        record.setData(data);
        return dsl.insertInto(AVATARS)
                .set(record)
                .onConflict(AVATARS.USERNAME)
                .doUpdate()
                .set(AVATARS.MIME_TYPE, mimeType)
                .set(AVATARS.BYTE_SIZE, (long) data.length)
                .set(AVATARS.DATA, data)
                .set(AVATARS.UPDATED_AT, DSL.currentOffsetDateTime())
                .returning()
                .fetchOneInto(StoredAvatar.class);
    }

    @Override
    public Optional<StoredAvatar> findByUsername(String username) {
        return dsl.selectFrom(AVATARS)
                .where(AVATARS.USERNAME.eq(username))
                .fetchOptionalInto(StoredAvatar.class);
    }

    @Override
    public void deleteByUsername(String username) {
        dsl.deleteFrom(AVATARS)
                .where(AVATARS.USERNAME.eq(username))
                .execute();
    }
}
