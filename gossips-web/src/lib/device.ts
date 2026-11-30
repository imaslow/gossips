/**
 * Идентификатор устройства (браузера) текущей сессии.
 *
 * Каждый браузер = устройство с собственной identity-парой E2E (см. lib/crypto).
 * device_id генерируется при первом входе и хранится в localStorage рядом с
 * сессией: очищение данных сайта означает и новое устройство — старое можно
 * отозвать на вкладке «Мои устройства».
 */

const DEVICE_ID_KEY = "gossips.device-id";

/**
 * device_id текущего браузера; при отсутствии генерирует и запоминает новый.
 */
export function myDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}
