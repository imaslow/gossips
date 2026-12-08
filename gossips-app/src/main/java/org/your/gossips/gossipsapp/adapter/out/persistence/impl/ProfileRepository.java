package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.persistence.ProfilePersistence;
import org.your.gossips.gossipsapp.adapter.out.model.StoredProfile;
import org.your.gossips.gossipsapp.jooq.tables.records.ProfilesRecord;

import java.time.OffsetDateTime;
import java.util.Optional;

import static org.your.gossips.gossipsapp.jooq.tables.Profiles.PROFILES;

@Repository
@RequiredArgsConstructor
public class ProfileRepository implements ProfilePersistence {

    private final DSLContext dsl;

    @Override
    public Optional<StoredProfile> findByUsername(String username) {
        return dsl.selectFrom(PROFILES)
                .where(PROFILES.USERNAME.eq(username))
                .fetchOptionalInto(StoredProfile.class);
    }

    @Override
    public StoredProfile upsert(StoredProfile profile) {
        ProfilesRecord record = dsl.newRecord(PROFILES, profile);
        return dsl.insertInto(PROFILES)
                .set(record)
                .onConflict(PROFILES.USERNAME)
                .doUpdate()
                .set(PROFILES.DISPLAY_NAME, profile.displayName())
                .set(PROFILES.BIO, profile.bio())
                .set(PROFILES.UPDATED_AT, DSL.currentOffsetDateTime())
                .returning()
                .fetchOneInto(StoredProfile.class);
    }

    @Override
    public void updateLastSeen(String username) {
        dsl.insertInto(PROFILES)
                .set(PROFILES.USERNAME, username)
                .set(PROFILES.DISPLAY_NAME, username)
                .set(PROFILES.LAST_SEEN, DSL.currentOffsetDateTime())
                .onConflict(PROFILES.USERNAME)
                .doUpdate()
                .set(PROFILES.LAST_SEEN, DSL.currentOffsetDateTime())
                .execute();
    }

    @Override
    public Optional<OffsetDateTime> findLastSeen(String username) {
        return dsl.select(PROFILES.LAST_SEEN)
                .from(PROFILES)
                .where(PROFILES.USERNAME.eq(username))
                .fetchOptional(PROFILES.LAST_SEEN);
    }
}
