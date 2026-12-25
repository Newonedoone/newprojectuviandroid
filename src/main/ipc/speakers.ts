// ============================================
// IPC — распознавание говорящих (домен `speakers:`)
// ============================================
// Тонкая обвязка над src/main/speakers/ для секции «Speaker recognition» в Settings:
// снимок состояния (тогл + доступность модели + список голосов), переключение фичи и
// удаление записи. Регистрацию голосов UI НЕ делает — она casual, голосом через
// инструменты агента (enroll_speaker). После setEnabled renderer сам зовёт
// `agent:refreshContext` (промпт-сегменты про метки собираются под текущее значение) —
// как после Save на Character-странице.

import { ipcMain } from 'electron';
import {
  getSpeakersState,
  removeSpeakerById,
  setSpeakerIdEnabled,
  warmUpSpeakerEmbedder,
} from '../speakers';

export function registerSpeakersHandlers(): void {
  // Прогрев ONNX-сессии на старте (если фича включена): загрузка модели — сотни мс,
  // без прогрева она разово легла бы на первую голосовую реплику.
  warmUpSpeakerEmbedder();
  ipcMain.handle('speakers:getState', () => getSpeakersState());

  ipcMain.handle('speakers:setEnabled', (_e, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      return Promise.reject(new Error('enabled must be a boolean'));
    }
    setSpeakerIdEnabled(enabled);
    return getSpeakersState();
  });

  ipcMain.handle('speakers:delete', async (_e, id: unknown) => {
    if (typeof id !== 'string' || !id) {
      return Promise.reject(new Error('speaker id must be a string'));
    }
    await removeSpeakerById(id);
    return getSpeakersState();
  });
}
