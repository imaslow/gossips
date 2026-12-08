-- Инвайт-ссылки групп: код приглашения, по которому любой пользователь
-- сервиса вступает в группу. Каскад от диалога: группу удалили — коды с ней.
CREATE TABLE "invites" (
    "code"            VARCHAR(32)              PRIMARY KEY,
    "conversation_id" UUID                     NOT NULL REFERENCES "conversations" ("id") ON DELETE CASCADE,
    "created_by"      VARCHAR(64)              NOT NULL,
    "created_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);
CREATE INDEX "invites_conversation_idx" ON "invites" ("conversation_id");
