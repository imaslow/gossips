/**
 * Выбор «лидерской» вкладки через BroadcastChannel.
 *
 * Две открытые вкладки с мессенджером работают от одного устройства и гонкой
 * читают/пишут ratchet-состояние сессий в IndexedDB: одна продвигает цепочку
 * и сохраняет, вторая сохраняет устаревшее состояние поверх — сессии рвутся,
 * сообщения становятся нечитаемыми безвозвратно. Поэтому мессенджер работает
 * только в одной вкладке: остальные показывают заглушку до тех пор, пока
 * лидер не закроется (heartbeat молчит — лок забирает следующая по очереди).
 *
 * Протокол: новая вкладка спрашивает «есть ли лидер»; живой лидер отвечает
 * heartbeat'ом. Одновременный старт двух вкладок разрешается tie-break
 * по id вкладки (меньший id побеждает) — лидер всегда один.
 */

const CHANNEL_NAME = "gossips.tab-leader";
const QUERY_MESSAGE = "tab-query";
const HEARTBEAT_MESSAGE = "tab-heartbeat";
const HEARTBEAT_INTERVAL_MS = 2_000;
/** Двойной интервал + запас на доставку — после этого follower забирает лок. */
const LEADER_TIMEOUT_MS = 5_000;

export type TabRole = "leader" | "follower";

export interface TabLeader {
  role: TabRole;
  /** Только для follower: забрать лок, если лидер умер. */
  promote: () => void;
  dispose: () => void;
}

/**
 * Регистрирует вкладку в выборе лидера. Возвращает роль; для follower вызов
 * promote() (по клику или автоматически после таймаута) делает вкладку лидером.
 * Обязателен dispose() при размонтировании.
 */
export function joinTabLeader(): TabLeader {
  const tabId = crypto.randomUUID();
  const channel = new BroadcastChannel(CHANNEL_NAME);
  /** Последний heartbeat чужого лидера; 0 — не видели ни разу. */
  let lastLeaderSeenAt = 0;
  /** Фиксирует, кто лидер в гонке одновременного старта (null — решено сообщениями). */
  let tieBreakWinner: string | null = null;
  let heartbeatTimer: number | null = null;
  let disposed = false;
  /** Момент старта вкладки — стартовая грация перед самоназначением лидером. */
  const startedAt = Date.now();

  const post = (message: { type: string; tabId: string; leaderId?: string }) =>
    channel.postMessage(message);

  const startHeartbeat = () => {
    if (heartbeatTimer !== null) {
      return;
    }
    heartbeatTimer = window.setInterval(() => {
      if (state.role === "leader") {
        post({ type: HEARTBEAT_MESSAGE, tabId, leaderId: tabId });
        return;
      }
      // Лидер мёртв, если ни разу не видели его heartbeat с момента старта
      // (тишина дольше таймаута) или последний heartbeat протух.
      const leaderDead =
        lastLeaderSeenAt === 0
          ? Date.now() - startedAt > LEADER_TIMEOUT_MS
          : Date.now() - lastLeaderSeenAt > LEADER_TIMEOUT_MS;
      if (leaderDead) {
        becomeLeader();
      }
    }, HEARTBEAT_INTERVAL_MS);
  };

  const becomeLeader = () => {
    if (disposed) {
      return;
    }
    state.role = "leader";
    post({ type: HEARTBEAT_MESSAGE, tabId, leaderId: tabId });
    startHeartbeat();
  };

  const state: TabLeader = {
    role: "follower",
    promote: becomeLeader,
    dispose: () => {
      disposed = true;
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
      }
      channel.close();
    },
  };

  channel.onmessage = (event: MessageEvent) => {
    const message = event.data as { type: string; tabId: string; leaderId?: string };
    if (message.type === QUERY_MESSAGE && message.tabId !== tabId) {
      if (state.role === "leader") {
        post({ type: HEARTBEAT_MESSAGE, tabId, leaderId: tabId });
      } else if (tieBreakWinner === null) {
        // Одновременный старт: обе пока follower — решаем, кто лидер, по id.
        // Решение детерминировано: оба вычисляют один и тот же победителя.
        tieBreakWinner = [tabId, message.tabId].sort()[0];
        if (tieBreakWinner === tabId) {
          becomeLeader();
        }
      }
      return;
    }
    if (message.type === HEARTBEAT_MESSAGE && message.leaderId && message.leaderId !== tabId) {
      if (state.role === "follower") {
        tieBreakWinner = message.leaderId;
        lastLeaderSeenAt = Date.now();
      }
    }
  };

  // Старт: спрашиваем, есть ли лидер. Живой лидер ответит heartbeat'ом;
  // тишина дольше таймаута — заберём лок сами (см. проверку в heartbeat-цикле).
  post({ type: QUERY_MESSAGE, tabId });
  startHeartbeat();

  return state;
}
