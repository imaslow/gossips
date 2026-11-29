package org.your.gossips.gossipsapp.service.impl;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.your.gossips.common.dto.Contact;
import org.your.gossips.gossipsapp.adapter.out.persistence.ContactPersistence;
import org.your.gossips.gossipsapp.mapper.ContactMapper;
import org.your.gossips.gossipsapp.service.ContactService;

import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class ContactServiceImpl implements ContactService {

    private final ContactPersistence contactPersistence;
    private final ContactMapper contactMapper;

    @Override
    public List<Contact> findAll(String username) {
        return contactPersistence.findAllByOwner(username).stream()
                .map(contactMapper::toDto)
                .toList();
    }

    @Override
    public Contact add(String username, String contactUsername) {
        if (contactUsername.equals(username)) {
            throw new IllegalArgumentException("cannot add yourself to contacts");
        }
        Contact contact = contactMapper.toDto(contactPersistence.add(username, contactUsername));
        log.debug("Контакт добавлен: '{}' -> '{}'", username, contactUsername);
        return contact;
    }

    @Override
    public void remove(String username, String contactUsername) {
        contactPersistence.remove(username, contactUsername);
        log.debug("Контакт удалён: '{}' -> '{}'", username, contactUsername);
    }
}
