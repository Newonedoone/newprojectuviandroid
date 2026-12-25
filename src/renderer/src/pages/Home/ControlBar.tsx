import { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Group, TextInput, Tooltip } from '@mantine/core';
import {
  IconMicrophone,
  IconMicrophoneOff,
  IconPlayerStopFilled,
  IconPlus,
  IconSend,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useOnboardingStore } from '@renderer/store/useOnboardingStore';
import { useSessionStore } from '@renderer/store/useSessionStore';
import type { AssistantStatus } from '@renderer/lib/cognitive/agent-client';
import { AttachmentChips } from '@renderer/components/Chat/AttachmentChips';
import { useChatAttachments } from '@renderer/components/Chat/useChatAttachments';
import { useInteractionDraft } from '@renderer/components/Chat/useInteractionDraft';
import { messageLabel } from '@renderer/lib/session-labels';
import { StatusEqualizer, type EqualizerStatus } from './StatusEqualizer';
import classes from './Home.module.scss';

// Панель управления System 2 поверх канваса: статус пайплайна, микрофон,
// режим прослушивания (PTT/ALWAYS), кнопка push-to-talk и чат-инпут.
//
// Статус настройки относится к LLM. UI «NOT CONFIGURED» открывает мастер,
// UI «TURNED OFF» предлагает включить модуль. STT и TTS проверяем при
// включении микрофона и озвучки соответственно.

// Короткое превью последней реплики для placeholder чат-инпута.
function preview(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
}

// Статус → ключ подписи (значения статусов содержат дефисы — маппим на
// camelCase-ключи JSON; `as const satisfies` даёт юнион литералов для типизации t()).
const STATUS_KEYS = {
  standby: 'controlBar.status.standby',
  ready: 'controlBar.status.ready',
  'no-provider': 'controlBar.status.noProvider',
  'llm-disabled': 'controlBar.status.llmDisabled',
  transcribing: 'controlBar.status.transcribing',
  thinking: 'controlBar.status.thinking',
  speaking: 'controlBar.status.speaking',
  'mic-error': 'controlBar.status.micError',
} as const satisfies Record<AssistantStatus, string>;

const STATUS_COLORS: Record<AssistantStatus, string> = {
  standby: 'gray',
  ready: 'violet',
  'no-provider': 'gray',
  'llm-disabled': 'gray',
  transcribing: 'violet',
  thinking: 'violet',
  speaking: 'violet',
  'mic-error': 'red',
};

// Для статусов из EQ_STATUSES можно выбрать эквалайзер или текст.
// Остальные состояния всегда показываем текстом.
const STATUS_INDICATOR: 'text' | 'equalizer' = 'equalizer';

const EQ_STATUSES: readonly AssistantStatus[] = ['ready', 'transcribing', 'thinking', 'speaking'];

interface ControlBarProps {
  /** Блокировка всех контролов (режим редактирования положения модели). */
  disabled?: boolean;
}

