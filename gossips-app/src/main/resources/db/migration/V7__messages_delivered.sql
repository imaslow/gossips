-- Доставка сообщений: delivered_at NULL — собеседник ещё не получил (offline,
-- не открыл диалог). Ставится первым receipt-клиентом получателя, дальше read_at
-- перекрывает («прочитано» всегда означает «доставлено»).
ALTER TABLE "messages" ADD COLUMN "delivered_at" TIMESTAMP WITH TIME ZONE;
