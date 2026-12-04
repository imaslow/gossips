-- Вложения сообщений. Сервер хранит только шифротекст (AES-GCM на случайном
-- file key клиента) — plaintext и ключ никогда не покидают устройства.
-- Привязка к сообщению не делается: content сообщения (E2E) сам ссылается на
-- attachment по id, сервер эту связь не видит. Доступ — только участникам диалога.
CREATE TABLE "attachments" (
    "id"              UUID                     PRIMARY KEY,
    "conversation_id" UUID                     NOT NULL REFERENCES "conversations" ("id"),
    "username"        VARCHAR(64)              NOT NULL,
    "file_name"       VARCHAR(512)             NOT NULL,
    "mime_type"       VARCHAR(255)             NOT NULL,
    "byte_size"       BIGINT                   NOT NULL,
    "ciphertext"      BYTEA                    NOT NULL,
    "created_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX "attachments_conversation_id_idx" ON "attachments" ("conversation_id");
