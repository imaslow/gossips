-- Мульти-девайс: директория публичных ключей становится по-устройственной.
-- Каждое устройство (браузер) аккаунта хранит здесь свою identity-пару;
-- отправитель запечатывает копию сеансового ключа под КАЖДОЕ устройство получателя,
-- поэтому сообщение читается на любом его устройстве.
-- Приватные ключи на сервере никогда не хранятся — только опубликованные публичные.
-- Колонки под X3DH закладываем сразу, заполнятся отдельным этапом безопасности.
CREATE TABLE "user_devices" (
    "username"         VARCHAR(64)              NOT NULL,
    "device_id"        UUID                     NOT NULL,
    "public_key"       TEXT                     NOT NULL,  -- base64, публичный ключ устройства
    "fingerprint"      VARCHAR(64)              NOT NULL,  -- отпечаток ключа (sha256, base64url) — для safety number
    "label"            VARCHAR(64),                       -- человекочитаемое имя устройства
    "signed_prekey"    TEXT,                              -- X3DH: зарезервировано
    "prekey_signature" TEXT,                            -- X3DH: зарезервировано
    "created_at"       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "last_seen_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("username", "device_id")
);

CREATE INDEX "user_devices_username_idx" ON "user_devices" ("username");

-- Существующий ключ каждого пользователя становится его устройством №1 — переписки не ломаются.
INSERT INTO "user_devices" ("username", "device_id", "public_key", "fingerprint", "created_at", "last_seen_at")
SELECT "username", gen_random_uuid(), "public_key", "fingerprint", "created_at", "updated_at"
FROM "user_keys";

-- Кто чей ключ верифицировал. Привязка к устройству и отпечатку:
-- смена ключа на устройстве автоматически делает верификацию недействительной.
ALTER TABLE "key_verifications" RENAME TO "key_verifications_legacy";

CREATE TABLE "key_verifications" (
    "verifier_username" VARCHAR(64)              NOT NULL,
    "verified_username" VARCHAR(64)              NOT NULL,
    "device_id"         UUID                     NOT NULL,
    "fingerprint"     VARCHAR(64)              NOT NULL,
    "verified_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("verifier_username", "verified_username", "device_id")
);

-- Верификации переносим на устройство №1 владельца верифицированного ключа
-- (других устройств на момент миграции не существует).
INSERT INTO "key_verifications" ("verifier_username", "verified_username", "device_id", "fingerprint", "verified_at")
SELECT l."verifier_username", l."verified_username", d."device_id", l."fingerprint", l."verified_at"
FROM "key_verifications_legacy" l
JOIN "user_devices" d ON d."username" = l."verified_username";

DROP TABLE "key_verifications_legacy";
DROP TABLE "user_keys";
