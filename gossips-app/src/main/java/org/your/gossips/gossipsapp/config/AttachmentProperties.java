package org.your.gossips.gossipsapp.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Настройки вложений (application.yml: gossips.attachments).
 *
 * @param maxBytes потолок тела вложения (шифротекст), байт
 */
@ConfigurationProperties(prefix = "gossips.attachments")
public record AttachmentProperties(long maxBytes) {
}
