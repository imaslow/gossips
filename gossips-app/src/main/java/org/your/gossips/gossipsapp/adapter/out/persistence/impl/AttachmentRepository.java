package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

import lombok.RequiredArgsConstructor;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAttachment;
import org.your.gossips.gossipsapp.adapter.out.persistence.AttachmentPersistence;
import org.your.gossips.gossipsapp.jooq.tables.records.AttachmentsRecord;

import java.util.Optional;
import java.util.UUID;

import static org.your.gossips.gossipsapp.jooq.tables.Attachments.ATTACHMENTS;

@Repository
@RequiredArgsConstructor
public class AttachmentRepository implements AttachmentPersistence {

    private final DSLContext dsl;

    @Override
    public StoredAttachment insert(UUID conversationId, String username, String fileName, String mimeType,
                                   byte[] ciphertext) {
        AttachmentsRecord record = dsl.newRecord(ATTACHMENTS);
        record.setId(UUID.randomUUID());
        record.setConversationId(conversationId);
        record.setUsername(username);
        record.setFileName(fileName);
        record.setMimeType(mimeType);
        record.setByteSize((long) ciphertext.length);
        record.setCiphertext(ciphertext);
        return dsl.insertInto(ATTACHMENTS)
                .set(record)
                .returning()
                .fetchOneInto(StoredAttachment.class);
    }

    @Override
    public Optional<StoredAttachment> findById(UUID attachmentId) {
        return dsl.selectFrom(ATTACHMENTS)
                .where(ATTACHMENTS.ID.eq(attachmentId))
                .fetchOptionalInto(StoredAttachment.class);
    }
}
