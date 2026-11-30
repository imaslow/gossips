-- X3DH-инфраструктура: подписывающий ключ устройства и одноразовые prekeys.
-- Подписывающий ключ (ECDSA P-256) нужен, чтобы отправитель мог убедиться:
-- подписанный prekey действительно принадлежит этому устройству, а не подсунут сервером.
-- Одноразовые prekeys выдаются отправителю один раз и сразу удаляются —
-- повторное использование невозможно физически.
ALTER TABLE "user_devices"
    ADD COLUMN "signing_public_key" TEXT;  -- X3DH: публичный подписывающий ключ устройства (base64)

CREATE TABLE "user_prekeys" (
    "username"   VARCHAR(64)              NOT NULL,
    "device_id"  UUID                     NOT NULL,
    "key_id"     UUID                     NOT NULL,
    "public_key" TEXT                     NOT NULL,  -- base64, публичный ключ одноразового prekey
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("device_id", "key_id")
);

CREATE INDEX "user_prekeys_owner_idx" ON "user_prekeys" ("username", "device_id");
