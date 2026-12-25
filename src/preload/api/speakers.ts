import { ipcRenderer } from 'electron';

// Распознавание говорящих. Повторяем типы домена speakers, чтобы renderer
// не зависел от импортов из main.

/** Запись галереи голосов (без самого отпечатка — он UI не нужен). */
export interface SpeakerEntry {
  id: string;
  name: string;
  /** Сколько голосовых сэмплов легло в отпечаток (больше — устойчивее узнавание). */
  samples: number;
  createdAt: string;
}

export interface SpeakersState {
  enabled: boolean;
  /** Файл ONNX-модели на месте (битая установка → фича недоступна, UI предупредит). */
  modelAvailable: boolean;
  speakers: SpeakerEntry[];
}

export const speakersApi = {
  getState: () => ipcRenderer.invoke('speakers:getState') as Promise<SpeakersState>,
  // Резолвится полным состоянием после записи. После переключения зовите
  // window.electronAgent.refreshContext() — промпт зависит от тогла.
  setEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('speakers:setEnabled', enabled) as Promise<SpeakersState>,
  delete: (id: string) => ipcRenderer.invoke('speakers:delete', id) as Promise<SpeakersState>,
};

export type SpeakersApi = typeof speakersApi;
