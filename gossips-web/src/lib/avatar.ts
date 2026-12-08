/**
 * Детерминированный цвет аватара по имени: один и тот же пользователь
 * одинаково выглядит у всех собеседников. Hue из хэша имени, мягкая
 * насыщенность/яркость под тёмную тему.
 */
export function avatarStyle(name: string): { backgroundColor: string; color: string } {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const hue = ((hash % 360) + 360) % 360;
  return {
    backgroundColor: `hsl(${hue} 45% 22%)`,
    color: `hsl(${hue} 70% 72%)`,
  };
}

/**
 * Аватары отдаются через gateway с проверкой токена — в <img src> не
 * вставить. Качаем тело сами и кэшируем object URL по логину: одна
 * сетевая загрузка на пользователя за жизнь страницы, перерисовки
 * идут из памяти. 404 (аватар не установлен) — null без повторных
 * запросов.
 */
import { getValidAccessToken } from "./session";

const avatarUrlCache = new Map<string, Promise<string | null>>();

type AvatarListener = (username: string) => void;
const listeners = new Set<AvatarListener>();

/** Подписка на смену/удаление аватара (invalidateAvatar). Возвращает отписку. */
export function onAvatarChanged(listener: AvatarListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveAvatarUrl(username: string): Promise<string | null> {
  const cached = avatarUrlCache.get(username);
  if (cached) {
    return cached;
  }
  const promise = (async (): Promise<string | null> => {
    const token = await getValidAccessToken();
    const response = await fetch(`/api/profiles/${encodeURIComponent(username)}/avatar`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return URL.createObjectURL(await response.blob());
  })();
  avatarUrlCache.set(username, promise);
  return promise;
}

/** Сбрасывает кэш аватара после загрузки/удаления — следующий resolve пойдёт в сеть. */
export function invalidateAvatar(username: string): void {
  const cached = avatarUrlCache.get(username);
  if (cached) {
    void cached.then((url) => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    });
    avatarUrlCache.delete(username);
  }
  listeners.forEach((listener) => listener(username));
}
