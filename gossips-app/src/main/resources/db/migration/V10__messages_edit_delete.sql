-- Редактирование и удаление сообщений. edited_at — автор заменил тело (новый
-- E2E-шифротекст, сервер не видит plaintext). deleted_at — удалено для всех:
-- content стирается сразу (приватность), клиенты рисуют надгробие.
ALTER TABLE "messages" ADD COLUMN "edited_at" TIMESTAMP WITH TIME ZONE;
ALTER TABLE "messages" ADD COLUMN "deleted_at" TIMESTAMP WITH TIME ZONE;

-- Только неудалённые — для проверок «редактируемо/реакция возможна».
CREATE INDEX "messages_active_idx" ON "messages" ("conversation_id", "id")
    WHERE "deleted_at" IS NULL;
