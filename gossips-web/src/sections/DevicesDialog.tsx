import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { MonitorSmartphone, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatFingerprint } from "@/lib/crypto";
import { myDeviceId } from "@/lib/device";
import { fetchMyDevices, revokeDevice } from "@/lib/keys";
import type { DeviceKeyInfo } from "@/lib/types";

interface DevicesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * «Мои устройства»: связка опубликованных E2E-ключей аккаунта.
 * Каждый браузер — отдельное устройство с собственной identity-парой;
 * здесь можно посмотреть состав связки и отозвать устройство (его копии
 * новых сообщений уже не получат — это ограничение E2E, не баг).
 */
export default function DevicesDialog({ open, onOpenChange }: DevicesDialogProps) {
  const [devices, setDevices] = useState<DeviceKeyInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  /** Устройство текущего браузера — его отозвать из самого себя нельзя. */
  const currentDeviceId = myDeviceId();

  const reload = useCallback(() => {
    setDevices(null);
    fetchMyDevices()
      .then((bundle) => setDevices(bundle?.devices ?? []))
      .catch(() => setError("Не удалось загрузить устройства"));
  }, []);

  useEffect(() => {
    if (open) {
      setError(null);
      reload();
    }
  }, [open, reload]);

  const revoke = async (deviceId: string) => {
    if (revoking) {
      return;
    }
    setRevoking(deviceId);
    setError(null);
    try {
      await revokeDevice(deviceId);
      reload();
    } catch {
      setError("Не удалось отозвать устройство");
    } finally {
      setRevoking(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Мои устройства</DialogTitle>
          <DialogDescription>
            Каждый браузер — устройство со своим ключом шифрования. Сообщения шифруются под
            всю связку: войдя с любого устройства из списка, вы прочитаете переписку.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {devices === null && !error && (
            <p className="text-sm text-muted-foreground">Загрузка устройств…</p>
          )}
          {devices?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Устройств нет — ключ появится при первой отправке или обновлении страницы.
            </p>
          )}
          {devices?.map((device) => {
            const isCurrent = device.deviceId === currentDeviceId;
            return (
              <div key={device.deviceId} className="rounded-lg border p-3" data-testid="device-entry">
                <div className="flex items-center gap-2">
                  <MonitorSmartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {device.label || "Устройство"}
                  </span>
                  {isCurrent && (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary" data-testid="current-device">
                      это устройство
                    </span>
                  )}
                  {!isCurrent && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      disabled={revoking === device.deviceId}
                      onClick={() => void revoke(device.deviceId)}
                      aria-label={`Отозвать устройство ${device.label || device.deviceId}`}
                      title="Отозвать устройство"
                      data-testid="revoke-device"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  )}
                </div>
                <p className="mt-1 truncate font-mono text-xs text-muted-foreground" title={device.fingerprint}>
                  {formatFingerprint(device.fingerprint)}
                </p>
                <p className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                  <span>активно: {format(new Date(device.lastSeenAt), "dd.MM.yyyy HH:mm")}</span>
                  {device.verified && (
                    <span className="flex items-center gap-1 text-primary">
                      <ShieldCheck className="size-3.5" aria-hidden /> верифицировано
                    </span>
                  )}
                </p>
              </div>
            );
          })}

          {error && (
            <p role="alert" className="text-sm text-destructive">{error}</p>
          )}

          <p className="text-xs text-muted-foreground">
            Отзыв устройства действует на новые сообщения: старое устройство физически не сможет
            расшифровать то, что было отправлено после отзыва.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
