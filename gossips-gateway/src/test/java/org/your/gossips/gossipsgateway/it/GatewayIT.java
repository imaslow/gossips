package org.your.gossips.gossipsgateway.it;

import com.github.tomakehurst.wiremock.WireMockServer;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;

/**
 * База для интеграционных тестов gateway: downstream-сервисы (security/app)
 * подменяются одним WireMock на случайном порту — пути различаются по префиксам
 * (/api/auth/* у security, остальное у app), конфликта стабов нет.
 * Singleton-статик: контейнер поднимается один раз на JVM, Spring-контекст
 * не протухает между классами-наследниками (см. PostgresIT в gossips-app).
 */
@SpringBootTest
@AutoConfigureMockMvc
public abstract class GatewayIT {

    protected static final WireMockServer WIREMOCK = startWireMock();

    @Autowired
    protected MockMvc mvc;

    @DynamicPropertySource
    static void clients(DynamicPropertyRegistry registry) {
        registry.add("gossips.clients.security", WIREMOCK::baseUrl);
        registry.add("gossips.clients.app", WIREMOCK::baseUrl);
    }

    /** Тесты делят один сервер — между ними чистим и стабы, и журнал запросов. */
    @BeforeEach
    void resetWiremock() {
        WIREMOCK.resetAll();
    }

    private static WireMockServer startWireMock() {
        WireMockServer server = new WireMockServer(options().dynamicPort());
        server.start();
        // Статический DSL (stubFor/verify) по умолчанию смотрит на 8080 —
        // привязываем его к реальному динамическому порту сервера
        com.github.tomakehurst.wiremock.client.WireMock.configureFor("localhost", server.port());
        return server;
    }
}
