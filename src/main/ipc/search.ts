import { ipcMain } from 'electron';
import {
  addSearchProvider,
  getActiveSearchProvider,
  getSearchSettings,
  removeSearchProvider,
  selectSearchProvider,
  setSearchEnabled,
  updateSearchProvider,
} from '../search';

// IPC конфигурации провайдеров веб-поиска (домен `search:`). main владеет
// настройками в electron-store (ключ `search`), renderer читает/меняет их только
// отсюда. Соглашение `domain:action`. Форму провайдера валидирует доменный слой
// (src/main/search/index.ts).
//
// Отдельный домен от `modules:` (STT/LLM/TTS) — провайдеры поиска структурно иные
// (только ключ / только baseURL / ничего; нет `model`). См. search/types.ts.

export function registerSearchHandlers(): void {
  // Состояние раздела (список добавленных провайдеров + выбранный) — гидрация UI.
  ipcMain.handle('search:getAll', () => getSearchSettings());

  // Активный добавленный провайдер (или null → веб-поиск неактивен, дефолта нет).
  // Читает UI для бейджа; инструменты читают провайдера в main напрямую
  // (getActiveSearchProvider), не через IPC-петлю.
  ipcMain.handle('search:getActive', () => getActiveSearchProvider());

  ipcMain.handle('search:add', (_event, payload: unknown) => addSearchProvider(payload));

  ipcMain.handle('search:update', (_event, id: unknown, payload: unknown) => {
    if (typeof id !== 'string') return Promise.reject(new Error('Provider id must be a string'));
    return updateSearchProvider(id, payload);
  });

  ipcMain.handle('search:remove', (_event, id: unknown) => {
    if (typeof id !== 'string') return Promise.reject(new Error('Provider id must be a string'));
    return removeSearchProvider(id);
  });

  // id === null — снять выбор (тогда используется бесплатный DDG-дефолт).
  ipcMain.handle('search:select', (_event, id: unknown) => {
    if (id !== null && typeof id !== 'string') {
      return Promise.reject(new Error('Provider id must be a string or null'));
    }
    return selectSearchProvider(id);
  });

  // Тумблер раздела (свитчер на карточке): выключено ⇒ web_search
  // неактивен, выбор провайдера сохраняется.
  ipcMain.handle('search:setEnabled', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      return Promise.reject(new Error('enabled must be a boolean'));
    }
    return setSearchEnabled(enabled);
  });
}
