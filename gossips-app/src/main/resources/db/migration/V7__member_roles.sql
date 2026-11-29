-- Роли участников группы: admin управляет составом и ролями, member — обычный участник.
-- Создатель группы становится первым админом (backfill по conversations.created_by).
ALTER TABLE "conversation_members"
    ADD COLUMN "role" VARCHAR(16) NOT NULL DEFAULT 'member';

ALTER TABLE "conversation_members"
    ADD CONSTRAINT "conversation_members_role_check" CHECK ("role" IN ('admin', 'member'));

UPDATE "conversation_members"
SET "role" = 'admin'
WHERE ("conversation_id", "username") IN (
    SELECT "id", "created_by" FROM "conversations"
);
