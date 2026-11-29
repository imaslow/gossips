-- Схема сервиса: Liquibase проливает объекты и DATABASECHANGELOG в security
-- (см. spring.liquibase.default-schema/liquibase-schema). Схему Liquibase
-- не создаёт — только вручную, как здесь, или init-скриптом БД.
CREATE SCHEMA IF NOT EXISTS security;
