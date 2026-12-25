import { useEffect, useState } from 'react';
import { ActionIcon, Group, Textarea, Tooltip } from '@mantine/core';
import { useInteractionDraft } from './useInteractionDraft';
import { IconPlayerStopFilled, IconPlus, IconSend } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { AttachmentChips } from './AttachmentChips';
import { useChatAttachments } from './useChatAttachments';
import classes from './Chat.module.scss';

// Общее поле ввода для ChatPage и отдельного окна чата.
// Текст живёт локально; onSend получает уже обрезанную реплику и id вложений
// (инпут и чипы очищаются сами). Обычный ответ блокирует ввод, на месте Send
// появляется Stop. При реакции на захват доступны обе кнопки.
// Вложения: плюсик слева (системный диалог main), чипы — над полем;
// реплика может состоять из одних вложений (текст пустой).

interface ChatInputProps {
  busy: boolean;
  reacting: boolean;
  onSend: (text: string, attachmentIds: string[]) => void;
  onCancel: () => void;
  onTyping: (active: boolean) => void;
}

function ChatInput({
  busy,
  reacting,
  onSend,
  onCancel,
  onTyping,
}: ChatInputProps): React.JSX.Element {
  const { t } = useTranslation('history');
  const { t: tCommon } = useTranslation('common');
  const [text, setText] = useState('');
  const { attachments, pick, remove, clear } = useChatAttachments();

  const locked = busy && !reacting;
  useInteractionDraft(!!text.trim() || attachments.length > 0);
  useEffect(() => () => onTyping(false), [locked, onTyping]);

  const send = (): void => {
    const value = text.trim();
    if (!value && attachments.length === 0) return;
    const ids = attachments.map((a) => a.id);
    setText('');
    clear();
    onSend(value, ids);
  };

  return (
    <div className={classes.input}>
      <AttachmentChips
        attachments={attachments}
        onRemove={remove}
        disabled={locked}
        className={classes.attachments}
      />
      <Textarea
        value={text}
        onFocus={() => onTyping(true)}
        onBlur={() => onTyping(false)}
        disabled={locked}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Enter — отправить, Shift+Enter — перенос строки.
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        placeholder={t('chat.placeholder')}
        autosize
        minRows={3}
        maxRows={5}
        leftSectionPointerEvents="all"
        // Симметрия с правой секцией (см. rightSectionWidth ниже).
        leftSectionWidth={48}
        leftSection={
          // Плюсик — прикрепить файлы: системный диалог открывает main.
          <Tooltip label={tCommon('attachFiles')}>
            <ActionIcon
              variant="subtle"
              onClick={pick}
              disabled={locked}
              aria-label={tCommon('attachFiles')}
            >
              <IconPlus size={18} />
            </ActionIcon>
          </Tooltip>
        }
        rightSectionPointerEvents="all"
        // Штатная секция (34px) прижимает кнопку почти вплотную к правому краю —
        // на высоком textarea это читается асимметрией с левым паддингом текста.
        rightSectionWidth={reacting ? 84 : 48}
        rightSection={
          <Group gap={4} wrap="nowrap">
            {busy && (
              <Tooltip label={tCommon('stop')}>
                <ActionIcon
                  variant="filled"
                  color="red"
                  onClick={onCancel}
                  aria-label={tCommon('stop')}
                >
                  <IconPlayerStopFilled size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            {!locked && (
              <ActionIcon
                variant="subtle"
                onClick={send}
                aria-label={tCommon('send')}
                disabled={!text.trim() && attachments.length === 0}
              >
                <IconSend size={18} />
              </ActionIcon>
            )}
          </Group>
        }
      />
    </div>
  );
}

export { ChatInput };
