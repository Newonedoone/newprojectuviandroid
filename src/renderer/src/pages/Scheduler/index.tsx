import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { DateTimePicker, TimeInput } from '@mantine/dates';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { Trans, useTranslation } from 'react-i18next';
import {
  useSchedulerStore,
  type NewTaskSchedule,
  type Task,
} from '@renderer/store/useSchedulerStore';
import { TaskCard } from './TaskCard';

// Раздел Scheduler — список отложенных задач агента + создание/
// редактирование/запуск/удаление. Задача = title (ярлык) + опц. instructions (что
// выполнить) + расписание (одиночное once или регулярное recurring: minutely…monthly +
// якорь). Когда время приходит, агент сам выполняет/проговаривает задачу (LLM → TTS).
// Задачи ставит и пользователь (модалка Add/Edit task), и агент (инструмент
// schedule_task). main владеет хранилищем (workspace/scheduler.json) и таймерами; данные
// живут в useSchedulerStore (тонкая обёртка над IPC) — страница только
// оркеструет (модалки/форма/ошибки), карточка задачи — презентационный TaskCard. Список
// читается на mount (живой подписки нет — упрощение v1, как у Memory).

type Mode = 'once' | 'recurring';
type Unit = 'minute' | 'hour' | 'day' | 'week' | 'month';

const UNITS: Unit[] = ['minute', 'hour', 'day', 'week', 'month'];

