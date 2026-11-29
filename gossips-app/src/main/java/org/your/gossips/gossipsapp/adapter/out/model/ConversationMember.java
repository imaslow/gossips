package org.your.gossips.gossipsapp.adapter.out.model;

import java.time.OffsetDateTime;

/**
 * Участник диалога с отображаемым именем (fallback — username) и ролью.
 *
 * @param role     "admin" или "member" (у pair-диалогов не используется)
 * @param joinedAt момент вступления в диалог — клиент использует как границу
 *                 доступной истории E2E-группы (более ранние сообщения не расшифруются)
 */
public record ConversationMember(String username, String displayName, String role, OffsetDateTime joinedAt) {
}
