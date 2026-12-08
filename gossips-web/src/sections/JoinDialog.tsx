import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";

interface JoinDialogProps {
  code: string;
  onClose: () => void;
  /** Вступили успешно — открыть полученную группу. */
  onJoined: (conversationId: string) => void;
}

/**
 * Вступление в группу по инвайт-ссылке (?code=…). Ошибки сервера
 * («уже участник», «код недействителен») показываем как есть.
 */
export default function JoinDialog({ code, onClose, onJoined }: JoinDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const conversation = await api<{ id: string }>("/api/conversations/join", {
        method: "POST",
        body: { code },
      });
      onJoined(conversation.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось вступить в группу");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Приглашение в группу</DialogTitle>
          <DialogDescription>
            Вас пригласили в групповую беседу. После вступления вы увидите её в списке диалогов.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button type="button" onClick={() => void join()} disabled={busy}>
            {busy ? "Подождите…" : "Вступить"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
