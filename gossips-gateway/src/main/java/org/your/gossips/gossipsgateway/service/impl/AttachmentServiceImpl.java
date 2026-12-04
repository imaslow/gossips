package org.your.gossips.gossipsgateway.service.impl;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.AttachmentRef;
import org.your.gossips.gossipsgateway.adapter.out.AppServiceClient;
import org.your.gossips.gossipsgateway.adapter.out.DownloadedAttachment;
import org.your.gossips.gossipsgateway.service.AttachmentService;

import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AttachmentServiceImpl implements AttachmentService {

    private final AppServiceClient appClient;

    @Override
    public AttachmentRef upload(String username, UUID conversationId, String fileName, String mimeType, byte[] body) {
        return appClient.uploadAttachment(username, conversationId, fileName, mimeType, body);
    }

    @Override
    public DownloadedAttachment download(String username, UUID conversationId, UUID attachmentId) {
        return appClient.downloadAttachment(username, conversationId, attachmentId);
    }
}
