-- Аватары профилей. Отдельная таблица: профили существуют лениво,
-- аватар же может быть загружен только существующему профилю.
-- Каскадное удаление: с профилем умирает и его картинка.
CREATE TABLE "avatars" (
    "username"   VARCHAR(64)              PRIMARY KEY REFERENCES "profiles" ("username") ON DELETE CASCADE,
    "mime_type"  TEXT                     NOT NULL,
    "byte_size"  BIGINT                   NOT NULL,
    "data"       BYTEA                    NOT NULL,
    "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);
