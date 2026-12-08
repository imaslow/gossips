package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.StoredInvite;

import java.util.Optional;
import java.util.UUID;

/**
 * Хранение инвайт-кодов групп.
 */
public interface InvitePersistence {

    /**
     * Сохраняет новый инвайт-код.
     */
    StoredInvite insert(String code, UUID conversationId, String createdBy);

    /**
     * Инвайт по коду, если он существует.
     */
    Optional<StoredInvite> findByCode(String code);
}
