import { Code, Divider, ScrollArea, Stack, Switch, Table, Text, Title } from '@mantine/core';
import { Fragment, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useBuiltinToolsStore } from '@renderer/store/useBuiltinToolsStore';

// UI «Settings → Tools» управляет встроенными инструментами. Список, группы
// и уровни риска приходят из main. Для описаний используем settings:tools,
// для уровней риска — те же переводы, что в окне подтверждения.
// Инструменты MCP настраиваются отдельно в UI «Connectors», распознавание
// говорящих — в UI «Settings → Voice». Доступность при вызове также зависит
// от возможностей языковой модели.

// Фон строк-заголовков групп: в тёмной схеме — тон карточек (ступень над фоном контента),
// в светлой — самый светлый серый шкалы.
const GROUP_ROW_BG = 'light-dark(var(--mantine-color-gray-0), var(--app-surface-card))';

function SettingsToolsPage(): React.JSX.Element {
  const { t } = useTranslation('settings');
  const { t: tApproval } = useTranslation('approval');

  const state = useBuiltinToolsStore((s) => s.state);
  const refresh = useBuiltinToolsStore((s) => s.refresh);
  const setAllEnabled = useBuiltinToolsStore((s) => s.setAllEnabled);
  const setToolEnabled = useBuiltinToolsStore((s) => s.setToolEnabled);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Описания — объектом по имени тула: список приходит из main, ключи динамические.
  // Нет перевода у нового тула ⇒ ячейка описания пустая, имя остаётся.
  const descriptions = t('tools.items', { returnObjects: true }) as Record<string, string>;
  const allEnabled = state?.enabled ?? false;

  return (
    // Высота и isolation — как у соседних табов (см. SecurityPage).
    <ScrollArea h="calc(100dvh - 187px)">
      <Stack gap="md" style={{ isolation: 'isolate' }}>
        <Title order={4}>{t('tools.title')}</Title>
        <Divider my="0" />
        <Text size="sm" c="dimmed">
          {t('tools.hint')}
        </Text>

        <Switch
          checked={allEnabled}
          disabled={!state}
          onChange={(e) => void setAllEnabled(e.currentTarget.checked)}
          label={t('tools.all.label')}
          description={t('tools.all.description')}
        />

        {/* Общий выключатель выключен ⇒ таблица приглушена и неактивна (inert: ни клика, ни
            фокуса с клавиатуры), но ручные состояния видны как есть — disabled у Switch
            перекрасил бы дорожку в серый в обоих положениях. */}
        {state && (
          <Table
            withTableBorder
            withColumnBorders
            verticalSpacing="xs"
            style={{ opacity: allEnabled ? 1 : 0.5 }}
            inert={!allEnabled}
          >
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('tools.columns.tool')}</Table.Th>
                <Table.Th>{t('tools.columns.risk')}</Table.Th>
                <Table.Th>{t('tools.columns.description')}</Table.Th>
                <Table.Th w={80} ta="center">
                  {t('tools.columns.enabled')}
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {state.groups.map((group) => (
                <Fragment key={group.id}>
                  <Table.Tr style={{ background: GROUP_ROW_BG }}>
                    <Table.Td colSpan={4}>
                      <Text size="sm" fw={500}>
                        {t(`tools.groups.${group.id}`)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                  {group.tools.map((tool) => (
                    <Table.Tr key={tool.name}>
                      <Table.Td>
                        <Code>{tool.name}</Code>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{tApproval(`risk.${tool.risk}`)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{descriptions[tool.name]}</Text>
                      </Table.Td>
                      <Table.Td ta="center">
                        <Switch
                          checked={tool.enabled}
                          onChange={(e) => void setToolEnabled(tool.name, e.currentTarget.checked)}
                          aria-label={tool.name}
                          style={{ display: 'inline-block' }}
                        />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Fragment>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </ScrollArea>
  );
}

export { SettingsToolsPage };
