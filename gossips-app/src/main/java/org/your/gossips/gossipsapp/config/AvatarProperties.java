package org.your.gossips.gossipsapp.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Настройки аватаров профилей (application.yml: gossips.avatars).
 *
 * @param maxBytes потолок тела аватара, байт
 */
@ConfigurationProperties(prefix = "gossips.avatars")
public record AvatarProperties(long maxBytes) {
}
