import { useEffect, useState } from "react";
import { Crown, LogOut, UserMinus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import UserAvatar from "@/components/UserAvatar";
import { api, ApiError } from "@/lib/api";
import type { Contact, ConversationMember } from "@/lib/types";

interface MembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  title: string;
  currentUsername: string;
  /** Актуальный состав группы (грузит и перегружает ChatView). */
  members: ConversationMember[] | null;
  /** Перечитать участников и ключи после изменения. */
  onReload: () => void;
  /** Текущий пользователь вышел/был исключён — родитель закрывает чат и список. */
  onLeft: () => void;
}

/**
 * Состав группы и роли. Правила — на сервере (см. ConversationService):
 * добавлять может любой участник, исключать — админ или сам себя,
 * роли меняет админ, единственный админ не выйдет и не понизится (409).
 */
export default function MembersDialog({
  open,
  onOpenChange,
  conversationId,
  title,
  currentUsername,
  members,
  onReload,
  onLeft,
}: MembersDialogProps) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [addTarget, setAddTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Инвайт-ссылка: null — ещё не создавали (или сброс при закрытии). */
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const myRole = members?.find((m) => m.username === currentUsername)?.role;
  const isAdmin = myRole === "admin";
  const memberNames = new Set((members ?? []).map((m) => m.username));
  const addable = (contacts ?? []).filter((c) => !memberNames.has(c.username));

  // Контакты для добавления: любой участник может пригласить нового
  useEffect(() => {
    if (!open) {
      return;
    }
    setAddTarget("");
    setError(null);
    setInviteLink(null);
    setCopied(false);
    api<Contact[]>("/api/contacts")
      .then(setContacts)
      .catch(() => setContacts([]));
  }, [open]);

  const run = async (key: string, action: () => Promise<unknown>) => {
    if (busy) {
      return;
    }
    setBusy(key);
    setError(null);
    try {
      await action();
      setAddTarget("");
      onReload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось выполнить действие");
    } finally {
      setBusy(null);
    }
  };

  const base = `/api/conversations/${conversationId}/members`;

  const addMember = (username: string) =>
    run(`add:${username}`, () => api(`${base}/${encodeURIComponent(username)}`, { method: "POST" }));

  const removeMember = (username: string) =>
    run(`remove:${username}`, async () => {
      await api(`${base}/${encodeURIComponent(username)}`, { method: "DELETE" });
      if (username === currentUsername) {
        onLeft();
      }
    });

  const changeRole = (username: string, role: "admin" | "member") =>
    run(`role:${username}`, () =>
      api(`${base}/${encodeURIComponent(username)}/role`, { method: "PUT", body: { role } }),
    );

  /** Инвайт-код: создаёт любой участник, ссылку удобно переслать кому угодно. */
  const createInviteLink = async () => {
    if (inviteBusy) {
      return;
    }
    setInviteBusy(true);
    setError(null);
    setCopied(false);
    try {
      const ref = await api<{ code: string }>(`/api/conversations/${conversationId}/invites`, {
        method: "POST",
      });
      setInviteLink(`${window.location.origin}/?code=${ref.code}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось создать ссылку-приглашение");
    } finally {
      setInviteBusy(false);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteLink) {
      return;
    }
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      setError("Не удалось скопировать автоматически — выделите ссылку и скопируйте вручную");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Участники — {title}
            {members !== null && <span className="text-muted-foreground"> ({members.length})</span>}
          </DialogTitle>
          <DialogDescription>
            Добавлять участников может любой член группы. Исключать — админ или сам себя.
            Единственный админ не может выйти, пока не передаст права.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-64 overflow-y-auto rounded-lg border">
          {members === null && <p className="p-3 text-sm text-muted-foreground">Загрузка участников…</p>}
          {members?.map((member) => {
            const isSelf = member.username === currentUsername;
            const label = member.displayName || member.username;
            const isTargetAdmin = member.role === "admin";
            return (
              <div key={member.username} className="flex items-center gap-3 p-2.5">
                <UserAvatar username={member.username} label={label} className="size-8" textClassName="text-xs" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{label}</span>
                    {isTargetAdmin && (
                      <span className="flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                        <Crown className="size-3" aria-hidden />
                        админ
                      </span>
                    )}
                  </div>
                  <span className="block truncate text-xs text-muted-foreground">@{member.username}</span>
                </div>
                {isAdmin && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void changeRole(member.username, isTargetAdmin ? "member" : "admin")}
                    aria-label={`${isTargetAdmin ? "Понизить" : "Сделать админом"}: ${label}`}
                  >
                    {isTargetAdmin ? "Понизить" : "Сделать админом"}
                  </Button>
                )}
                {(isAdmin || isSelf) && (
                  <Button
                    variant={isSelf ? "ghost" : "destructive"}
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void removeMember(member.username)}
                    aria-label={isSelf ? "Выйти из группы" : `Исключить: ${label}`}
                    title={isSelf ? "Выйти из группы" : `Исключить ${label}`}
                  >
                    {isSelf ? <LogOut className="size-4" aria-hidden /> : <UserMinus className="size-4" aria-hidden />}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <Separator />

        <div className="space-y-2">
          <span className="text-sm font-medium">Добавить участника</span>
          <div className="flex gap-2">
            <select
              className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm"
              value={addTarget}
              onChange={(e) => setAddTarget(e.target.value)}
              aria-label="Кого добавить"
              disabled={busy !== null}
            >
              <option value="">
                {contacts === null
                  ? "Загрузка контактов…"
                  : addable.length === 0
                    ? "Все контакты уже в группе"
                    : "Выберите контакт…"}
              </option>
              {addable.map((contact) => (
                <option key={contact.username} value={contact.username}>
                  {contact.displayName || contact.username} (@{contact.username})
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary"
              disabled={!addTarget || busy !== null}
              onClick={() => void addMember(addTarget)}
              aria-label="Добавить в группу"
            >
              <UserPlus className="size-4" aria-hidden />
              Добавить
            </Button>
          </div>
        </div>

        <Separator />

        <div className="space-y-2">
          <span className="text-sm font-medium">Пригласить по ссылке</span>
          {inviteLink === null ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={inviteBusy}
                onClick={() => void createInviteLink()}
                aria-label="Создать ссылку-приглашение"
              >
                <UserPlus className="size-4" aria-hidden />
                {inviteBusy ? "Подождите…" : "Создать ссылку"}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                readOnly
                value={inviteLink}
                aria-label="Ссылка-приглашение"
                className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm text-muted-foreground"
                onFocus={(e) => e.target.select()}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copyInviteLink()}
                aria-label="Скопировать ссылку"
              >
                {copied ? "Скопировано" : "Копировать"}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            По ссылке в группу вступит любой, у кого есть аккаунт.
          </p>
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
