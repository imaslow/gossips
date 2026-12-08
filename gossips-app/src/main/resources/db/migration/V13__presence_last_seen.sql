-- Присутствие: время последнего ухода офлайн (NULL — данных ещё не было).
ALTER TABLE "profiles" ADD COLUMN "last_seen" TIMESTAMP WITH TIME ZONE;
