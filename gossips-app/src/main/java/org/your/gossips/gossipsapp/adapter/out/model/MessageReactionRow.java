package org.your.gossips.gossipsapp.adapter.out.model;

/**
 * Одна строка реакции: эмодзи и кто поставил. Агрегация в
 * emoji → список username происходит в сервисе (порядок — по времени).
 */
public record MessageReactionRow(String emoji, String username) {
}
