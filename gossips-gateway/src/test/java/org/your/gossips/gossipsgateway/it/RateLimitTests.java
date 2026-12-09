package org.your.gossips.gossipsgateway.it;

import org.junit.jupiter.api.Test;
import org.your.gossips.common.ApiPaths;

import java.util.UUID;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.stubFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Rate limiting auth-эндпоинтов: бакет на клиентский IP (первый хоп X-Forwarded-For),
 * лимит попыток, а не успехов. У каждого теста свой IP — бакеты хранятся в памяти JVM.
 */
class RateLimitTests extends GatewayIT {

    private static final String BODY = """
            {"username":"alice","password":"pass-12345"}""";

    @Test
    void loginBurstHitsLimitAndReturns429() throws Exception {
        stubLoginUnauthorized();
        String ip = "10.77.1." + uniqueOctet();

        for (int i = 0; i < 5; i++) {
            login(ip).andExpect(status().isUnauthorized());
        }
        // шестая попытка с того же IP — бакет (5) исчерпан
        login(ip)
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"))
                .andExpect(header().string("Retry-After", "60"));

        // downstream получил ровно 5 запросов, шестой обрезан на gateway
        verify(5, postRequestedFor(urlPathEqualTo(ApiPaths.Auth.LOGIN)));
    }

    @Test
    void differentIpHasOwnBucket() throws Exception {
        stubLoginUnauthorized();
        String ip = "10.77.2." + uniqueOctet();

        for (int i = 0; i < 5; i++) {
            login(ip).andExpect(status().isUnauthorized());
        }
        // другой IP — независимый бакет, лимит не сработал
        login("10.77.3." + uniqueOctet()).andExpect(status().isUnauthorized());
    }

    @Test
    void loginLimitDoesNotAffectOtherGroups() throws Exception {
        String ip = "10.77.4." + uniqueOctet();

        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.LOGIN))
                .willReturn(aResponse().withStatus(401)));
        for (int i = 0; i < 5; i++) {
            login(ip).andExpect(status().isUnauthorized());
        }
        login(ip).andExpect(status().isTooManyRequests());

        // register — другая группа бакетов, тот же IP не ограничен
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.REGISTER))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"token":"t","refreshToken":"r","username":"alice"}""")));
        mvc.perform(post(ApiPaths.Auth.REGISTER)
                        .header("X-Forwarded-For", ip)
                        .contentType("application/json")
                        .content(BODY))
                .andExpect(status().isOk());
    }

    private org.springframework.test.web.servlet.ResultActions login(String ip) throws Exception {
        return mvc.perform(post(ApiPaths.Auth.LOGIN)
                .header("X-Forwarded-For", ip)
                .contentType("application/json")
                .content(BODY));
    }

    private void stubLoginUnauthorized() {
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.LOGIN))
                .willReturn(aResponse()
                        .withStatus(401)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"code":"INVALID_CREDENTIALS","message":"Invalid username or password"}""")));
    }

    /** Уникальный последний октет IP — изоляция бакетов между тестами на общей JVM. */
    private int uniqueOctet() {
        return 1 + Math.floorMod(UUID.randomUUID().hashCode(), 200);
    }
}
