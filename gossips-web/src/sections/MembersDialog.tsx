import { useEffect, useState } from "react";
import { Crown, LogOut, UserMinus, UserPlus } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { api, ApiError } from "@/lib/api";
import { avatarStyle } from "@/lib/avatar";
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Участники — {title}</DialogTitle>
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
                <Avatar className="size-8">
                  <AvatarFallback style={avatarStyle(label)} className="text-xs">
                    {label.slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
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

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
