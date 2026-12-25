import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  ScrollArea,
  Textarea,
  Tooltip,
  Typography,
} from '@mantine/core';
import { IconDeviceFloppy, IconEye, IconPencil } from '@tabler/icons-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import classes from './DocEditor.module.scss';

// Облегчённый markdown-редактор: связка react-markdown (просмотр) ⇄ Mantine
// Textarea (правка), без тяжёлого WYSIWYG. Источник истины — файл в
// userData/workspace/ (AGENTS.md / USER.md), читаем/пишем через
// window.electronCharacter. Документ — контекст агента, поэтому после
// сохранения дёргаем refreshContext, чтобы System 2 пересобрал системный промпт.
// Тексты — i18n-неймспейс `character` (editor.*); сами документы —
// пользовательские данные, не переводятся.

interface DocEditorProps {
  docKey: 'agent' | 'user' | 'memory';
}

function DocEditor({ docKey }: DocEditorProps): React.JSX.Element {
  const { t } = useTranslation('character');
  const { t: tCommon } = useTranslation('common');
  const refreshContext = useAssistantStore((s) => s.refreshContext);

  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  // Ошибка хранится сырыми данными (вид + текст), перевод — в рендере: алерт
  // перерисуется на новом языке при его смене, а эффект не зависит от t().
  const [error, setError] = useState<{ kind: 'load' | 'save'; message: string } | null>(null);

  useEffect(() => {
    let alive = true;
    window.electronCharacter
      .getDoc(docKey)
      .then((content) => {
        if (!alive) return;
        setSaved(content);
        setDraft(content);
      })
      .catch((e) => {
        if (alive) setError({ kind: 'load', message: String(e) });
      });
    return () => {
      alive = false;
    };
  }, [docKey]);

  const dirty = saved !== null && draft !== saved;

  async function handleSave(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      await window.electronCharacter.setDoc(docKey, draft);
      setSaved(draft);
      // Применить новый контекст к живому System 2 (без перезапуска).
      await refreshContext();
    } catch (e) {
      setError({ kind: 'save', message: String(e) });
    } finally {
      setSaving(false);
    }
  }

  if (saved === null && !error) {
    return (
      <Group justify="center" py="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  return (
    <>
      <Group justify="flex-end" gap="xs">
        <Tooltip label={editing ? t('editor.preview') : t('editor.edit')}>
          <ActionIcon
            variant="default"
            size="md"
            aria-label={editing ? t('editor.preview') : t('editor.edit')}
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? <IconEye size={18} /> : <IconPencil size={18} />}
          </ActionIcon>
        </Tooltip>

        <Button
          size="xs"
          leftSection={<IconDeviceFloppy size={18} />}
          onClick={() => void handleSave()}
          loading={saving}
          disabled={!dirty}
        >
          {tCommon('save')}
        </Button>
      </Group>

      {error && (
        <Alert color="red" variant="light">
          {t(error.kind === 'load' ? 'editor.loadError' : 'editor.saveError', {
            error: error.message,
          })}
        </Alert>
      )}

      {/* Скроллится только контент; панель кнопок и Alert выше — фиксированы,
          чтобы Save/Preview были доступны из любого положения прокрутки.
          Отступ больше, чем у HistoryListPage (132): сверху ещё Title + Tabs +
          ряд кнопок раздела Character. */}
      <ScrollArea.Autosize mah="calc(100vh - 232px)" miw="100%">
        {editing ? (
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.currentTarget.value)}
            autosize
            minRows={18}
            spellCheck={false}
            classNames={{ input: classes.editorInput }}
            aria-label={t('editor.sourceAria')}
          />
        ) : (
          <Typography className={classes.preview}>
            <Markdown remarkPlugins={[remarkGfm]}>{draft}</Markdown>
          </Typography>
        )}
      </ScrollArea.Autosize>
    </>
  );
}

export { DocEditor };
