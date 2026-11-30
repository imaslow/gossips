-- Диалоги: pair (1-на-1, ровно 2 участника, уникальность пары — на уровне приложения)
-- и group (название, создатель). Участники — строки в conversation_members.
CREATE TABLE "conversations" (
    "id"         UUID                     PRIMARY KEY,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "type"       VARCHAR(16)              NOT NULL DEFAULT 'pair',
    "title"      VARCHAR(128),
    "created_by" VARCHAR(64)
);

ALTER TABLE "conversations"
    ADD CONSTRAINT "conversations_type_check" CHECK ("type" IN ('pair', 'group'));

CREATE TABLE "conversation_members" (
    "conversation_id" UUID                     NOT NULL REFERENCES "conversations" ("id") ON DELETE CASCADE,
    "username"        VARCHAR(64)              NOT NULL,
    "joined_at"       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "role"            VARCHAR(16)              NOT NULL DEFAULT 'member',
    PRIMARY KEY ("conversation_id", "username")
);

-- Роли: admin управляет составом и ролями, member — обычный участник.
-- Создатель группы становится первым админом на уровне приложения.
ALTER TABLE "conversation_members"
    ADD CONSTRAINT "conversation_members_role_check" CHECK ("role" IN ('admin', 'member'));

CREATE INDEX "conversation_members_username_idx" ON "conversation_members" ("username");
-- Идентификаторы в кавычках: jOOQ DDLDatabase парсит миграции через H2,
-- которая по умолчанию приводит имена к верхнему регистру, а PostgreSQL хранит их в нижнем.
