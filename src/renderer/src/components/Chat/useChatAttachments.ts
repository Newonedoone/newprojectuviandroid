import { useCallback, useState } from 'react';

// Хук состояния вложений чат-реплики — отдельным файлом от чипов
// (AttachmentChips.tsx): react-refresh требует, чтобы файл компонента
// экспортировал только компоненты. Общий для всех трёх поверхностей ввода
// (ControlBar на Home, ChatPage, окно чата). Выбор файла идёт через СИСТЕМНЫЙ
// ДИАЛОГ В MAIN (agent:pickAttachments — путь файла renderer не видит, только
// opaque-id + имя/размер); хук держит выбранное локальным состоянием
// поверхности. Крестик чипа чистит и стэш main (discardAttachment); отправка
// забирает id и чистит только локальный список — записи стэша потребляет
// sendText в main.

/** Метаданные вложения для чипа (тип — из preload, единый источник). */
export type ChatAttachmentMeta = Awaited<
  ReturnType<typeof window.electronAgent.pickAttachments>
>[number];

export interface ChatAttachmentsHandle {
  attachments: ChatAttachmentMeta[];
  /** Открыть системный диалог выбора файлов (main); выбранное добавляется к чипам. */
  pick: () => void;
  /** Убрать один чип (и запись стэша main). */
  remove: (id: string) => void;
  /** Очистить локальный список после отправки (стэш main потребляет sendText). */
  clear: () => void;
}

export function useChatAttachments(): ChatAttachmentsHandle {
  const [attachments, setAttachments] = useState<ChatAttachmentMeta[]>([]);

  const pick = useCallback(() => {
    void window.electronAgent
      .pickAttachments()
      .then((added) => {
        if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
      })
      .catch((e) => console.error('[useChatAttachments] pick failed:', e));
  }, []);

  const remove = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    void window.electronAgent
      .discardAttachment(id)
      .catch((e) => console.error('[useChatAttachments] discard failed:', e));
  }, []);

  const clear = useCallback(() => setAttachments([]), []);

  return { attachments, pick, remove, clear };
}
