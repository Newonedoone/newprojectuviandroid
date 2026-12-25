import { Button, Group, Modal, ScrollArea, Text } from '@mantine/core';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useModulesStore } from '@renderer/store/useModulesStore';

// Глобальная модалка ошибок голосового пайплайна. Main эмитит событие
// `error` со стадией каскада (stt/llm/tts) и видом ошибки; AgentClient кладёт его в
// useAssistantStore.pipelineError — здесь рендерим поверх любой страницы (модалка
// смонтирована в AppLayout, вторичные окна companion/approval её не рендерят).
//
//  - kind 'not-configured' — у модуля нет активного провайдера: дружелюбный текст +
//    кнопка-ссылка прямо на страницу модуля (UI «Open Modules»);
//  - kind 'disabled' — модуль выключен свитчером на карточке Modules:
//    вопрос «включить обратно?» + кнопка включения ПРЯМО из модалки (UI «Turn on» —
//    modules:setEnabled через useModulesStore, тот сам дёрнет refreshProviders);
//  - kind 'provider' — сетевая/провайдерская ошибка: тело ошибки как есть (main шлёт
//    только message, без трейса), паттерна у провайдеров не выделить — не придумываем.
//    Текст такой ошибки приходит ИЗ main и НЕ переводится (осознанное ограничение
//    main вне объёма i18n).
//
// Каскад «одна ошибка за раз» держит main (одна модалка на ход, первая стадия
// выигрывает); свежая ошибка заменяет содержимое, очереди окон нет.
// Названия модулей и тексты «не настроен»/«выключен» — i18n-неймспейс `errors` (pipeline.*).

const TITLE_KEYS = {
  'not-configured': 'pipeline.notConfiguredTitle',
  disabled: 'pipeline.disabledTitle',
  provider: 'pipeline.errorTitle',
} as const;

function PipelineErrorModal(): React.JSX.Element {
  const { t } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  const error = useAssistantStore((s) => s.pipelineError);
  const dismiss = useAssistantStore((s) => s.dismissPipelineError);
  const setModuleEnabled = useModulesStore((s) => s.setModuleEnabled);
  const navigate = useNavigate();

  const openModule = (): void => {
    const target = error ? `/modules/${error.module}` : '/modules';
    dismiss();
    navigate(target);
  };

  // «Turn on»: включить модуль не уходя со страницы (свитчер на карточке Modules
  // отразит включение реактивно; статус агента обновит setModuleEnabled).
  const turnOn = (): void => {
    if (error) void setModuleEnabled(error.module, true);
    dismiss();
  };

  const title = error
    ? t(TITLE_KEYS[error.kind], { module: t(`pipeline.module.${error.module}`) })
    : '';

  return (
    <Modal opened={error !== null} onClose={dismiss} title={title} centered>
      {error?.kind === 'not-configured' ? (
        <Text size="sm">
          {t(`pipeline.notConfigured.${error.module}`)} {t('pipeline.pickProvider')}
        </Text>
      ) : error?.kind === 'disabled' ? (
        <Text size="sm">
          {t(`pipeline.disabled.${error.module}`)} {t('pipeline.turnOnQuestion')}
        </Text>
      ) : (
        // Тело ошибки провайдера как есть; длинные JSON-ответы — в скролл, не раздувая окно.
        <ScrollArea.Autosize mah={240}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {error?.message}
          </Text>
        </ScrollArea.Autosize>
      )}
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={dismiss}>
          {tCommon('close')}
        </Button>
        {error?.kind === 'not-configured' && (
          <Button onClick={openModule}>{t('pipeline.openModules')}</Button>
        )}
        {error?.kind === 'disabled' && <Button onClick={turnOn}>{t('pipeline.turnOn')}</Button>}
      </Group>
    </Modal>
  );
}

export default PipelineErrorModal;
