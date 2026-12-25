import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { IconAlertCircle, IconChevronLeft, IconDeviceFloppy } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSkillsStore } from '@renderer/store/useSkillsStore';
import { MarkdownEditor } from './MarkdownEditor';

// Страница создания (/skills/new) и редактирования (/skills/:skillId/edit)
// скилла: Название + Описание + markdown-тело SKILL.md. Save зовёт
// create/update стора (тот кладёт свежий список и пересобирает промпт агента)
// и возвращает на список. При создании из Названия генерится слаг-папка
// (main, any-ascii); при редактировании папка/slug стабильны — меняется только
// displayName/description/тело.

function SkillEditorPage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `skills` (editor.*); ошибки create/update —
  // динамика из main, показываются как есть.
  const { t } = useTranslation('skills');
  const { t: tCommon } = useTranslation('common');
  const { skillId } = useParams<{ skillId: string }>();
  const isEdit = skillId !== undefined;
  const navigate = useNavigate();

  const createSkill = useSkillsStore((s) => s.createSkill);
  const updateSkill = useSkillsStore((s) => s.updateSkill);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [loaded, setLoaded] = useState(!isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!skillId) return;
    let alive = true;
    window.electronSkills
      .get(skillId)
      .then((details) => {
        if (!alive) return;
        setName(details.summary.displayName ?? details.summary.name);
        setDescription(details.summary.description);
        setBody(details.body);
        setLoaded(true);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [skillId]);

  const canSave = name.trim().length > 0 && description.trim().length > 0;

  const handleSave = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const fields = { name: name.trim(), description: description.trim(), body };
      if (isEdit) {
        await updateSkill(skillId, fields);
      } else {
        await createSkill(fields);
      }
      navigate('/skills');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Group justify="space-between">
        <Group gap="sm">
          <ActionIcon
            variant="default"
            color="gray"
            onClick={() => navigate(-1)}
            aria-label={t('editor.back')}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Title order={2}>{isEdit ? t('editor.editTitle') : t('editor.createTitle')}</Title>
        </Group>
        <Button
          leftSection={<IconDeviceFloppy size={18} />}
          onClick={() => void handleSave()}
          loading={saving}
          disabled={!canSave || !loaded}
        >
          {tCommon('save')}
        </Button>
      </Group>

      {error && (
        <Alert color="red" icon={<IconAlertCircle size={18} />}>
          {error}
        </Alert>
      )}

      {!loaded && !error ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : (
        <ScrollArea.Autosize mah="calc(100vh - 134px)" miw="100%">
          <Stack gap="md" pr="xs">
            <TextInput
              label={t('editor.nameLabel')}
              required
              placeholder={t('editor.namePlaceholder')}
              description={
                isEdit ? t('editor.nameHintEdit', { id: skillId }) : t('editor.nameHintCreate')
              }
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Textarea
              label={t('editor.descriptionLabel')}
              required
              placeholder={t('editor.descriptionPlaceholder')}
              autosize
              minRows={2}
              maxLength={1024}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
            />
            <MarkdownEditor label={t('editor.bodyLabel')} value={body} onChange={setBody} />
          </Stack>
        </ScrollArea.Autosize>
      )}
    </>
  );
}

export { SkillEditorPage };
