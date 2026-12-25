import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { Badge, Divider, Group, Loader, ScrollArea, Stack, Text, Typography } from '@mantine/core';
import { IconCheck, IconTool, IconX } from '@tabler/icons-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import { isSummaryEntry, type SessionEntry } from '@renderer/store/useSessionStore';
import { messageLabel } from '@renderer/lib/session-labels';
import classes from './Chat.module.scss';

// Лента сообщений чата — презентационная часть ChatPage, вынесенная в общий
// компонент: её рендерят и ChatPage (данные из живых сторов),
// и отдельное окно чата (данные из кадров-зеркала chatWindow:state). Компонент
// намеренно НЕ читает сторы сам — только пропсы: в окне чата живых сторов нет
// (AgentClient там инертен), всё состояние приезжает кадрами от Home.
//
// Внутри — скролл с «прилипанием ко дну»: автоскроллим только пока пользователь
// и так у дна, иначе рост стримящегося черновика прибивал бы чтение истории.
// Хосту наружу отдаётся императивный stickToBottom() (своя реплика всегда
// возвращает к низу — зовётся перед отправкой).
// Тексты — i18n-неймспейс `history` (chat.*); содержимое сообщений и имена
// инструментов в чипах — данные, не переводятся.

/** Чип вызова инструмента текущего хода (структурно совместим с ToolCallInfo). */
export interface TranscriptToolCall {
  id: string;
  label: string;
  status: 'running' | 'done' | 'error';
}

export interface ChatTranscriptHandle {
  /** Прилипнуть ко дну и проскроллить вниз (своя реплика/отправка). */
  stickToBottom: () => void;
}

interface ChatTranscriptProps {
  entries: SessionEntry[];
  toolCalls: readonly TranscriptToolCall[];
  awaitingReply: boolean;
  streamingText: string | null;
  ref?: Ref<ChatTranscriptHandle>;
}

