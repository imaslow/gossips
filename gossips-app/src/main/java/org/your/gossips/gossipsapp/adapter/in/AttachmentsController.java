package org.your.gossips.gossipsapp.adapter.in;

import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.dto.AttachmentRef;
import org.your.gossips.gossipsapp.adapter.out.model.StoredAttachment;
import org.your.gossips.gossipsapp.api.AttachmentsApi;
import org.your.gossips.gossipsapp.service.AttachmentService;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class AttachmentsController implements AttachmentsApi {

    private final AttachmentService attachmentService;

    @Override
    public ResponseEntity<AttachmentRef> uploadAttachment(String xUsername, UUID conversationId, MultipartFile file) {
        try {
            String originalName = file.getOriginalFilename();
            String fileName = originalName == null || originalName.isBlank()
                    ? ApiPaths.Attachments.DEFAULT_FILE_NAME
                    : originalName;
            StoredAttachment attachment = attachmentService.upload(
                    xUsername, conversationId, fileName, contentTypeOrDefault(file), file.getBytes());
            return ResponseEntity.ok(new AttachmentRef()
                    .id(attachment.id())
                    .fileName(attachment.fileName())
                    .mimeType(attachment.mimeType())
                    .size(attachment.byteSize()));
        } catch (IOException e) {
            throw new IllegalArgumentException(ApiPaths.Attachments.UPLOAD_READ_ERROR);
        }
    }

    @Override
    public ResponseEntity<Resource> downloadAttachment(String xUsername, UUID conversationId, UUID attachmentId) {
        StoredAttachment attachment = attachmentService.download(xUsername, conversationId, attachmentId);
        // RFC 5987: имя файла UTF-8 — кириллица в Content-Disposition не ломается
        String encodedName = URLEncoder.encode(attachment.fileName(), StandardCharsets.UTF_8).replace("+", "%20");
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(attachment.byteSize())
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encodedName)
                .header(ApiPaths.AttachmentHeaders.FILE_NAME, attachment.fileName())
                .header(ApiPaths.AttachmentHeaders.MIME_TYPE, attachment.mimeType())
                .header(ApiPaths.AttachmentHeaders.FILE_SIZE, String.valueOf(attachment.byteSize()))
                .body(new ByteArrayResource(attachment.ciphertext()));
    }

    private String contentTypeOrDefault(MultipartFile file) {
        String contentType = file.getContentType();
        return contentType == null || contentType.isBlank()
                ? ApiPaths.Attachments.DEFAULT_MIME_TYPE
                : contentType;
    }
}
