import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { avatarStyle, onAvatarChanged, resolveAvatarUrl } from "@/lib/avatar";

interface UserAvatarProps {
  /** Чей аватар показать; пусто — только инициалы (групповые диалоги). */
  username?: string | null;
  /** Имя для цвета фона и буквы-инициала. */
  label: string;
  className?: string;
  textClassName?: string;
}

/**
 * Аватар пользователя: фото поверх цветных инициалов. Фото грузится
 * из кэша (см. lib/avatar); пока грузится или если аватар не установлен,
 * видны инициалы — макет не прыгает. На загрузку/удаление своего аватара
 * подписывается и перерисовывается.
 */
export default function UserAvatar({ username, label, className, textClassName }: UserAvatarProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!username) {
      setUrl(null);
      return;
    }
    let alive = true;
    resolveAvatarUrl(username)
      .then((resolved) => {
        if (alive) {
          setUrl(resolved);
        }
      })
      .catch(() => {
        if (alive) {
          setUrl(null);
        }
      });
    // Смена аватара в этом браузере — сбрасывает кэш, оповещаем
    const unsubscribe = onAvatarChanged((changed) => {
      if (changed === username) {
        resolveAvatarUrl(username)
          .then((resolved) => {
            if (alive) {
              setUrl(resolved);
            }
          })
          .catch(() => {
            if (alive) {
              setUrl(null);
            }
          });
      }
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [username]);

  return (
    <Avatar className={className}>
      {url && <AvatarImage src={url} alt="" />}
      <AvatarFallback style={avatarStyle(label)} className={textClassName}>
        {(label || "?").slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