function ControlBar({ disabled = false }: ControlBarProps): React.JSX.Element {
  const { t } = useTranslation('home');
  const { t: tCommon } = useTranslation('common');
  const status = useAssistantStore((s) => s.status);
  // Ход агента в полёте — чат-инпут блокируем: реплики всё равно отбрасываются
  // (System 2 занят), так что лучше явно задизейблить, чем «отправлять в никуда».
  const busy = useAssistantStore((s) => s.busy);
  const reacting = useAssistantStore((s) => s.reacting);
  const micState = useAssistantStore((s) => s.micState);
  const micMode = useAssistantStore((s) => s.micMode);
  const sendText = useAssistantStore((s) => s.sendText);
  const cancel = useAssistantStore((s) => s.cancel);
  // Перехватчик недоступного модуля — модалка вместо действия.
  const gateModule = useAssistantStore((s) => s.gateModule);
  const openWizard = useOnboardingStore((s) => s.openWizard);
  // Последняя реплика текущей сессии — для placeholder'а (видно, какой диалог
  // ведётся). Пусто (новая/свежая сессия) → «New session»: явный визуальный
  // признак старта (в т.ч. сразу после кнопки New session на Home).
  const lastEntry = useSessionStore((s) => {
    // Последняя содержательная реплика: пропускаем чекпойнты-резюме (нет content) и
    // пустые tool-записи (content === '').
    const entries = s.currentEntries;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if ('content' in e && e.content) return e;
    }
    return null;
  });
  const lastMessage = lastEntry ? messageLabel(lastEntry) : null;
  const toggleMic = useAssistantStore((s) => s.toggleMic);
  const toggleMicMode = useAssistantStore((s) => s.toggleMicMode);
  const pttPress = useAssistantStore((s) => s.pttPress);
  const pttRelease = useAssistantStore((s) => s.pttRelease);
  const setTyping = useAssistantStore((s) => s.setTyping);

  const [text, setText] = useState('');
  // Вложения реплики: плюсик в инпуте → системный диалог main → чипы.
  const { attachments, pick, remove, clear } = useChatAttachments();

  const micOn = micState !== 'off';
  const listening = micState === 'listening';
  const inputDisabled = disabled || (busy && !reacting);
  useInteractionDraft(!!text.trim() || attachments.length > 0);
  useEffect(() => () => setTyping(false), [setTyping, inputDisabled]);

  const send = (): void => {
    const value = text.trim();
    if (!value && attachments.length === 0) return;
    const ids = attachments.map((a) => a.id);
    setText('');
    clear();
    sendText(value, ids);
  };

  // Статусы про LLM: NOT CONFIGURED — клик открывает мастер
  // (Setup assistant); TURNED OFF (выключен свитчером) — клик показывает модалку
  // «выключен — включить?» через тот же перехватчик gateModule.
  const noProvider = !disabled && status === 'no-provider';
  const llmDisabled = !disabled && status === 'llm-disabled';
  const statusLabel = disabled ? t('controlBar.status.editing') : t(STATUS_KEYS[status]);

  // В режиме редактирования всегда показываем текстовый статус вместо эквалайзера.
  const showEqualizer =
    STATUS_INDICATOR === 'equalizer' && !disabled && EQ_STATUSES.includes(status);

  const statusBadge = (
    <Badge
      variant="light"
      color={disabled ? 'gray' : STATUS_COLORS[status]}
      className={`${classes.statusBadge}${
        STATUS_INDICATOR === 'equalizer' ? ` ${classes.statusEqSlot}` : ''
      }`}
      onClick={noProvider ? openWizard : llmDisabled ? () => void gateModule('llm') : undefined}
      style={noProvider || llmDisabled ? { cursor: 'pointer' } : undefined}
    >
      {statusLabel}
    </Badge>
  );

  return (
    <div className={classes.controlBar}>
      <AttachmentChips
        attachments={attachments}
        onRemove={remove}
        disabled={inputDisabled}
        className={classes.attachmentRow}
      />
      <Group gap="xs" wrap="nowrap">
        {showEqualizer ? (
          <StatusEqualizer
            status={status as EqualizerStatus}
            color={`var(--mantine-color-${STATUS_COLORS[status]}-filled)`}
            className={classes.statusEqSlot}
          />
        ) : noProvider ? (
          <Tooltip label={t('controlBar.setupHint')}>{statusBadge}</Tooltip>
        ) : llmDisabled ? (
          <Tooltip label={t('controlBar.disabledHint')}>{statusBadge}</Tooltip>
        ) : (
          statusBadge
        )}

        {busy && !disabled && (
          <Tooltip label={t('controlBar.stop')}>
            <ActionIcon
              size="lg"
              variant="filled"
              color="red"
              onClick={cancel}
              aria-label={t('controlBar.stop')}
            >
              <IconPlayerStopFilled size={16} />
            </ActionIcon>
          </Tooltip>
        )}

        <Tooltip label={micOn ? t('controlBar.micOff') : t('controlBar.micOn')}>
          <ActionIcon
            size="lg"
            variant={micOn ? 'light' : 'default'}
            color={listening && micMode === 'always' ? 'red' : undefined}
            // Перехватчик STT: включение микрофона без активного
            // STT упирается в модалку («не настроен» / «выключен — включить?»).
            // ВЫКЛЮЧЕНИЕ работает всегда — гейт только на пути включения.
            onClick={() => {
              if (!micOn && gateModule('stt')) return;
              toggleMic();
            }}
            disabled={disabled}
            aria-label={t('controlBar.micAria')}
          >
            {micOn ? <IconMicrophone size={18} /> : <IconMicrophoneOff size={18} />}
          </ActionIcon>
        </Tooltip>

        <Tooltip
          label={micMode === 'ptt' ? t('controlBar.pttTooltip') : t('controlBar.alwaysTooltip')}
        >
          <Button variant="default" size="sm" onClick={toggleMicMode} disabled={disabled}>
            {micMode === 'ptt' ? t('controlBar.ptt') : t('controlBar.always')}
          </Button>
        </Tooltip>

        {micOn && micMode === 'ptt' && (
          <Button
            variant={listening ? 'filled' : 'light'}
            color={listening ? 'red' : undefined}
            disabled={disabled}
            onPointerDown={pttPress}
            onPointerUp={pttRelease}
            onPointerLeave={pttRelease}
            onPointerCancel={pttRelease}
          >
            {t('controlBar.hold')}
          </Button>
        )}

        <TextInput
          className={classes.chatInput}
          value={text}
          disabled={inputDisabled}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
          }}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          placeholder={lastMessage ? preview(lastMessage) : t('session.new')}
          leftSectionPointerEvents="all"
          leftSection={
            // Плюсик — прикрепить файлы: системный диалог открывает main.
            <Tooltip label={tCommon('attachFiles')}>
              <ActionIcon
                variant="subtle"
                onClick={pick}
                disabled={inputDisabled}
                aria-label={tCommon('attachFiles')}
              >
                <IconPlus size={16} />
              </ActionIcon>
            </Tooltip>
          }
          rightSectionPointerEvents="all"
          rightSection={
            <ActionIcon
              variant="subtle"
              onClick={send}
              disabled={inputDisabled}
              aria-label={t('controlBar.send')}
            >
              <IconSend size={16} />
            </ActionIcon>
          }
        />
      </Group>
    </div>
  );
}

export { ControlBar };
