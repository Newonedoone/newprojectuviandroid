import { ipcMain } from 'electron';
import {
  addProvider,
  getActiveProvider,
  getAllModules,
  getModule,
  getModuleAvailability,
  removeProvider,
  selectProvider,
  setModuleEnabled,
  updateProvider,
} from '../modules';
import { isModuleId, type ModuleConfig, type ModuleId } from '../modules/types';
import { notifyTtsActivated } from './agent';
import {
  isSuggestionsKind,
  isVoiceSuggestionsKind,
  listModelSuggestions,
  listVoiceSuggestions,
  type ModelSuggestions,
  type VoiceSuggestions,
} from '../modules/model-catalog';
import {
  isValidatableKeyKind,
  validateProviderKey,
  type KeyValidationResult,
} from '../modules/key-validation';

// IPC конфигурации AI-провайдеров модулей STT/LLM/TTS (домен `modules:`). main
// владеет настройками в electron-store, renderer читает/меняет их только отсюда.
// Соглашение `domain:action`. Идентификатор модуля валидируется на границе;
// форму провайдера валидирует доменный слой (src/main/modules/index.ts).
//
// НЕ путать с доменом `avatar:`/`avatars:` и пр. — это про AI-провайдеров.

export function registerModulesHandlers(): void {
  // Полная карта модулей — первичная гидрация UI.
  ipcMain.handle('modules:getAll', () => getAllModules());

  // Состояние одного модуля (список + выбранный).
  ipcMain.handle('modules:get', (_event, module: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    return getModule(module);
  });

  // Активный провайдер модуля (или null) — это читают адаптеры пайплайна.
  ipcMain.handle('modules:getActive', (_event, module: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    return getActiveProvider(module);
  });

  ipcMain.handle('modules:add', (_event, module: unknown, payload: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    return addProvider(module, payload);
  });

  ipcMain.handle('modules:update', (_event, module: unknown, id: unknown, payload: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    if (typeof id !== 'string') return Promise.reject(new Error('Provider id must be a string'));
    return updateProvider(module, id, payload);
  });

  ipcMain.handle('modules:remove', (_event, module: unknown, id: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    if (typeof id !== 'string') return Promise.reject(new Error('Provider id must be a string'));
    return removeProvider(module, id);
  });

  // Подсказки для поля Model. Для закрытых каталогов передаём ключ из формы.
  // В extra приходит план OpenCode или адрес локального сервера.
  // При сетевой ошибке listModelSuggestions возвращает встроенные варианты.
  ipcMain.handle(
    'modules:listModels',
    (
      _event,
      module: unknown,
      kind: unknown,
      apiKey: unknown,
      extra: unknown,
    ): Promise<ModelSuggestions> => {
      if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
      if (!isSuggestionsKind(kind)) {
        return Promise.reject(new Error('Model suggestions are not available for this kind'));
      }
      if (apiKey !== undefined && typeof apiKey !== 'string') {
        return Promise.reject(new Error('apiKey must be a string'));
      }
      if (extra !== undefined && typeof extra !== 'string') {
        return Promise.reject(new Error('extra must be a string'));
      }
      return listModelSuggestions(module, kind, apiKey, extra);
    },
  );

  // Подсказки голосов TTS для Autocomplete поля Voice.
  // kind ограничен провайдерами с известными голосами; apiKey (опц.) нужен
  // живым спискам ElevenLabs (/v1/voices), xAI (/v1/tts/voices) и Fish Audio
  // (/model — обе группы живые); OpenAI/Groq/Alibaba — только
  // статические пресеты. Сетевые ошибки не реджектят — придут пресеты.
  ipcMain.handle(
    'modules:listVoices',
    (_event, kind: unknown, apiKey: unknown): Promise<VoiceSuggestions> => {
      if (!isVoiceSuggestionsKind(kind)) {
        return Promise.reject(new Error('Voice suggestions are not available for this kind'));
      }
      if (apiKey !== undefined && typeof apiKey !== 'string') {
        return Promise.reject(new Error('apiKey must be a string'));
      }
      return listVoiceSuggestions(kind, apiKey);
    },
  );

  // Живая проверка API-ключа для мастера настройки. В отличие от
  // подсказок выше, вердикт честный: различает «ключ отвергнут» и «сеть
  // недоступна» (модалка мастера показывает разный текст). kind ограничен
  // провайдерами рекомендуемого сетапа (см. key-validation.ts).
  ipcMain.handle(
    'modules:validateKey',
    (_event, kind: unknown, apiKey: unknown): Promise<KeyValidationResult> => {
      if (!isValidatableKeyKind(kind)) {
        return Promise.reject(new Error('Key validation is not available for this kind'));
      }
      if (typeof apiKey !== 'string') {
        return Promise.reject(new Error('apiKey must be a string'));
      }
      return validateProviderKey(kind, apiKey);
    },
  );

  // Авто-снятие Mute на переходе TTS в 'active': обёртка ловит
  // переход вокруг мутации. Сюда попадают ВСЕ пути активации TTS — выбор
  // провайдера на странице модуля, включение свитчера (карточка/модалка ошибки),
  // мастер настройки (тот тоже идёт через modules:select).
  const withTtsActivationWatch = (module: ModuleId, mutate: () => ModuleConfig): ModuleConfig => {
    const wasActive = module === 'tts' && getModuleAvailability('tts') === 'active';
    const config = mutate();
    if (module === 'tts' && !wasActive && getModuleAvailability('tts') === 'active') {
      notifyTtsActivated();
    }
    return config;
  };

  // id === null — снять выбор (модуль становится неактивным).
  ipcMain.handle('modules:select', (_event, module: unknown, id: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    if (id !== null && typeof id !== 'string') {
      return Promise.reject(new Error('Provider id must be a string or null'));
    }
    return withTtsActivationWatch(module, () => selectProvider(module, id));
  });

  // Тумблер модуля (свитчер на карточке): выключенный модуль для
  // пайплайна = «нет активного провайдера», выбор провайдера сохраняется.
  ipcMain.handle('modules:setEnabled', (_event, module: unknown, enabled: unknown) => {
    if (!isModuleId(module)) return Promise.reject(new Error('Unknown module'));
    if (typeof enabled !== 'boolean') {
      return Promise.reject(new Error('enabled must be a boolean'));
    }
    return withTtsActivationWatch(module, () => setModuleEnabled(module, enabled));
  });
}
