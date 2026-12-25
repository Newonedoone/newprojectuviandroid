import { useModulesStore } from '@renderer/store/useModulesStore';
import type { ProviderDraft } from '@renderer/pages/Modules/types';

// Text Only-путь мастера: применение LLM-сетапа. Зеркалит
// механику applyRecommendedSetup (recommended.ts), но модуль один (llm), а kind —
// любой из KINDS_BY_MODULE.llm (выбор пользователя, задержки для текста некритичны).

/**
 * Имя записи текстовой настройки общее для всех провайдеров. При повторном
 * прохождении мастер обновляет ту же запись, даже
 * если пользователь сменил провайдера. Инвариант зоны ответственности мастера
 * тот же, что у Recommended: обновляется ТОЛЬКО запись с точным совпадением
 * имени-маркера; переименованная пользователем запись становится «его» — мастер
 * её больше не трогает (и заведёт свежую маркерную).
 */
export const TEXT_ONLY_SETUP_NAME = 'LLM (Setup)';

/**
 * Активен ли сейчас у LLM ЧУЖОЙ (не маркерный) провайдер — финальный шаг честно
 * предупреждает о переключении (сама запись пользователя не трогается).
 */
export function llmLosingActiveProvider(): boolean {
  const modules = useModulesStore.getState().modules;
  const config = modules?.llm;
  if (!config?.selectedId) return false;
  const active = config.providers.find((p) => p.id === config.selectedId);
  return active !== undefined && active.name !== TEXT_ONLY_SETUP_NAME;
}

/**
 * Применить Text Only-сетап: создать/обновить setup-запись LLM и сделать её
 * активной. Обновление — только при точном совпадении имени с маркером (см.
 * TEXT_ONLY_SETUP_NAME); черновик с изменённым пользователем именем всегда
 * добавляется новой записью (чтобы случайно не перезаписать чужую с таким же
 * именем — их не бывает только у маркера). Бросает при ошибке IPC/валидации.
 */
export async function applyTextOnlySetup(draft: ProviderDraft): Promise<void> {
  const store = useModulesStore.getState();
  // Свежая карта модулей обязательна ДО поиска своей записи (как в Recommended).
  if (store.modules === null) await store.refresh();
  const findOwn = (): { id: string } | undefined =>
    useModulesStore.getState().modules?.llm?.providers.find((p) => p.name === TEXT_ONLY_SETUP_NAME);
  const existing = draft.name === TEXT_ONLY_SETUP_NAME ? findOwn() : undefined;
  let targetId: string;
  if (existing) {
    await useModulesStore.getState().updateProvider('llm', existing.id, draft);
    targetId = existing.id;
  } else {
    await useModulesStore.getState().addProvider('llm', draft);
    // add перечитал модуль из main (id присвоил он); новая запись — в конце
    // списка. Берём ПОСЛЕДНЮЮ с именем черновика: пользовательское имя могло
    // совпасть с чужой более ранней записью — её активировать нельзя.
    const added = useModulesStore
      .getState()
      .modules?.llm?.providers.filter((p) => p.name === draft.name)
      .at(-1);
    if (!added) throw new Error('Setup provider was not found after saving (llm)');
    targetId = added.id;
  }
  // selectProvider сам дёргает refreshProviders() оркестратора.
  await useModulesStore.getState().selectProvider('llm', targetId);
}
