import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ensureKeyMaterial, fingerprintOf, formatFingerprint } from "@/lib/crypto";
import { myDeviceId } from "@/lib/device";
import { unverifyPeerKey, verifyPeerKey } from "@/lib/keys";
import type { DeviceKeyBundle, DeviceKeyInfo } from "@/lib/types";

interface VerifyKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Логин собеседника (для заголовка и API). */
  peer: string;
  peerTitle: string;
  /** Связка устройств собеседника; null — устройства не опубликованы. */
  peerBundle: DeviceKeyBundle | null;
  /** Вызывается после успешной верификации/снятия — перечитать связку. */
  onChanged: () => void;
}

/**
 * Диалог сверки safety number по устройствам: для каждого устройства
 * собеседника показываем его отпечаток и кнопку верификации/снятия.
 * Верификация привязывается к отпечатку конкретного устройства — смена
 * ключа любого из них сбрасывает его верификацию.
 */
export default function VerifyKeyDialog({ open, onOpenChange, peer, peerTitle, peerBundle, onChanged }: VerifyKeyDialogProps) {
  const [myFingerprint, setMyFingerprint] = useState<string | null>(null);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    ensureKeyMaterial(myDeviceId())
      .then(fingerprintOf)
      .then(setMyFingerprint)
      .catch(() => setMyFingerprint(null));
  }, [open]);

  const run = async (device: DeviceKeyInfo, action: () => Promise<unknown>) => {
    if (busyDeviceId) {
      return;
    }
    setBusyDeviceId(device.deviceId);
    setError(null);
    try {
      await action();
      onChanged();
    } catch {
      setError("Не удалось сохранить верификацию");
    } finally {
      setBusyDeviceId(null);
    }
  };

  const devices = peerBundle?.devices ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Верификация устройств</DialogTitle>
          <DialogDescription>
            Сверьте отпечатки каждого устройства {peerTitle} по телефону или при встрече.
            Совпадение означает, что ключи не подменены.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {devices.length === 0 && (
            <p className="text-sm text-muted-foreground">У собеседника нет опубликованных устройств.</p>
          )}
          {devices.map((device) => (
            <div key={device.deviceId} className="rounded-lg bg-secondary/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {device.label || "Устройство"} · {device.deviceId.slice(0, 8)}
                </p>
                {device.verified && (
                  <p className="flex items-center gap-1 text-xs text-primary">
                    <ShieldCheck className="size-3.5" aria-hidden /> верифицировано
                  </p>
                )}
              </div>
              <p className="mt-1 font-mono text-sm break-all select-all">
                {formatFingerprint(device.fingerprint)}
              </p>
              <div className="mt-2 flex justify-end">
                {device.verified ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyDeviceId !== null}
                    onClick={() => void run(device, () => unverifyPeerKey(peer, device.deviceId))}
                  >
                    Снять верификацию
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={busyDeviceId !== null}
                    onClick={() => void run(device, () => verifyPeerKey(peer, device.deviceId, device.fingerprint))}
                  >
                    {busyDeviceId === device.deviceId ? "Подождите…" : "Отпечатки совпадают — подтвердить"}
                  </Button>
                )}
              </div>
            </div>
          ))}

          <div className="rounded-lg bg-secondary/60 p-3">
            <p className="text-xs text-muted-foreground">Ваш ключ (это устройство)</p>
            <p className="mt-1 font-mono text-sm break-all select-all">
              {myFingerprint ? formatFingerprint(myFingerprint) : "Загрузка…"}
            </p>
          </div>

          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            Верификация привязывается к отпечатку устройства: если собеседник сменит ключ
            на любом из них, его нужно будет сверить заново.
          </p>

          {error && (
            <p role="alert" className="text-sm text-destructive">{error}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
