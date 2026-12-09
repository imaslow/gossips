package org.your.gossips.gossipsgateway.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.your.gossips.common.ApiHeaders;
import org.your.gossips.common.ApiPaths;
import org.your.gossips.common.security.JwtService;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.equalToJson;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.stubFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Маршрутизация gateway: auth уходит в security, сессионные запросы — в app
 * с identity-заголовком, невалидный токен гасится локально без downstream-вызова.
 */
class GatewayRoutingTests extends GatewayIT {

    @Autowired
    private JwtService jwtService;

    @Test
    void registerForwardsBodyToSecurity() throws Exception {
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.REGISTER))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"token":"t-access","refreshToken":"t-refresh","username":"alice"}""")));

        mvc.perform(post(ApiPaths.Auth.REGISTER)
                        .contentType("application/json")
                        .content("""
                                {"username":"alice","password":"pass-12345"}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("alice"))
                .andExpect(jsonPath("$.token").value("t-access"));

        verify(postRequestedFor(urlPathEqualTo(ApiPaths.Auth.REGISTER))
                .withRequestBody(equalToJson("""
                        {"username":"alice","password":"pass-12345"}""")));
    }

    @Test
    void conversationsRejectInvalidTokenWithoutDownstreamCall() throws Exception {
        mvc.perform(get(ApiPaths.Conversations.BASE)
                        .header("Authorization", "Bearer not-a-token"))
                .andExpect(status().isUnauthorized());

        // downstream не дёргаем: отказ на локальной проверке JWT
        verify(0, getRequestedFor(urlPathEqualTo(ApiPaths.Conversations.BASE)));
    }

    @Test
    void conversationsForwardUsernameHeaderToApp() throws Exception {
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .get(urlPathEqualTo(ApiPaths.Conversations.BASE))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("[]")));

        String token = jwtService.generateToken("alice");

        mvc.perform(get(ApiPaths.Conversations.BASE)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());

        // Identity из JWT прокидывается в app заголовком, сам токен дальше не уходит
        verify(getRequestedFor(urlPathEqualTo(ApiPaths.Conversations.BASE))
                .withHeader(ApiHeaders.X_USERNAME, equalTo("alice")));
        verify(0, getRequestedFor(urlPathEqualTo(ApiPaths.Conversations.BASE))
                .withHeader("Authorization", equalTo("Bearer " + token)));
    }

    @Test
    void changePasswordForwardsUsernameHeaderToSecurity() throws Exception {
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.PASSWORD))
                .willReturn(aResponse().withStatus(204)));

        String token = jwtService.generateToken("alice");

        mvc.perform(post(ApiPaths.Auth.PASSWORD)
                        .header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("""
                                {"currentPassword":"pass-12345","newPassword":"new-pass-6789"}"""))
                .andExpect(status().isNoContent());

        verify(postRequestedFor(urlPathEqualTo(ApiPaths.Auth.PASSWORD))
                .withHeader(ApiHeaders.X_USERNAME, equalTo("alice"))
                .withRequestBody(equalToJson("""
                        {"currentPassword":"pass-12345","newPassword":"new-pass-6789"}""")));
        // identity заголовком, сам JWT в security не уходит
        verify(0, postRequestedFor(urlPathEqualTo(ApiPaths.Auth.PASSWORD))
                .withHeader("Authorization", equalTo("Bearer " + token)));
    }

    @Test
    void changePasswordRejectsInvalidTokenWithoutDownstreamCall() throws Exception {
        mvc.perform(post(ApiPaths.Auth.PASSWORD)
                        .header("Authorization", "Bearer not-a-token")
                        .contentType("application/json")
                        .content("""
                                {"currentPassword":"pass-12345","newPassword":"new-pass-6789"}"""))
                .andExpect(status().isUnauthorized());

        verify(0, postRequestedFor(urlPathEqualTo(ApiPaths.Auth.PASSWORD)));
    }

    @Test
    void changePasswordPropagatesDownstreamBadRequest() throws Exception {
        stubFor(com.github.tomakehurst.wiremock.client.WireMock
                .post(urlPathEqualTo(ApiPaths.Auth.PASSWORD))
                .willReturn(aResponse()
                        .withStatus(400)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"code":"INVALID_CREDENTIALS","message":"Current password does not match"}""")));

        String token = jwtService.generateToken("alice");

        mvc.perform(post(ApiPaths.Auth.PASSWORD)
                        .header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("""
                                {"currentPassword":"wrong-pass","newPassword":"new-pass-6789"}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
    }
}
