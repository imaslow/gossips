package org.your.gossips.gossipssecurity.it;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;

/**
 * База для интеграционных тестов gossips-security: PostgreSQL в Docker поднимается один раз
 * на JVM (singleton-статик), Liquibase накатывает changelog на чистую БД, параметры подключения
 * пробрасываются в Spring через @DynamicPropertySource.
 *
 * Singleton вместо @Container: JUnit-расширение Testcontainers останавливает static-контейнер
 * после каждого тестового класса-наследника, а кэшированный Spring-контекст держит старый URL.
 * Контейнер, запущенный вручную, живёт до shutdown-hook Testcontainers — весь прогон на одном.
 */
@SpringBootTest
@AutoConfigureMockMvc
public abstract class PostgresIT {

    static final PostgreSQLContainer<?> POSTGRES = startPostgres();

    @DynamicPropertySource
    static void registerDatasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    private static PostgreSQLContainer<?> startPostgres() {
        PostgreSQLContainer<?> container = new PostgreSQLContainer<>("postgres:17-alpine")
                // Схема security: Liquibase её не создаёт, проливать changelog в неё
                // можно только после ручного создания (как init-скрипт БД в compose).
                // В app-модуле Flyway создаёт схему сам — там init-скрипт не нужен.
                .withInitScript("init-schema.sql");
        container.start();
        return container;
    }
}
