import { useState } from 'react';
import { ActionIcon, Group, Text, Textarea, Tooltip, Typography } from '@mantine/core';
import { IconEye, IconPencil } from '@tabler/icons-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import classes from './MarkdownEditor.module.scss';

// Контролируемый markdown-редактор тела SKILL.md: механика DocEditor (тогл
// Preview/Edit, Mantine Textarea ⇄ react-markdown), но без привязки к
// docKey/electronCharacter — value/onChange, сохранение на стороне страницы.
// Локальная копия в pages/Skills осознанно: DocEditor не трогаем (меньше риска
// регрессии Character-страниц); общий компонент — при третьем потребителе.

interface MarkdownEditorProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function MarkdownEditor({ label, value, onChange }: MarkdownEditorProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `skills` (editor.*); label приходит
  // переведённым от страницы-хозяина.
  const { t } = useTranslation('skills');
  // Страница редактора открывается ради правки — стартуем в режиме Edit
  // (в отличие от DocEditor, где документ сначала читают).
  const [editing, setEditing] = useState(true);

  return (
    <div>
      <Group justify="space-between" mb={4}>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <Tooltip label={editing ? t('editor.preview') : t('editor.edit')}>
          <ActionIcon
            variant="default"
            aria-label={editing ? t('editor.preview') : t('editor.edit')}
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? <IconEye size={16} /> : <IconPencil size={16} />}
          </ActionIcon>
        </Tooltip>
      </Group>

      {editing ? (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          autosize
          minRows={12}
          spellCheck={false}
          classNames={{ input: classes.editorInput }}
          aria-label={t('editor.sourceAria')}
        />
      ) : (
        <Typography className={classes.preview}>
          <Markdown remarkPlugins={[remarkGfm]}>{value}</Markdown>
        </Typography>
      )}
    </div>
  );
}

export { MarkdownEditor };
