package org.your.gossips.gossipsapp.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.your.gossips.gossipsapp.service.ConversationService;

import java.util.List;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Контракт HTTP-маппинга ошибок app-сервиса: коды и тела ErrorResponse
 * для доменных исключений и валидации (см. GlobalExceptionHandler).
 */
@AutoConfigureMockMvc
class ErrorMappingTests extends PostgresIT {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ConversationService conversationService;

    @Test
    void unknownConversationMapsToForbidden() throws Exception {
        mockMvc.perform(get("/api/conversations/{id}/messages", UUID.randomUUID())
                        .header("X-Username", "em-user"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void unknownKeyMapsToNotFound() throws Exception {
        mockMvc.perform(get("/api/keys/{username}", "em-ghost")
                        .header("X-Username", "em-user"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void lastAdminMapsToConflict() throws Exception {
        var group = conversationService.createGroup(
                "em-creator", List.of("em-m1", "em-m2"), "Conflict group");

        mockMvc.perform(delete("/api/conversations/{id}/members/{username}",
                        group.getId(), "em-creator")
                        .header("X-Username", "em-creator"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));
    }

    @Test
    void outOfRangeLimitMapsToBadRequest() throws Exception {
        var group = conversationService.createGroup(
                "em-limit", List.of("em-l1", "em-l2"), "Limit group");

        // сверх максимума спеки (maximum: 100) — отсекает валидация контроллера
        mockMvc.perform(get("/api/conversations/{id}/messages", group.getId())
                        .param("limit", "101")
                        .header("X-Username", "em-limit"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // ноль проходит сквозь спеку, но отсекает бизнес-правило пагинации
        mockMvc.perform(get("/api/conversations/{id}/messages", group.getId())
                        .param("limit", "0")
                        .header("X-Username", "em-limit"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    @Test
    void domainRuleViolationMapsToBadRequest() throws Exception {
        // группа требует минимум двух участников помимо создателя
        mockMvc.perform(post("/api/conversations/group")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Username", "em-user")
                        .content("{\"usernames\":[\"em-one\"],\"title\":\"Too small\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }
}
