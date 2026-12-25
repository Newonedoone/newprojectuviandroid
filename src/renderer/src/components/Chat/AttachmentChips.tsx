import { Group, Pill } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { ChatAttachmentMeta } from './useChatAttachments';

// Чипы выбранных вложений чат-реплики — презентационный ряд над
// полем ввода, общий для всех трёх поверхностей (ControlBar на Home, ChatPage,
// окно чата). Состояние выбора живёт в хуке useChatAttachments (отдельный файл —
// требование react-refresh «только компоненты в файле компонента»).

// Размер для чипа: до мегабайта — целые KB, дальше — MB с одним знаком.
function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

interface AttachmentChipsProps {
  attachments: ChatAttachmentMeta[];
  onRemove: (id: string) => void;
  /** Блокировка удаления на время хода (инпуты поверхности и так задизейблены). */
  disabled?: boolean;
  className?: string;
}

/** Ряд чипов выбранных вложений; пустой список не рендерится вовсе. */
function AttachmentChips({
  attachments,
  onRemove,
  disabled = false,
  className,
}: AttachmentChipsProps): React.JSX.Element | null {
  const { t } = useTranslation('common');
  if (attachments.length === 0) return null;
  return (
    <Group gap="xs" className={className}>
      {attachments.map((a) => (
        <Pill
          key={a.id}
          withRemoveButton
          disabled={disabled}
          onRemove={() => onRemove(a.id)}
          removeButtonProps={{ 'aria-label': t('removeAttachment') }}
        >
          {a.name} · {formatSize(a.size)}
        </Pill>
      ))}
    </Group>
  );
}

export { AttachmentChips };
