package org.your.gossips.gossipsgateway.adapter.out;

/**
 * Скачанное из app-сервиса вложение: тело-шифротекст и метаданные из заголовков.
 */
public record DownloadedAttachment(String fileName, String mimeType, long size, byte[] body) {
}
