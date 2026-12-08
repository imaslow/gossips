-- Реакции на сообщения: один участник может поставить один и тот же эмодзи
-- только один раз (UNIQUE по username+message+emoji). Своё повторное добавление —
-- no-op, удаление отсутствующей реакции — no-op; клиент переключает по WS-событию.
CREATE TABLE "message_reactions" (
    "id" UUID PRIMARY KEY,
    "message_id" UUID NOT NULL REFERENCES "messages" ("id") ON DELETE CASCADE,
    "username" VARCHAR(64) NOT NULL,
    "emoji" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "uq_message_reactions_user_msg_emoji" UNIQUE ("username", "message_id", "emoji")
);

CREATE INDEX "idx_message_reactions_message" ON "message_reactions" ("message_id");
