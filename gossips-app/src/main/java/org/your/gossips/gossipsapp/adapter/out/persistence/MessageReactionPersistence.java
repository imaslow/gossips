package org.your.gossips.gossipsapp.adapter.out.persistence;

import org.your.gossips.gossipsapp.adapter.out.model.MessageReactionRow;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Порт хранения реакций на сообщения.
 */
public interface MessageReactionPersistence {

    /**
     * Все реакции для набора сообщений, сгруппированные по id сообщения.
     * Внутри списка — в порядке создания (старые первыми).
     */
    Map<UUID, List<MessageReactionRow>> findByMessageIds(Collection<UUID> messageIds);

    /**
     * Добавляет реакцию участника. Повтор того же эмодзи той же участником —
     * no-op: вернёт false, пуш другим не нужен.
     *
     * @return true, если реакция добавлена
     */
    boolean add(UUID messageId, String username, String emoji);

    /**
     * Убирает реакцию участника. Снятие отсутствующей реакции — no-op.
     *
     * @return true, если реакция была и удалена
     */
    boolean remove(UUID messageId, String username, String emoji);
}
