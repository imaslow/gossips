-- Ответы/цитирование: якорь reply_to_id связывает сообщение с оригиналом.
-- Текст цитаты в открытом виде не хранится — он едёт внутри E2E-конверта
-- (как caption вложений), сервер видит только ссылку для целостности и навигации.
ALTER TABLE "messages" ADD COLUMN "reply_to_id" UUID REFERENCES "messages" ("id");

CREATE INDEX "messages_reply_to_idx" ON "messages" ("reply_to_id");
