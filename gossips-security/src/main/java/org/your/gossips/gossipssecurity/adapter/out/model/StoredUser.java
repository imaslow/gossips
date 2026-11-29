package org.your.gossips.gossipssecurity.adapter.out.model;

import java.time.OffsetDateTime;

/**
 * Пользователь, сохранённый в хранилище.
 * Пароль хранится только в виде хеша — сырой пароль в объект не попадает.
 * id — сиквенс из БД (регистрационный номер), при вставке не задаётся.
 */
public record StoredUser(Long id, String username, String passwordHash, OffsetDateTime createdAt) {
}
