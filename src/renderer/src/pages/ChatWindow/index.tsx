import '@mantine/core/styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Button,
  Card,
  Drawer,
  Group,
  MantineProvider,
  Modal,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { IconHistory, IconMessagePlus, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { cssVariablesResolver, theme } from '@renderer/theme';
import {
  ChatTranscript,
  type ChatTranscriptHandle,
} from '@renderer/components/Chat/ChatTranscript';
import { ChatInput } from '@renderer/components/Chat/ChatInput';
import { isSummaryEntry, type SessionMessageEntry } from '@renderer/store/useSessionStore';
import { messageLabel, sessionPreview, sessionTitle } from '@renderer/lib/session-labels';
import { WindowTitleBar, TITLE_BAR_HEIGHT } from '@renderer/components/WindowTitleBar';
import classes from './ChatWindow.module.scss';

// Отдельное окно текстового чата (renderer-ветка ?mode=chat) —
// репрезентация ChatPage. Окном управляет main (src/main/ipc/chat-window.ts);
// открывается кнопкой в хэдере приложения либо пунктом трея «Open Chat».
//
// Живых сторов здесь НЕТ (AgentClient в этом окне инертен): всё состояние
// приезжает кадрами-зеркалом от окна Home (полный кадр при загрузке через
// getState + патчи изменившихся полей через onState; патчи, пришедшие до
// готовности полного кадра, копятся в очередь и домердживаются поверх — main
// мог отправить их после снапшота getState). Команды (отправка/Stop/Mute/новая
// сессия) уходят обратным маршрутом и исполняются в Home штатными экшенами
// сторов — session routing не дублируется.
//
// Лента и инпут — общие компоненты components/Chat (те же, что в ChatPage).
// Перехватчик Mute здесь ЛОКАЛЬНЫЙ: PipelineErrorModal живёт
// в окне Home, поэтому при снятии mute без активного TTS показываем свою
// минимальную модалку с теми же текстами (`errors` pipeline.*), без кнопок
// действий — настройка провайдеров остаётся в главном окне.
//
// Тексты — i18n-неймспейсы `history` (chat.* + chatWindow.*), `errors`, `common`.
// Инициализация i18n живёт в общем бутстрапе main.tsx; окно создаётся по
// требованию и потому всегда читает актуальный язык из store.

type ChatWindowFrame = NonNullable<Awaited<ReturnType<typeof window.electronChatWindow.getState>>>;
type ChatWindowPatch = Parameters<typeof window.electronChatWindow.pushState>[0];

// Стартовый кадр до ответа getState (обычно мгновенного) и фолбэк его ошибки.
const EMPTY_FRAME: ChatWindowFrame = {
  sessionId: null,
  entries: [],
  sessions: [],
  awaitingReply: false,
  busy: false,
  reacting: false,
  muted: false,
  streamingText: null,
  toolCalls: [],
  tts: 'not-configured',
};

// Порционный рендер списка истории в Drawer (паттерн HistoryListPage: маунт всех
// карточек разом на сотнях сессий лагает; подгрузка — сентинел + IO).
const HISTORY_PAGE_SIZE = 40;

function ChatWindowContent(): React.JSX.Element {
  const { t, i18n } = useTranslation('history');
  const { t: tErrors } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');

  const [frame, setFrame] = useState<ChatWindowFrame | null>(null);
  // Гейт Mute: вид недоступности TTS в момент клика (null — модалка скрыта).
  const [ttsGate, setTtsGate] = useState<'not-configured' | 'disabled' | null>(null);
  // Drawer истории: список сессий, клик = переключение.
  const [historyOpen, setHistoryOpen] = useState(false);
  // Сколько карточек истории показываем; растёт при прокрутке до сентинела.
  const [visibleCount, setVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const transcriptRef = useRef<ChatTranscriptHandle>(null);

  // Содержимое Drawer появляется на кадр позже открытия, поэтому эффект по
  // historyOpen может застать пустой портал. Подключаем наблюдатель через ref
  // при появлении узла. После каждой порции key={visibleCount} создаёт новый
  // узел, чтобы повторно проверить видимость даже без прокрутки.
  const sentinelObserver = useRef<IntersectionObserver | null>(null);
  const sentinelRef = useCallback((el: HTMLDivElement | null) => {
    sentinelObserver.current?.disconnect();
    sentinelObserver.current = null;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((count) => count + HISTORY_PAGE_SIZE);
        }
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(el);
    sentinelObserver.current = observer;
  }, []);

  // Заголовок системного тайтлбара (язык фиксируется на момент открытия окна).
  useEffect(() => {
    document.title = t('chatWindow.windowTitle');
  }, [t]);

  useEffect(() => {
    let disposed = false;
    // Патчи до готовности полного кадра — в очередь (см. шапку файла).
    let ready = false;
    const pending: ChatWindowPatch[] = [];

    const off = window.electronChatWindow.onState((patch) => {
      if (disposed) return;
      if (!ready) {
        pending.push(patch);
        return;
      }
      setFrame((f) => ({ ...(f ?? EMPTY_FRAME), ...patch }));
    });

    void window.electronChatWindow
      .getState()
      .then((full) => {
        if (disposed) return;
        ready = true;
        const merged = pending.reduce<ChatWindowFrame>(
          (acc, p) => ({ ...acc, ...p }),
          full ?? EMPTY_FRAME,
        );
        pending.length = 0;
        setFrame(merged);
      })
      .catch((e) => {
        console.error('[ChatWindow] getState failed:', e);
        if (disposed) return;
        ready = true;
        setFrame((f) => f ?? EMPTY_FRAME);
      });

    return () => {
      disposed = true;
      off();
    };
  }, []);

  // Прилипание ко дну при смене сессии (переключение из Drawer / новая сессия /
  // ленивое создание при первой реплике) — аналог сброса stick в ChatPage при
  // смене chatId.
  const sessionId = frame?.sessionId ?? null;
  useEffect(() => {
    transcriptRef.current?.stickToBottom();
  }, [sessionId]);

  const totalSessions = frame?.sessions.length ?? 0;
  const hasMore = visibleCount < totalSessions;

  // Кадр ещё не приехал — пустой фон (getState обычно мгновенный).
  if (!frame) return <div className={classes.root} />;

  // Заголовок: title из меты (если сессия уже на диске) → иначе первая реплика.
  const firstUser = frame.entries.find(
    (m): m is SessionMessageEntry => !isSummaryEntry(m) && m.role === 'user',
  );
  const session = frame.sessions.find((item) => item.id === frame.sessionId);
  const title = session
    ? sessionTitle(session)
    : firstUser
      ? messageLabel(firstUser)
      : t('newChat');

  const toggleMute = (): void => {
    // Как и в основном окне, отключать звук можно всегда. Для включения без
    // активного TTS показываем локальную подсказку.
    if (frame.muted && frame.tts !== 'active') {
      setTtsGate(frame.tts === 'disabled' ? 'disabled' : 'not-configured');
      return;
    }
    window.electronChatWindow.sendCommand({ type: 'setMuted', muted: !frame.muted });
  };

  // Клик по карточке истории: переключение — штатным openSession в Home (гарды
  // busy/«уже активная» внутри); Drawer закрываем в любом случае.
  const openSessionFromDrawer = (id: string): void => {
    if (frame.busy) return;
    if (id !== frame.sessionId) {
      window.electronChatWindow.sendCommand({ type: 'openSession', id });
    }
    setHistoryOpen(false);
  };

  return (
    <div className={classes.root}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          {/* Тултипы верхнего ряда — снизу: дефолтный top всплывает над кнопками
              в зону кастомного тайтлбара и кнопок-светофора. */}
          <Tooltip label={t('title')} position="bottom">
            <ActionIcon
              variant="default"
              color="gray"
              onClick={() => {
                setVisibleCount(HISTORY_PAGE_SIZE); // свежеоткрытый список — с первой порции
                setHistoryOpen(true);
              }}
              aria-label={t('title')}
            >
              <IconHistory size={18} />
            </ActionIcon>
          </Tooltip>
          <Title order={4} className={classes.title}>
            {title}
          </Title>
        </Group>
        <Group gap="sm" wrap="nowrap">
          <Tooltip
            label={frame.busy ? t('chatWindow.waitReply') : t('chatWindow.newSession')}
            position="bottom"
          >
            <ActionIcon
              variant="filled"
              color="gray"
              disabled={frame.busy}
              onClick={() => window.electronChatWindow.sendCommand({ type: 'newSession' })}
              aria-label={t('chatWindow.newSession')}
            >
              <IconMessagePlus size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip
            label={frame.muted ? t('chat.voiceOffTooltip') : t('chat.voiceOnTooltip')}
            position="bottom"
          >
            <ActionIcon
              variant="filled"
              color="gray"
              onClick={toggleMute}
              aria-label={frame.muted ? t('chat.enableVoice') : t('chat.muteVoice')}
            >
              {frame.muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <ChatTranscript
        ref={transcriptRef}
        entries={frame.entries}
        toolCalls={frame.toolCalls}
        awaitingReply={frame.awaitingReply}
        streamingText={frame.streamingText}
      />

      <ChatInput
        busy={frame.busy}
        reacting={frame.reacting}
        onTyping={reportTyping}
        onCancel={() => window.electronChatWindow.sendCommand({ type: 'cancel' })}
        onSend={(text, attachmentIds) => {
          transcriptRef.current?.stickToBottom(); // своя реплика всегда возвращает к низу
          // Вложения: id глобальны (стэш живёт в main), поэтому команда
          // просто форвардит их в Home — тот отправит штатным sendText стора.
          window.electronChatWindow.sendCommand({
            type: 'sendText',
            text,
            ...(attachmentIds.length > 0 ? { attachments: attachmentIds } : {}),
          });
        }}
      />

      {/* Drawer истории: МИНИМАЛЬНЫЙ
          список сессий — только переключение, без rename/delete (управление
          сессиями остаётся в главном окне). Карточки — упрощённый вид
          HistoryListPage (без Menu — именно Card+Menu лагали на сотнях). */}
      <Drawer
        opened={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={t('title')}
        position="left"
        size="85%"
        // И панель, и затемнение должны начинаться ниже системных кнопок.
        styles={{
          overlay: { top: TITLE_BAR_HEIGHT },
          content: {
            marginTop: TITLE_BAR_HEIGHT,
            height: `calc(100% - ${TITLE_BAR_HEIGHT}px)`,
          },
        }}
      >
        {frame.sessions.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('empty')}
          </Text>
        ) : (
          <Stack gap="sm">
            {frame.sessions.slice(0, visibleCount).map((chat) => {
              const active = chat.id === frame.sessionId;
              return (
                <Card
                  key={chat.id}
                  withBorder
                  radius="md"
                  padding="sm"
                  onClick={() => openSessionFromDrawer(chat.id)}
                  style={{
                    cursor: frame.busy ? 'not-allowed' : 'pointer',
                    opacity: frame.busy ? 0.6 : 1,
                    // Активная сессия — акцентная рамка (radio-семантика списка).
                    ...(active ? { borderColor: 'var(--mantine-primary-color-filled)' } : {}),
                  }}
                >
                  {/* Заголовок — flex:1 + width:0 (режется многоточием, карточку не
                      раздвигает), дата не сжимается — как в HistoryListPage. */}
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={500} truncate flex={1} w={0}>
                      {sessionTitle(chat)}
                    </Text>
                    <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {new Date(chat.updatedAt).toLocaleString(i18n.language)}
                    </Text>
                  </Group>
                  {chat.lastMessage && (
                    // anywhere — длинное слово без пробелов (ссылка) тоже переносится и не раздвигает
                    // карточку; на экране всё равно одна строка с многоточием (lineClamp).
                    <Text size="sm" c="dimmed" lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
                      {sessionPreview(chat)}
                    </Text>
                  )}
                </Card>
              );
            })}
            {/* key={visibleCount} — ремаунт сентинела на каждую порцию: свежий
                observer + первичный отчёт как перепроверка (см. комментарий у
                sentinelRef). */}
            {hasMore && <div key={visibleCount} ref={sentinelRef} style={{ height: 1 }} />}
          </Stack>
        )}
      </Drawer>

      <Modal
        opened={ttsGate !== null}
        onClose={() => setTtsGate(null)}
        title={
          ttsGate
            ? tErrors(
                ttsGate === 'disabled' ? 'pipeline.disabledTitle' : 'pipeline.notConfiguredTitle',
                { module: tErrors('pipeline.module.tts') },
              )
            : ''
        }
        centered
      >
        <Text size="sm">
          {ttsGate === 'disabled'
            ? tErrors('pipeline.disabled.tts')
            : `${tErrors('pipeline.notConfigured.tts')} ${tErrors('pipeline.pickProvider')}`}
        </Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setTtsGate(null)}>
            {tCommon('close')}
          </Button>
        </Group>
      </Modal>
    </div>
  );
}

function reportTyping(active: boolean): void {
  window.electronChatWindow.sendCommand({ type: 'typing', active });
}

function ChatWindowPage(): React.JSX.Element {
  const { t } = useTranslation('history');
  return (
    <MantineProvider
      theme={theme}
      defaultColorScheme="dark"
      cssVariablesResolver={cssVariablesResolver}
    >
      <div className={classes.window}>
        <WindowTitleBar title={t('chatWindow.windowTitle')} />
        <ChatWindowContent />
      </div>
    </MantineProvider>
  );
}

export { ChatWindowPage };
