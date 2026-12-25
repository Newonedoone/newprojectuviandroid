import { useEffect } from 'react';

// После клика по компаньону поле теряет фокус. Пока в нём остаётся
// неотправленная реплика, не запускаем платную реакцию на захват.
export function useInteractionDraft(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const report = (value: boolean): void => {
      if (new URLSearchParams(location.search).get('mode') === 'chat') {
        window.electronChatWindow.sendCommand({ type: 'draft', active: value });
      } else window.electronAgent.reportInput('draft', value);
    };
    report(true);
    return () => report(false);
  }, [active]);
}
