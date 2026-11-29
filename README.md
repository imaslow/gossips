# Gossips

Мессенджер с end-to-end шифрованием: микросервисный бэкенд на Java 21 / Spring Boot и
SPA-фронтенд на React. Сообщения шифруются на устройстве отправителя (AES-GCM с эфемерными
ключами, identity-ключи ECDH P-256 живут в браузере и наружу не уходят) — сервер хранит
и маршрутизирует только шифротекст.

## Возможности

- Регистрация и вход по логину/паролю; JWT access + refresh с ротацией.
- Личные диалоги 1-на-1 и групповые беседы с ролями (admin/member).
- Управление составом группы: добавление (любой участник), исключение (админ или сам себя),
  передача прав; единственный админ не может выйти без передачи прав (409).
- E2E-шифрование всех сообщений; публикация публичного ключа; сверка отпечатков (safety number).
- Профили (displayName, bio) и контакты.
- Realtime по WebSocket: новые сообщения, «печатает…», статусы прочтения, события группы.
- Курсорная пагинация истории, непрочитанные счётчики.
- Системные сообщения группы (создание/вступление/выход/роли) — граница истории для новых
  участников отображается явно («зашифровано до вашего вступления»).

## Архитектура

```mermaid
flowchart LR
    subgraph client["Браузер (React)"]
        UI["gossips-web"]
        KEYS["E2E-ключи:<br/>WebCrypto, IndexedDB"]
        UI --- KEYS
    end

    subgraph compose["docker compose"]
        WEB["web :7100<br/>nginx: статика + /api + /ws"]
        GW["gateway :8080<br/>JWT-гейт, единая точка входа"]
        SEC["security :8081<br/>регистрация, логин, refresh"]
        APP["app :8082<br/>диалоги, сообщения, профили,<br/>контакты, ключи, WebSocket"]
        DB[("postgres :5434<br/>gossips · gossips_app")]

        UI --> WEB
        WEB -->|"/api"| GW
        UI -->|"/ws"| WEB
        WEB -->|"/ws прокси"| APP
        GW -->|"/api/security/*"| SEC
        GW -->|"остальное /api, X-Username"| APP
        SEC --> DB
        APP --> DB
    end
```

Принципы (подробно — [docs/GUIDE.md](docs/GUIDE.md)):

- **API-first**: контракты в `src/main/resources/openapi/*.yml`, контроллеры генерируются
  из спеки, DTO живут в модуле `common`.
- **Доверие внутри кластера**: JWT проверяет только gateway, дальше identity передаётся
  заголовком `X-Username`; бэкенд-сервисы недоступны снаружи.
- **Слои**: adapter/in (контроллеры) → service (интерфейсы) → adapter/out (jOOQ-репозитории,
  RestClient). Контроллеры не содержат бизнес-логики.
- **Две БД, две миграционные системы**: security — Liquibase (XML-чейнджсеты + SQL),
  app — Flyway (V1…V8); jOOQ-код генерируется из миграций при сборке.

## Модули

| Модуль          | Назначение                                                        |
| --------------- | ----------------------------------------------------------------- |
| `common`        | Сгенерированные DTO и константы путей (ApiPaths) из openapi-спек   |
| `gossips-security` | Регистрация/логин/refresh, хеширование паролей (BCrypt), БД `gossips` |
| `gossips-app`   | Диалоги, сообщения, профили, контакты, E2E-ключи, WebSocket, БД `gossips_app` |
| `gossips-gateway` | Единая точка входа: валидация JWT, проксирование в security/app  |
| `gossips-web`   | React + Vite + Tailwind клиент (WebCrypto E2E)                     |

## Быстрый старт

Требования: Docker с поддержкой compose-плагина.

```bash
docker compose up --build
```

Открыть http://localhost:7100 — регистрация по любому свободному логину (минимум 3 символа)
и паролю (минимум 8 символов). Для проверки переписки заведите второго пользователя
в инкогнито-окне.

Переменные окружения (см. `docker-compose.yml`): `JWT_SECRET` — секрет подписи токенов
(дефолт только для локального запуска).

## Локальная разработка

1. Поднять Postgres: `docker compose up -d postgres` (порт 5434, БД `gossips` и `gossips_app`
   создаются скриптом `docker/init-databases.sh`).
2. Бэкенд: `./mvnw verify` (юнит- и интеграционные тесты, jOOQ-кодоген из миграций).
   Запуск сервисов по одному:
   ```bash
   DB_URL=jdbc:postgresql://localhost:5434/gossips      java -jar gossips-security/target/*.jar   # :8081
   DB_URL=jdbc:postgresql://localhost:5434/gossips_app  java -jar gossips-app/target/*.jar        # :8082
   java -jar gossips-gateway/target/*.jar                                                          # :8080
   ```
3. Фронтенд: `cd gossips-web && npm run dev` — http://localhost:7100, `/api` и `/ws`
   проксируются на gateway/app (см. `vite.config.ts`).

## Тесты

- `./mvnw verify` — все модули: интеграционные тесты на Testcontainers-Postgres
  (security: потоки аутентификации; app: диалоги, роли, ключи, контакты).
- E2E — playwright-core + локальный Chrome против поднятого стека
  (регистрация → диалоги → группы → роли → системные события, проверяются
  шифрование, realtime и границы истории).

## Документация

- [docs/GUIDE.md](docs/GUIDE.md) — главный гайд: потоки (регистрация, сообщение, realtime,
  E2E), принципы, конфигурация, чек-лист перед новой фичей.
