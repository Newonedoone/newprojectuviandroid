import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ActionIcon,
  Button,
  Card,
  Group,
  Menu,
  Modal,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  IconDeviceDesktopCode,
  IconDots,
  IconMessagePlus,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useSessionStore } from '@renderer/store/useSessionStore';
import { useCompanionStore } from '@renderer/store/useCompanionStore';
import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { sessionPreview, sessionTitle } from '@renderer/lib/session-labels';

// Создание сотен карточек с меню задерживает открытие истории.
// Показываем сессии порциями по мере прокрутки.
const PAGE_SIZE = 40;

// Цвет задаём только тексту и иконке, чтобы сохранить нейтральный фон при наведении.
// Свойство color меняет и фон, а --menu-item-color на корневом элементе
// перезаписывает сам Menu.Item.
const menuAccentStyles = (
  color: string,
): { itemLabel: { color: string }; itemSection: { color: string } } => ({
  itemLabel: { color },
  itemSection: { color },
});
// Цвет совпадает с кнопкой запуска компаньона в шапке.
const RUN_COMPANION_ACCENT =
  'light-dark(var(--mantine-color-violet-6), var(--mantine-color-violet-4))';
const DELETE_ACCENT = 'light-dark(var(--mantine-color-red-7), var(--mantine-color-red-6))';

function HistoryListPage(): React.JSX.Element {
  const { t, i18n } = useTranslation('history');
  const { t: tCommon } = useTranslation('common');
  const navigate = useNavigate();
  const sessions = useSessionStore((s) => s.sessions);
  const refreshList = useSessionStore((s) => s.refreshList);
  const newSession = useSessionStore((s) => s.newSession);
  const openSession = useSessionStore((s) => s.openSession);
  const renameSession = useSessionStore((s) => s.renameSession);
  const deleteSession = useSessionStore((s) => s.deleteSession);
  const startCompanion = useCompanionStore((s) => s.start);
  // До окончания ответа текущая сессия должна оставаться активной.
  const busy = useAssistantStore((s) => s.busy);

  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const visibleSessions = sessions.slice(0, visibleCount);
  const hasMore = visibleCount < sessions.length;

  // Пока страница была закрыта, в истории могли появиться новые сессии.
  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  // После добавления карточек маркер может остаться в видимой области.
  // Тогда IntersectionObserver не получит нового события пересечения.
  // Повторный observe() при изменении visibleCount заново проверяет маркер.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((count) => count + PAGE_SIZE);
        }
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleCount, hasMore]);

  const startNewChat = (): void => {
    const id = newSession();
    if (id) navigate(`/history/${id}`); // null — ход агента ещё идёт, не стартуем
  };

  const submitRename = (): void => {
    if (!renameTarget) return;
    void renameSession(renameTarget.id, renameTarget.title);
    setRenameTarget(null);
  };

  // Компаньон использует текущую сессию, поэтому сначала дожидаемся её загрузки.
  const runCompanionFor = async (id: string): Promise<void> => {
    await openSession(id);
    await startCompanion();
  };

  return (
    <>
      <Group justify="space-between">
        <Title order={2}>{t('title')}</Title>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconMessagePlus size={18} />}
          onClick={startNewChat}
          disabled={busy}
        >
          {t('newChat')}
        </Button>
      </Group>

      <ScrollArea.Autosize mah="calc(100vh - 134px)" miw="100%" mx="auto">
        {sessions.length === 0 ? (
          <Text c="dimmed" size="sm" py="md">
            {t('empty')}
          </Text>
        ) : (
          <Stack gap="sm">
            {visibleSessions.map((chat) => (
              <Card
                key={chat.id}
                withBorder
                radius="md"
                onClick={() => {
                  if (!busy) navigate(`/history/${chat.id}`);
                }}
                style={{ cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
              >
                {/* При w={0} длинный заголовок не увеличивает минимальную ширину
                    таблицы внутри ScrollArea. Дата и меню остаются видны. */}
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={500} truncate flex={1} w={0}>
                    {sessionTitle(chat)}
                  </Text>
                  <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }}>
                    <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                      {new Date(chat.updatedAt).toLocaleString(i18n.language)}
                    </Text>
                    <Menu withinPortal position="bottom-end" shadow="md">
                      <Menu.Target>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          onClick={(e) => e.stopPropagation()} // не даём Card отреагировать
                        >
                          <IconDots size={16} />
                        </ActionIcon>
                      </Menu.Target>

                      <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
                        <Menu.Item
                          leftSection={<IconPencil size={14} />}
                          onClick={() =>
                            setRenameTarget({ id: chat.id, title: sessionTitle(chat) })
                          }
                        >
                          {t('menu.rename')}
                        </Menu.Item>
                        <Menu.Item
                          leftSection={<IconDeviceDesktopCode size={14} />}
                          styles={menuAccentStyles(RUN_COMPANION_ACCENT)}
                          disabled={busy}
                          onClick={() => void runCompanionFor(chat.id)}
                        >
                          {t('menu.runCompanion')}
                        </Menu.Item>
                        <Menu.Item
                          leftSection={<IconTrash size={14} />}
                          styles={menuAccentStyles(DELETE_ACCENT)}
                          onClick={() => void deleteSession(chat.id)}
                        >
                          {tCommon('delete')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Group>
                </Group>
                {chat.lastMessage && (
                  // Длинная ссылка не должна увеличивать минимальную ширину карточки.
                  <Text size="sm" c="dimmed" lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
                    {sessionPreview(chat)}
                  </Text>
                )}
              </Card>
            ))}
            {hasMore && <div ref={sentinelRef} style={{ height: 1 }} />}
          </Stack>
        )}
      </ScrollArea.Autosize>

      <Modal
        opened={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title={t('renameModal.title')}
        centered
      >
        <Stack gap="md">
          <TextInput
            value={renameTarget?.title ?? ''}
            onChange={(e) => {
              // К моменту вызова функции обновления состояния currentTarget уже может быть null.
              const value = e.currentTarget.value;
              setRenameTarget((target) => (target ? { ...target, title: value } : target));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitRename();
            }}
            placeholder={t('renameModal.placeholder')}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRenameTarget(null)}>
              {tCommon('cancel')}
            </Button>
            <Button onClick={submitRename}>{tCommon('save')}</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

export { HistoryListPage };
