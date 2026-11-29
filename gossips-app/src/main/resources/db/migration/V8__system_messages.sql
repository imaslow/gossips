-- Системные сообщения: события группы (создание, вступление, выход, исключение, роли).
-- Пишутся сервером (system=true, encrypted=false), едут через обычную пагинацию и realtime.
-- Клиенты их не шлют: флага system нет в MessageRequest.
ALTER TABLE "messages"
    ADD COLUMN "system" BOOLEAN NOT NULL DEFAULT false;
