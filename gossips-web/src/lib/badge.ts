/**
 * Сигналы непрочитанного за пределами окна чата:
 *
 *  - бейдж со счётчиком на favicon (перерисовываем data-URI SVG);
 *  - счётчик в заголовке вкладки — «(3) Gossips»;
 *  - браузерное уведомление, когда вкладка свёрнута (Notification API).
 *
 * Базовая иконка — та же, что в index.html: тёмный скруглённый квадрат
 * с зелёной «G». Бейдж — красный кружок в правом верхнем углу.
 */

const BASE_TITLE = "Gossips — защищённый мессенджер";
const BADGE_LIMIT = 99;

/** Базовая иконка (зеркало data-URI из index.html). */
const BASE_ICON_SVG = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%230b1220'/><text x='16' y='22' font-size='16' font-family='sans-serif' font-weight='bold' text-anchor='middle' fill='%231fbf8f'>G</text></svg>`;

/** Иконка со счётчиком непрочитанных. */
function badgeIconSvg(count: number): string {
  const label = count > BADGE_LIMIT ? `${BADGE_LIMIT}+` : String(count);
  const fontSize = label.length > 1 ? 10 : 12;
  return (
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>` +
    `<rect width='32' height='32' rx='8' fill='%230b1220'/>` +
    `<text x='16' y='22' font-size='16' font-family='sans-serif' font-weight='bold' text-anchor='middle' fill='%231fbf8f'>G</text>` +
    `<circle cx='23' cy='9' r='8.5' fill='%23e5484d'/>` +
    `<text x='23' y='12.5' font-size='${fontSize}' font-family='sans-serif' font-weight='bold' text-anchor='middle' fill='white'>${label}</text>` +
    `</svg>`
  );
}

/** Обновляет заголовок вкладки и favicon по общему числу непрочитанных. */
export function renderUnreadBadge(totalUnread: number): void {
  document.title = totalUnread > 0 ? `(${totalUnread}) Gossips` : BASE_TITLE;
  const svg = totalUnread > 0 ? badgeIconSvg(totalUnread) : BASE_ICON_SVG;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.href = `data:image/svg+xml,${svg}`;
}

/** Запрашивает разрешение на уведомления (тихо, один раз). */
export function ensureNotifyPermission(): void {
  if ("Notification" in window && Notification.permission === "default") {
    void Notification.requestPermission();
  }
}

/** Показывает уведомление, только если вкладка скрыта и разрешение выдано. */
export function notifyMessage(title: string, body: string): void {
  if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) {
    return;
  }
  const notification = new Notification(title, { body: body.slice(0, 150) });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}