function ChatTranscript({
  entries,
  toolCalls,
  awaitingReply,
  streamingText,
  ref,
}: ChatTranscriptProps): React.JSX.Element {
  const { t } = useTranslation('history');

  const viewportRef = useRef<HTMLDivElement>(null);
  // Прилипание к низу: автоскроллим только пока пользователь и так у дна — иначе
  // рост стримящегося черновика «прибивал» бы скролл при чтении истории выше.
  const stickToBottomRef = useRef(true);

  useImperativeHandle(ref, () => ({
    stickToBottom: () => {
      stickToBottomRef.current = true;
      const v = viewportRef.current;
      if (v) v.scrollTo({ top: v.scrollHeight });
    },
  }));

  // Автоскролл вниз при новых записях, росте черновика и индикаторе ожидания.
  useEffect(() => {
    const v = viewportRef.current;
    if (v && stickToBottomRef.current) v.scrollTo({ top: v.scrollHeight });
  }, [entries.length, awaitingReply, toolCalls.length, streamingText]);

  return (
    <ScrollArea
      className={classes.messages}
      viewportRef={viewportRef}
      onScrollPositionChange={({ y }) => {
        // Обновляем «прилипание» по фактической позиции (порог — чтобы дрожание
        // раскладки у самого дна не отклеивало). Программный scrollTo тоже сюда
        // приходит и честно возвращает true.
        const v = viewportRef.current;
        if (v) stickToBottomRef.current = v.scrollHeight - y - v.clientHeight < 80;
      }}
    >
      <Stack gap="sm" py="xs">
        {entries.length === 0 && !awaitingReply && (
          <Text c="dimmed" size="sm" ta="center" py="xl">
            {t('chat.empty')}
          </Text>
        )}

        {entries.map((m, i) => {
          // Чекпойнт компакции — тонкий разделитель «… summarized».
          // Сами свёрнутые сообщения остаются выше (полный транскрипт виден).
          // С числом — плюрализуемый ключ (i18next count), без числа — простой.
          if (isSummaryEntry(m)) {
            const label = m.replaces
              ? t('chat.summarizedCount', { count: m.replaces })
              : t('chat.summarized');
            return <Divider key={i} my="xs" label={label} labelPosition="center" c="dimmed" />;
          }
          if (m.role === 'user' && m.via === 'interaction') {
            return (
              <Text key={i} size="sm" c="dimmed" ta="center" fs="italic" py="xs">
                {messageLabel(m)}
              </Text>
            );
          }
          // tool-запись — чип с именем инструмента и статусом из результата. Неудача —
          // `ok: false` (наши тулы и ошибки AI SDK, см. unwrapToolOutput в main/agent/loop.ts)
          // или `isError: true` (MCP-серверы); та же проверка у живого статуса —
          // isFailedToolOutput там же.
          if (m.role === 'tool') {
            const r = m.result as { ok?: unknown; isError?: unknown } | null | undefined;
            const ok = !(r && typeof r === 'object' && (r.ok === false || r.isError === true));
            return (
              <Group key={i} gap="xs" className={classes.rowAssistant}>
                <Badge
                  variant="light"
                  color={ok ? 'green' : 'red'}
                  leftSection={ok ? <IconCheck size={12} /> : <IconX size={12} />}
                  rightSection={<IconTool size={12} />}
                  tt="none"
                >
                  {m.name ?? 'tool'}
                </Badge>
              </Group>
            );
          }
          // assistant без текста (только tool-вызов) — не рисуем пустой пузырь.
          if (m.role === 'assistant' && !m.content.trim()) return null;
          return (
            <div key={i} className={m.role === 'user' ? classes.rowUser : classes.rowAssistant}>
              {m.role === 'user' ? (
                // source — метка внешнего канала (watcher, напр. Telegram): бейдж над пузырём.
                // Generic по значению source (не хардкод канала) — новый канал добавляется данными.
                <Stack gap={4} align="flex-end" className={classes.userColumn}>
                  {m.source && (
                    <Badge size="xs" variant="light" color="gray" radius="sm" tt="none">
                      {m.source}
                    </Badge>
                  )}
                  <div className={`${classes.bubble} ${classes.bubbleUser}`}>{m.content}</div>
                </Stack>
              ) : (
                <Typography className={`${classes.bubble} ${classes.bubbleAssistant}`}>
                  <Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown>
                </Typography>
              )}
            </div>
          );
        })}

        {toolCalls.length > 0 && (
          <Group gap="xs" className={classes.rowAssistant}>
            {toolCalls.map((tc) => (
              <Badge
                key={tc.id}
                variant="light"
                color={tc.status === 'error' ? 'red' : tc.status === 'done' ? 'green' : 'violet'}
                leftSection={
                  tc.status === 'running' ? (
                    <Loader type="dots" size={10} color="violet" />
                  ) : tc.status === 'done' ? (
                    <IconCheck size={12} />
                  ) : (
                    <IconX size={12} />
                  )
                }
                rightSection={<IconTool size={12} />}
                tt="none"
              >
                {tc.label}
              </Badge>
            ))}
          </Group>
        )}

        {/* Живой черновик стрима: растущий пузырь ответа по мере отдачи
            LLM; вытесняет индикатор ожидания. Финализация хода (assistantTurn)
            замещает его записями транскрипта. Пути без дельт (блокирующий фолбэк)
            оставляют черновик пустым — тогда индикатор как раньше. */}
        {streamingText ? (
          <div className={classes.rowAssistant}>
            <Typography className={`${classes.bubble} ${classes.bubbleAssistant}`}>
              <Markdown remarkPlugins={[remarkGfm]}>{streamingText}</Markdown>
            </Typography>
          </div>
        ) : (
          awaitingReply && (
            <div className={classes.rowAssistant}>
              <div className={`${classes.bubble} ${classes.bubbleAssistant} ${classes.pending}`}>
                <Loader type="dots" size="sm" />
              </div>
            </div>
          )
        )}
      </Stack>
    </ScrollArea>
  );
}

export { ChatTranscript };
