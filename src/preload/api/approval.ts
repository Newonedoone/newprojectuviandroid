import { ipcRenderer } from 'electron';

// Окно подтверждения вызова инструмента (зеркало src/main/ipc/approval.ts, домен
// `approval:`). Используется ТОЛЬКО окном approval (renderer ветка ?mode=approval):
// тянет текущий запрос, слушает смену головы очереди и шлёт решение. Типы
// самодостаточны (renderer не импортирует src/main).

/** Тир риска инструмента (зеркало ToolRisk в main). */
export type ToolRisk = 'safe' | 'sensitive' | 'dangerous';

/** Решение пользователя по запросу подтверждения. */
export type ApprovalDecision = 'allow' | 'allow-always' | 'deny';

/** Запрос подтверждения (то, что показывает окно). */
export interface ApprovalRequest {
  id: string;
  name: string;
  label: string;
  args: unknown;
  risk: ToolRisk;
}

export const approvalApi = {
  // Текущий запрос (голова очереди) — окно тянет на старте.
  getRequest: () => ipcRenderer.invoke('approval:getRequest') as Promise<ApprovalRequest | null>,

  // Подписка на смену головы очереди (push из main). null — больше нечего показывать.
  onRequest: (cb: (req: ApprovalRequest | null) => void) => {
    const listener = (_e: unknown, req: ApprovalRequest | null): void => cb(req);
    ipcRenderer.on('approval:request', listener);
    return () => ipcRenderer.removeListener('approval:request', listener);
  },

  // Решение пользователя (send — без ответа). main резолвит ожидающий execute.
  decide: (id: string, decision: ApprovalDecision) =>
    ipcRenderer.send('approval:decide', id, decision),
};

export type ApprovalApi = typeof approvalApi;
