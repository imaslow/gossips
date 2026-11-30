-- X3DH-директория публичных ключей: по-устройственная. Каждое устройство (браузер)
-- аккаунта хранит здесь публичные части своей identity-пары, signed prekey (с подписью)
-- и подписывающего ключа (ECDSA P-256) — отправитель проверяет по ней, что signed prekey
-- действительно принадлежит устройству, а не подсунут сервером. Одноразовые prekeys
-- лежат в user_prekeys: выдаются отправителю один раз и сразу удаляются —
-- повторное использование невозможно физически. Приватные ключи на сервере
-- никогда не хранятся — только то, что клиент опубликовал.
CREATE TABLE "user_devices" (
    "username"         VARCHAR(64)              NOT NULL,
    "device_id"        UUID                     NOT NULL,
    "public_key"       TEXT                     NOT NULL,  -- base64, identity-публичный ключ устройства (ECDH P-256)
    "fingerprint"      VARCHAR(64)              NOT NULL,  -- отпечаток ключа (sha256, base64url) — для safety number
    "label"            VARCHAR(64),                       -- человекочитаемое имя устройства
    "signed_prekey"    TEXT,                              -- X3DH: среднесрочный подписанный prekey (base64)
    "prekey_signature" TEXT,                              -- X3DH: подпись signed prekey ключом signing (base64)
    "signing_public_key" TEXT,                            -- X3DH: подписывающий ключ устройства (base64)
    "created_at"       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "last_seen_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("username", "device_id")
);

CREATE INDEX "user_devices_username_idx" ON "user_devices" ("username");

CREATE TABLE "user_prekeys" (
    "username"   VARCHAR(64)              NOT NULL,
    "device_id"  UUID                     NOT NULL,
    "key_id"     UUID                     NOT NULL,
    "public_key" TEXT                     NOT NULL,  -- base64, публичный ключ одноразового prekey
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("device_id", "key_id")
);

CREATE INDEX "user_prekeys_owner_idx" ON "user_prekeys" ("username", "device_id");

-- Кто чей ключ верифицировал. Привязка к устройству и отпечатку:
-- смена ключа на устройстве автоматически делает верификацию недействительной.
CREATE TABLE "key_verifications" (
    "verifier_username" VARCHAR(64)              NOT NULL,
    "verified_username" VARCHAR(64)              NOT NULL,
    "device_id"         UUID                     NOT NULL,
    "fingerprint"       VARCHAR(64)              NOT NULL,
    "verified_at"       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY ("verifier_username", "verified_username", "device_id")
);
