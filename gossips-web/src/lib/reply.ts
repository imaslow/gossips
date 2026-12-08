/**
 * Ответы/цитирование: обёртка поверх тела сообщения (как у вложений).
 *
 * Тело ответа — это обычное тело (текст или JSON вложения), упакованное ещё
 * в один JSON-конверт с дискриминатором t=REPLY_TYPE:
 *
 *   { "t": "r1", "r": { "id", "u", "x" }, "b": <тело: строка текста или JSON вложения> }
 *
 * id — серверный якорь (reply_to_id), u — логин автора цитаты, x — срез текста
 * (до QUOTE_SNIPPET_MAX символов). Сервер снаружи видит только reply_to_id.
 */

export const REPLY_TYPE = "r1";

/** Максимальная длина среза цитаты, символов. */
export const QUOTE_SNIPPET_MAX = 200;

/** Ссылка на цитируемое сообщение — то, что едёт в конверт вместе с телом. */
export interface QuoteRef {
  /** id цитируемого сообщения (серверный reply_to_id). */
  id: string;
  /** Логин автора цитируемого сообщения. */
  u: string;
  /** Срез текста цитаты для превью. */
  x: string;
}

export interface ParsedReply {
  quote: QuoteRef;
  /** Тело ответа: строка текста либо JSON вложения (см. lib/attachments). */
  body: string;
}

/** Оборачивает тело ответа в конверт цитаты. Без цитаты возвращает тело как есть. */
export function buildReplyMessage(body: string, quote?: QuoteRef | null): string {
  if (!quote) {
    return body;
  }
  return JSON.stringify({ t: REPLY_TYPE, r: quote, b: body });
}

/** Разбирает конверт ответа; null — обычное сообщение или неразборчивый JSON. */
export function parseReplyText(plain: string): ParsedReply | null {
  if (!plain.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(plain) as { t?: unknown; r?: unknown; b?: unknown };
    if (
      parsed.t !== REPLY_TYPE ||
      typeof parsed.b !== "string" ||
      typeof parsed.r !== "object" ||
      parsed.r === null
    ) {
      return null;
    }
    const r = parsed.r as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.u !== "string" || typeof r.x !== "string") {
      return null;
    }
    return { quote: { id: r.id, u: r.u, x: r.x }, body: parsed.b };
  } catch {
    return null;
  }
}
