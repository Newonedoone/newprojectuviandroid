import { ActionIcon, Badge, Card, Group, Text, ThemeIcon, Tooltip } from '@mantine/core';
import {
  IconCalendarClock,
  IconCircleCheck,
  IconPlayerPlay,
  IconRepeat,
  IconTrash,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Task } from '@renderer/store/useSchedulerStore';

// Презентационная карточка одной задачи планировщика (для страницы Scheduler). Без
// доступа к стору/IPC — только пропсы и колбэки; вся оркестрация (модалка Edit, запуск,
// удаление) в родителе. Клик по карточке открывает редактирование;
// Run/Delete останавливают всплытие, чтобы не открывать модалку заодно. Образец —
// ConnectorCard. Тексты — i18n-неймспейс `scheduler` (card.*); описание
// расписания собирается из плюрализуемых ключей, даты/дни недели форматируются
// Intl-форматтерами под текущую локаль UI (dayjs остаётся только для чисел HH:mm).

type RecurringUnit = Extract<Task['schedule'], { type: 'recurring' }>['unit'];

// Относительная подсказка до следующего срабатывания. На уровне модуля (не в теле
// компонента) из-за Date.now() — react-hooks/purity запрещает его в рендере;
// t приходит параметром.
function relativeNext(nextRunAt: number, t: TFunction<'scheduler'>): string {
  const ms = nextRunAt - Date.now();
  if (ms <= 0) return t('card.relative.dueNow');
  if (ms < 60_000) return t('card.relative.lessMin');
  const min = Math.round(ms / 60_000);
  if (min < 60) return t('card.relative.min', { count: min });
  const hours = Math.round(min / 60);
  if (hours < 48) return t('card.relative.hours', { count: hours });
  return t('card.relative.days', { count: Math.round(hours / 24) });
}

interface TaskCardProps {
  task: Task;
  /** Идёт ручной запуск этой задачи (кнопка Run now показывает лоадер). */
  running: boolean;
  onEdit: (task: Task) => void;
  onRun: (task: Task) => void;
  onDelete: (task: Task) => void;
}

function TaskCard({ task, running, onEdit, onRun, onDelete }: TaskCardProps): React.JSX.Element {
  const { t, i18n } = useTranslation('scheduler');

  // «Every hour» / «Every 3 hours» — плюрализуемые ключи card.every.<unit>.
  const everyLabel = (interval: number, unit: RecurringUnit): string =>
    t(`card.every.${unit}`, { count: interval });

  // Человеко-читаемое описание ХРАНИМОГО расписания для карточки (фазу читаем из anchor).
  const describeSchedule = (): string => {
    const s = task.schedule;
    if (s.type === 'once') {
      return new Date(task.nextRunAt).toLocaleString(i18n.language, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    const a = dayjs(s.anchor);
    const time = a.format('HH:mm');
    switch (s.unit) {
      case 'minute':
        // interval=1 → каждую минуту (время старта несущественно). interval>1 → сетка
        // выровнена по времени старта, показываем его.
        return s.interval > 1
          ? t('card.fromTime', { every: everyLabel(s.interval, 'minute'), time })
          : everyLabel(1, 'minute');
      case 'hour':
        // interval=1 → каждый час на :MM (час старта несущественен). interval>1 → сетка
        // выровнена по времени старта, показываем его.
        return s.interval > 1
          ? t('card.fromTime', { every: everyLabel(s.interval, 'hour'), time })
          : t('card.everyHourAt', { minutes: a.format('mm') });
      case 'day':
        return t('card.atTime', { every: everyLabel(s.interval, 'day'), time });
      case 'week':
        return t('card.onWeekdayAt', {
          every: everyLabel(s.interval, 'week'),
          weekday: new Date(s.anchor).toLocaleDateString(i18n.language, { weekday: 'long' }),
          time,
        });
      case 'month':
        return t('card.onDayAt', { every: everyLabel(s.interval, 'month'), day: a.date(), time });
    }
  };

  const isRecurring = task.schedule.type === 'recurring';
  const done = task.schedule.type === 'once' && task.delivered;
  return (
    <Card withBorder radius="md" style={{ cursor: 'pointer' }} onClick={() => onEdit(task)}>
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
          <ThemeIcon
            variant="light"
            color={done ? 'gray' : isRecurring ? 'teal' : 'violet'}
            radius="md"
          >
            {done ? (
              <IconCircleCheck size={18} />
            ) : isRecurring ? (
              <IconRepeat size={18} />
            ) : (
              <IconCalendarClock size={18} />
            )}
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap">
              <Text fw={500} truncate>
                {task.title}
              </Text>
              {isRecurring ? (
                <Badge size="xs" color="teal" variant="light">
                  {t('card.recurring')}
                </Badge>
              ) : done ? (
                <Badge size="xs" color="gray" variant="light">
                  {t('card.done')}
                </Badge>
              ) : (
                <Badge size="xs" color="violet" variant="light">
                  {t('card.scheduled')}
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {describeSchedule()}
              {isRecurring
                ? ` · ${t('card.next', { rel: relativeNext(task.nextRunAt, t) })}`
                : done
                  ? ''
                  : ` · ${relativeNext(task.nextRunAt, t)}`}
            </Text>
            {task.instructions && (
              <Text size="xs" c="dimmed" mt={2} lineClamp={2}>
                {task.instructions}
              </Text>
            )}
          </div>
        </Group>
        <Group gap={4} wrap="nowrap">
          <Tooltip label={t('card.runNow')}>
            <ActionIcon
              color="teal"
              variant="subtle"
              aria-label={t('card.runAria')}
              loading={running}
              onClick={(e) => {
                e.stopPropagation();
                onRun(task);
              }}
            >
              <IconPlayerPlay size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('card.deleteTask')}>
            <ActionIcon
              color="red"
              variant="subtle"
              aria-label={t('card.deleteTask')}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(task);
              }}
            >
              <IconTrash size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>
    </Card>
  );
}

export { TaskCard };
