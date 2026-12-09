import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import UserAvatar from "@/components/UserAvatar";
import { api, ApiError } from "@/lib/api";
import { invalidateAvatar, resolveAvatarUrl } from "@/lib/avatar";
import { IMAGE_MIME_PREFIX } from "@/lib/attachments";
import { useAuth } from "@/hooks/use-auth";
import { getValidAccessToken } from "@/lib/session";
import type { Profile } from "@/lib/types";

/** Потолок тела аватара — зеркалит дефолт gossips.avatars.max-bytes в app-сервисе. */
const MAX_AVATAR_BYTES = 1_048_576;
/** Минимальная длина пароля — зеркалит minLength в спеке. */
const MIN_PASSWORD_LENGTH = 8;
/** Пауза перед принудительным выходом после смены пароля — успеть прочитать сообщение. */
const PASSWORD_DONE_LOGOUT_DELAY_MS = 2_000;

interface ProfileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** После сохранения — перечитать диалоги (displayName/аватар в списках). */
  onSaved: () => void;
}

/**
 * Редактирование собственного профиля: отображаемое имя (обязательно), bio и аватар.
 * Username из JWT менять нельзя. Аватар грузится отдельно от JSON-сохранения —
 * файл уходит сразу, без кнопки «Сохранить».
 */
export default function ProfileDialog({ open, onOpenChange, onSaved }: ProfileDialogProps) {
  const { session, logout } = useAuth();
  const username = session?.username ?? "";
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordDone, setPasswordDone] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setAvatarError(null);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError(null);
    setPasswordDone(false);
    api<Profile>("/api/profiles/me")
      .then((profile) => {
        setDisplayName(profile.displayName);
        setBio(profile.bio ?? "");
      })
      .catch(() => setError("Не удалось загрузить профиль"));
    if (username) {
      resolveAvatarUrl(username)
        .then(setAvatarUrl)
        .catch(() => setAvatarUrl(null));
    }
  }, [open, username]);

  const save = async () => {
    if (busy || !displayName.trim()) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api<Profile>("/api/profiles/me", {
        method: "PUT",
        body: { displayName: displayName.trim(), bio: bio.trim() || undefined },
      });
      onSaved();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить профиль");
    } finally {
      setBusy(false);
    }
  };

  const uploadAvatar = async (file: File) => {
    if (avatarBusy) {
      return;
    }
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      if (file.size > MAX_AVATAR_BYTES) {
        throw new Error("Файл больше 1 МБ — выберите изображение меньше");
      }
      const form = new FormData();
      form.append("file", file, file.name);
      const token = await getValidAccessToken();
      const response = await fetch("/api/profiles/me/avatar", {
        method: "PUT",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try {
          const body = (await response.json()) as { message?: string };
          if (body.message) {
            message = body.message;
          }
        } catch {
          // тела нет — оставляем "HTTP <status>"
        }
        throw new Error(message);
      }
      invalidateAvatar(username);
      setAvatarUrl(await resolveAvatarUrl(username));
      onSaved();
    } catch (e) {
      setAvatarError(e instanceof Error ? e.message : "Не удалось загрузить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async () => {
    if (avatarBusy) {
      return;
    }
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api("/api/profiles/me/avatar", { method: "DELETE" });
      invalidateAvatar(username);
      setAvatarUrl(null);
      onSaved();
    } catch (e) {
      setAvatarError(e instanceof ApiError ? e.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const changePassword = async () => {
    if (passwordBusy || passwordDone) {
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(`Новый пароль — минимум ${MIN_PASSWORD_LENGTH} символов`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Новый пароль и повтор не совпадают");
      return;
    }
    setPasswordBusy(true);
    setPasswordError(null);
    try {
      await api("/api/auth/password", {
        method: "POST",
        body: { currentPassword, newPassword },
      });
      setPasswordDone(true);
      // Сервер отозвал все сессии — выходим, чуть раньше показав сообщение
      setTimeout(() => void logout(), PASSWORD_DONE_LOGOUT_DELAY_MS);
    } catch (e) {
      setPasswordError(e instanceof ApiError ? e.message : "Не удалось сменить пароль");
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Профиль</DialogTitle>
          <DialogDescription>
            Отображаемое имя и фото видят собеседники в списках диалогов и переписке.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex items-center gap-4">
            <UserAvatar username={username} label={displayName || username} className="size-14" />
            <div className="space-y-2">
              <Input
                id="profile-avatar"
                type="file"
                accept={`${IMAGE_MIME_PREFIX}*`}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) {
                    void uploadAvatar(file);
                  }
                }}
              />
              <div className="flex gap-2">
                <Label
                  htmlFor="profile-avatar"
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-input bg-transparent px-3 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {avatarBusy ? "Подождите…" : avatarUrl ? "Сменить фото" : "Добавить фото"}
                </Label>
                {avatarUrl && (
                  <Button type="button" variant="ghost" size="sm" disabled={avatarBusy} onClick={() => void removeAvatar()}>
                    Удалить
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Изображение до 1 МБ.</p>
              {avatarError && (
                <p role="alert" className="text-sm text-destructive">{avatarError}</p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-name">Отображаемое имя</Label>
            <Input
              id="profile-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              minLength={1}
              maxLength={64}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-bio">О себе</Label>
            <Textarea
              id="profile-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={500}
              rows={3}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">{error}</p>
          )}
          <div className="flex justify-end">
            <Button type="submit" disabled={busy || !displayName.trim()}>
              {busy ? "Подождите…" : "Сохранить"}
            </Button>
          </div>
        </form>
        <div className="mt-4 space-y-3 border-t pt-4">
          <div>
            <h3 className="text-sm font-medium">Смена пароля</h3>
            <p className="text-xs text-muted-foreground">
              После смены все сессии будут завершены — потребуется повторный вход.
            </p>
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void changePassword();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="password-current">Текущий пароль</Label>
              <Input
                id="password-current"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password-new">Новый пароль</Label>
              <Input
                id="password-new"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={100}
                autoComplete="new-password"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password-confirm">Повторите новый пароль</Label>
              <Input
                id="password-confirm"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={100}
                autoComplete="new-password"
                required
              />
            </div>
            {passwordError && (
              <p role="alert" className="text-sm text-destructive">{passwordError}</p>
            )}
            {passwordDone && (
              <p className="text-sm text-primary">Пароль изменён. Выполняется выход — войдите заново с новым паролем.</p>
            )}
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="secondary"
                disabled={passwordBusy || passwordDone || !currentPassword || !newPassword || !confirmPassword}
              >
                {passwordBusy ? "Подождите…" : "Сменить пароль"}
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
