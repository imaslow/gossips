#!/bin/sh
# Срабатывает на первый старт контейнера (пустой volume).
# app (сообщения + профили) живёт в отдельной БД, чтобы не смешиваться
# с Liquibase-историей security и будущими миграциями.
# Каждому сервису — своя схема: мигратор проливает в неё и таблицы, и свою
# историю (databasechangelog / flyway_schema_history), public остаётся пустым.
set -e
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "CREATE DATABASE gossips_app;"

# Схема security в БД security-сервиса (POSTGRES_DB=gossips)
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "CREATE SCHEMA IF NOT EXISTS security;"

# Схема app в БД app-сервиса
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d gossips_app \
    -c "CREATE SCHEMA IF NOT EXISTS app;"
