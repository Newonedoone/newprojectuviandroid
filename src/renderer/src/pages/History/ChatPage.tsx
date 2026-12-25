import { useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ActionIcon, Group, Title, Tooltip } from '@mantine/core';
import { IconChevronLeft, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { messageLabel, sessionTitle } from '@renderer/lib/session-labels';
import {
  useSessionStore,
  isSummaryEntry,
  type SessionMessageEntry,
} from '@renderer/store/useSessionStore';
import {
  ChatTranscript,
  type ChatTranscriptHandle,
} from '@renderer/components/Chat/ChatTranscript';
import { ChatInput } from '@renderer/components/Chat/ChatInput';
import classes from './ChatPage.module.scss';

// Страница конкретной сессии — классический чат: заголовок + Back + тогл TTS
// сверху, лента сообщений, инпут снизу. Лента и инпут — общие компоненты
// components/Chat (их же рендерит отдельное окно чата).
// Сообщения и статус ожидания берутся из useSessionStore (живое состояние
// сквозной сессии); ввод уходит через тот же System 2 (useAssistantStore.sendText),
// что и с Home. Подписи берём из history и common. Сообщения не переводим.
function ChatPage(): React.JSX.Element {
  const { t } = useTranslation('history');
  const { chatId } = useParams<{ chatId: string }>();
  const navigate = useNavigate();

  const openSession = useSessionStore((s) => s.openSession);
  const entries = useSessionStore((s) => s.currentEntries);
  const awaitingReply = useSessionStore((s) => s.awaitingReply);
  const session = useSessionStore((s) => s.sessions.find((x) => x.id === chatId));

  const setTyping = useAssistantStore((s) => s.setTyping);
  const sendText = useAssistantStore((s) => s.sendText);
  const cancel = useAssistantStore((s) => s.cancel);
  const muted = useAssistantStore((s) => s.muted);
  const setMuted = useAssistantStore((s) => s.setMuted);
  // Перехватчик TTS: СНЯТИЕ mute без активного TTS — модалка;
  // замьютиться можно всегда (переход в текстовый режим TTS не требует).
  const gateModule = useAssistantStore((s) => s.gateModule);
  // Во время автоматической реакции можно отправить свою реплику.
  const busy = useAssistantStore((s) => s.busy);
  const reacting = useAssistantStore((s) => s.reacting);
  // Вызовы инструментов текущего хода — чипы tool-call над индикатором ожидания.
  const toolCalls = useAssistantStore((s) => s.toolCalls);
  // Живой черновик стримящегося ответа — пузырь вместо индикатора.
  const streamingText = useAssistantStore((s) => s.streamingText);

  const transcriptRef = useRef<ChatTranscriptHandle>(null);

  // Открыть сессию при заходе/смене id. Если она уже активная — openSession сам
  // не перечитывает (используется живое состояние стора).
  useEffect(() => {
    transcriptRef.current?.stickToBottom(); // свежеоткрытый чат — от дна
    if (chatId) void openSession(chatId);
  }, [chatId, openSession]);

  // Mute при уходе со страницы НЕ сбрасывается: тогл стал глобальным
  // и персистится в electron-store; «почему агент молчит» видно по иконке на Home
  // и галочке в трее.

  // Заголовок: title из meta (если сессия уже на диске) → иначе первая реплика.
  const firstUser = entries.find(
    (m): m is SessionMessageEntry => !isSummaryEntry(m) && m.role === 'user',
  );
  const title = session
    ? sessionTitle(session)
    : firstUser
      ? messageLabel(firstUser)
      : t('newChat');

  return (
    <div className={classes.chatRoot}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          <ActionIcon
            variant="default"
            color="gray"
            onClick={() => navigate(-1)}
            aria-label={t('chat.back')}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Title order={4} className={classes.title}>
            {title}
          </Title>
        </Group>
        <Tooltip label={muted ? t('chat.voiceOffTooltip') : t('chat.voiceOnTooltip')}>
          <ActionIcon
            variant="filled"
            color="gray"
            onClick={() => {
              if (muted && gateModule('tts')) return;
              setMuted(!muted);
            }}
            aria-label={muted ? t('chat.enableVoice') : t('chat.muteVoice')}
          >
            {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
          </ActionIcon>
        </Tooltip>
      </Group>

      <ChatTranscript
        ref={transcriptRef}
        entries={entries}
        toolCalls={toolCalls}
        awaitingReply={awaitingReply}
        streamingText={streamingText}
      />

      <ChatInput
        busy={busy}
        reacting={reacting}
        onCancel={cancel}
        onTyping={setTyping}
        onSend={(text, attachmentIds) => {
          transcriptRef.current?.stickToBottom(); // своя реплика всегда возвращает к низу
          sendText(text, attachmentIds);
        }}
      />
    </div>
  );
}

export { ChatPage };