function SchedulerPage(): React.JSX.Element {
  // Тексты — i18n-неймспейс `scheduler`; названия дней недели селекта —
  // Intl под текущую локаль UI, единицы периодичности — плюрализуемые ключи units.*.
  const { t, i18n } = useTranslation('scheduler');
  const { t: tCommon } = useTranslation('common');

  // 2021-08-01 — воскресенье: индекс i = день недели i (0=Sunday, как в anchor).
  const weekdayNames = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2021, 7, i + 1)).toLocaleDateString(i18n.language, {
      weekday: 'long',
      timeZone: 'UTC',
    }),
  );

  // Опции единицы периодичности с учётом числа (interval): «day» / «days».
  const unitOptions = (interval: number): { value: Unit; label: string }[] =>
    UNITS.map((u) => ({ value: u, label: t(`units.${u}`, { count: interval }) }));

  const tasks = useSchedulerStore((s) => s.tasks);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  // Модалка Add/Edit task + состояние формы. `editing` = null → создание, иначе —
  // редактирование этой задачи (клик по карточке).
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [mode, setMode] = useState<Mode>('once');
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [unit, setUnit] = useState<Unit>('day');
  const [interval, setIntervalN] = useState<number | string>(1);
  // Время суток (HH:mm) — у minute/hour это «время старта» (фаза цикла), у остальных —
  // время запуска.
  const [timeOfDay, setTimeOfDay] = useState('09:00');
  const [weekday, setWeekday] = useState('1'); // Monday
  const [dayOfMonth, setDayOfMonth] = useState<number | string>(1);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    useSchedulerStore
      .getState()
      .refreshList()
      .catch((e) => setError(t('errors.load', { error: String(e) })));
    // t намеренно вне deps: смена языка не должна перезапускать загрузку списка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetForm(): void {
    setTitle('');
    setInstructions('');
    setMode('once');
    setDueAt(null);
    setUnit('day');
    setIntervalN(1);
    setTimeOfDay('09:00');
    setWeekday('1');
    setDayOfMonth(1);
    setFormError(null);
  }

  function openAdd(): void {
    resetForm();
    setEditing(null);
    setEditorOpen(true);
  }

  // Для повторяющейся задачи восстанавливаем из anchor время, день недели
  // или число месяца. При сохранении main вычисляет новый anchor от текущего
  // момента, в том числе при повторном планировании завершённой задачи.
  function openEdit(task: Task): void {
    resetForm();
    setTitle(task.title);
    setInstructions(task.instructions ?? '');
    if (task.schedule.type === 'once') {
      setMode('once');
      setDueAt(dayjs(task.schedule.dueAt).format('YYYY-MM-DD HH:mm:ss'));
    } else {
      const a = dayjs(task.schedule.anchor);
      setMode('recurring');
      setUnit(task.schedule.unit);
      setIntervalN(task.schedule.interval);
      setTimeOfDay(a.format('HH:mm'));
      setWeekday(String(a.day()));
      setDayOfMonth(a.date());
    }
    setEditing(task);
    setEditorOpen(true);
  }

  // Собрать и провалидировать ВХОДНОЕ расписание из формы (anchor посчитает main).
  // Возвращает schedule или текст ошибки.
  function buildSchedule(): NewTaskSchedule | { error: string } {
    if (mode === 'once') {
      if (!dueAt) return { error: t('errors.pickDateTime') };
      const ms = dayjs(dueAt).valueOf();
      if (!Number.isFinite(ms)) return { error: t('errors.invalidDateTime') };
      if (ms <= Date.now()) return { error: t('errors.futureTime') };
      return { type: 'once', dueAt: ms };
    }

    const every = Math.floor(Number(interval));
    if (!Number.isFinite(every) || every < 1) {
      return { error: t('errors.intervalMin') };
    }

    const [hh, mm] = timeOfDay.split(':').map((p) => Number(p));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
      return { error: t('errors.pickTime') };
    }
    if (unit === 'minute' || unit === 'hour') {
      // minute/hour: время = «старт» (фаза). Шлём и hour, и minute — main выровняет
      // сетку по нему.
      return { type: 'recurring', unit, interval: every, hour: hh, minute: mm };
    }
    if (unit === 'day') {
      return { type: 'recurring', unit: 'day', interval: every, hour: hh, minute: mm };
    }
    if (unit === 'week') {
      return {
        type: 'recurring',
        unit: 'week',
        interval: every,
        hour: hh,
        minute: mm,
        weekday: Number(weekday),
      };
    }
    const day = Math.floor(Number(dayOfMonth));
    if (!Number.isFinite(day) || day < 1 || day > 31) {
      return { error: t('errors.dayOfMonthRange') };
    }
    return { type: 'recurring', unit: 'month', interval: every, hour: hh, minute: mm, day };
  }

  async function submitEditor(): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) {
      setFormError(t('errors.titleRequired'));
      return;
    }
    const schedule = buildSchedule();
    if ('error' in schedule) {
      setFormError(schedule.error);
      return;
    }
    setSubmitting(true);
    setFormError(null);
    const { add, update } = useSchedulerStore.getState();
    const input = {
      title: trimmed,
      instructions: instructions.trim() || undefined,
      schedule,
    };
    try {
      if (editing) {
        await update(editing.id, input);
      } else {
        await add(input);
      }
      setEditorOpen(false);
    } catch (e) {
      setFormError(t(editing ? 'errors.save' : 'errors.create', { error: String(e) }));
    } finally {
      setSubmitting(false);
    }
  }

  async function runNow(task: Task): Promise<void> {
    setRunningId(task.id);
    setNotice(null);
    try {
      const started = await useSchedulerStore.getState().runNow(task.id);
      if (started) {
        setNotice({ kind: 'info', text: t('notice.running', { title: task.title }) });
      } else {
        setNotice({ kind: 'error', text: t('notice.busy') });
      }
    } catch (e) {
      setNotice({ kind: 'error', text: t('errors.run', { error: String(e) }) });
    } finally {
      setRunningId(null);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await useSchedulerStore.getState().remove(deleteTarget.id);
      setDeleteTarget(null);
    } catch (e) {
      setError(t('errors.delete', { error: String(e) }));
    } finally {
      setDeleting(false);
    }
  }

  const recurring = mode === 'recurring';

  return (
    <Stack p="md">
      <Group justify="space-between" align="center">
        <Title order={2}>{t('title')}</Title>
        <Button leftSection={<IconPlus size={16} />} onClick={openAdd}>
          {t('addTask')}
        </Button>
      </Group>

      {error && (
        <Alert color="red" variant="light">
          {error}
        </Alert>
      )}
      {notice && (
        <Alert
          color={notice.kind === 'error' ? 'red' : 'violet'}
          variant="light"
          withCloseButton
          onClose={() => setNotice(null)}
        >
          {notice.text}
        </Alert>
      )}

      {tasks === null && !error ? (
        <Group justify="center" py="xl">
          <Loader size="sm" />
        </Group>
      ) : tasks && tasks.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">
          {t('empty')}
        </Text>
      ) : (
        // Высота списка подстраивается под notice-алерт (он добавляет ~66px сверху).
        <ScrollArea.Autosize
          mah={notice ? 'calc(100vh - 198px)' : 'calc(100vh - 134px)'}
          miw="100%"
        >
          <Stack gap="xs">
            {tasks?.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                running={runningId === task.id}
                onEdit={openEdit}
                onRun={(t) => void runNow(t)}
                onDelete={setDeleteTarget}
              />
            ))}
          </Stack>
        </ScrollArea.Autosize>
      )}

      <Modal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? t('editor.editTitle') : t('editor.addTitle')}
        centered
        size="lg"
      >
        <Stack gap="sm">
          {/* Подсказка новичку (только при добавлении): планировщиком пользуется и сам агент —
              задачу можно не заполнять руками, а попросить в чате. UI «Add a task here — or just
              ask your agent to schedule one for you.» */}
          {!editing && (
            <Text size="sm" c="dimmed">
              {t('editor.addHint')}
            </Text>
          )}
          <TextInput
            label={t('editor.titleLabel')}
            placeholder={t('editor.titlePlaceholder')}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            required
            data-autofocus
          />
          <Textarea
            label={t('editor.instructionsLabel')}
            description={t('editor.instructionsHint')}
            placeholder={t('editor.instructionsPlaceholder')}
            value={instructions}
            onChange={(e) => setInstructions(e.currentTarget.value)}
            autosize
            minRows={3}
            maxRows={5}
          />

          <SegmentedControl
            fullWidth
            value={mode}
            onChange={(v) => setMode(v as Mode)}
            data={[
              { value: 'once', label: t('editor.oneTime') },
              { value: 'recurring', label: t('editor.recurring') },
            ]}
          />

          {!recurring && (
            <DateTimePicker
              label={t('editor.when')}
              placeholder={t('editor.whenPlaceholder')}
              value={dueAt}
              onChange={setDueAt}
              minDate={new Date()}
              valueFormat="ddd, MMM D YYYY HH:mm"
              required
            />
          )}

          {recurring && (
            <>
              <Group grow align="flex-end" gap="sm">
                <NumberInput
                  label={t('editor.repeatEvery')}
                  value={interval}
                  onChange={setIntervalN}
                  min={1}
                  max={999}
                  clampBehavior="strict"
                />
                <Select
                  label={t('editor.unit')}
                  data={unitOptions(Math.max(1, Math.floor(Number(interval) || 1)))}
                  value={unit}
                  onChange={(v) => v && setUnit(v as Unit)}
                  allowDeselect={false}
                />
              </Group>
              {unit === 'week' && (
                <Select
                  label={t('editor.onWeekday')}
                  data={weekdayNames.map((name, i) => ({ value: String(i), label: name }))}
                  value={weekday}
                  onChange={(v) => v && setWeekday(v)}
                  allowDeselect={false}
                />
              )}
              {unit === 'month' && (
                <NumberInput
                  label={t('editor.onDayOfMonth')}
                  value={dayOfMonth}
                  onChange={setDayOfMonth}
                  min={1}
                  max={31}
                  clampBehavior="strict"
                />
              )}
              <TimeInput
                label={
                  unit === 'minute' || unit === 'hour' ? t('editor.startingAt') : t('editor.atTime')
                }
                description={
                  unit === 'minute' || unit === 'hour' ? t('editor.startingAtHint') : undefined
                }
                value={timeOfDay}
                onChange={(e) => setTimeOfDay(e.currentTarget.value)}
              />
            </>
          )}

          {formError && (
            <Alert color="red" variant="light" py="xs">
              {formError}
            </Alert>
          )}

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setEditorOpen(false)} disabled={submitting}>
              {tCommon('cancel')}
            </Button>
            <Button onClick={() => void submitEditor()} loading={submitting}>
              {editing ? tCommon('save') : t('editor.create')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={t('deleteModal.title')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            <Trans
              i18nKey="deleteModal.body"
              ns="scheduler"
              values={{ title: deleteTarget?.title ?? '' }}
              components={{ b: <b /> }}
            />
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              {tCommon('cancel')}
            </Button>
            <Button
              color="red"
              leftSection={<IconTrash size={16} />}
              onClick={() => void confirmDelete()}
              loading={deleting}
            >
              {tCommon('delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export { SchedulerPage };
