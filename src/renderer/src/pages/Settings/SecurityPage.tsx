import {
  Stack,
  Title,
  Divider,
  Group,
  Button,
  SegmentedControl,
  Text,
  Table,
  ActionIcon,
  Tooltip,
  Code,
  ScrollArea,
  TextInput,
} from '@mantine/core';
import { IconX, IconDots } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useAssistantStore } from '@renderer/store/useAssistantStore';

// Настройки подтверждения инструментов и разрешённых папок.
// Тексты находятся в пространстве имён settings
// (ветки security.*), общие — `common`. IPC-каналы и методы стора
// (settings:getAgentApproval / getAgentFsRoots / addAgentFsRoot …) намеренно
// остались «agent» — это имена механизма, не UI.

function SettingsSecurityPage(): React.JSX.Element {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');

  const approvalPolicy = useAssistantStore((s) => s.approvalPolicy);
  const approvalAllowlist = useAssistantStore((s) => s.approvalAllowlist);
  const setApprovalPolicy = useAssistantStore((s) => s.setApprovalPolicy);
  const removeApprovalTool = useAssistantStore((s) => s.removeApprovalTool);
  const clearApprovalAllowlist = useAssistantStore((s) => s.clearApprovalAllowlist);
  const refreshApprovalSettings = useAssistantStore((s) => s.refreshApprovalSettings);

  const fsRoots = useAssistantStore((s) => s.fsRoots);
  const refreshFsRoots = useAssistantStore((s) => s.refreshFsRoots);
  const addFsRoot = useAssistantStore((s) => s.addFsRoot);
  const removeFsRoot = useAssistantStore((s) => s.removeFsRoot);
  const pickFsDirectory = useAssistantStore((s) => s.pickFsDirectory);

  // Локальное состояние формы добавления папки (инпут + ошибка валидации из main).
  const [folderInput, setFolderInput] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);

  // «Allow always» жмётся в отдельном окне approval, а ФС-корни могут править и из
  // main — синхронизируем обе таблицы при заходе на страницу.
  useEffect(() => {
    refreshApprovalSettings();
    refreshFsRoots();
  }, [refreshApprovalSettings, refreshFsRoots]);

  const handlePickFolder = async (): Promise<void> => {
    const picked = await pickFsDirectory();
    if (picked) {
      setFolderInput(picked);
      setFolderError(null);
    }
  };

  const handleAddFolder = async (): Promise<void> => {
    const path = folderInput.trim();
    if (!path) return;
    const res = await addFsRoot(path);
    if (res.ok) {
      setFolderInput('');
      setFolderError(null);
    } else {
      setFolderError(res.error ?? t('security.addFolderError'));
    }
  };

  return (
    // Высота = вьюпорт минус хедер (50px) и шапка раздела (заголовок + табы шелла).
    // isolation:isolate — замкнуть стэкинг-контекст контента, чтобы z-index детей
    // (индикатор SegmentedControl) не перекрывал плавающую полосу прокрутки
    // ScrollArea (прецедент — ConnectorCard/SkillCard).
    <ScrollArea h="calc(100dvh - 187px)">
      <Stack gap="md" style={{ isolation: 'isolate' }}>
        <Title order={4}>{t('security.permissionsTitle')}</Title>
        <Divider my="0" />
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t('security.approvalPolicyLabel')}
          </Text>
          <SegmentedControl
            value={approvalPolicy}
            onChange={(v) => setApprovalPolicy(v as typeof approvalPolicy)}
            data={[
              { label: t('security.policy.ask'), value: 'ask' },
              { label: t('security.policy.balanced'), value: 'balanced' },
              { label: t('security.policy.autonomous'), value: 'autonomous' },
            ]}
          />
          <Text size="xs" c="dimmed">
            <Trans i18nKey="security.policyHint" ns="settings" components={{ b: <b /> }} />
          </Text>
        </Stack>

        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t('security.allowlistTitle')}
          </Text>
          {approvalAllowlist.length === 0 ? (
            <Text size="xs" c="dimmed">
              <Trans i18nKey="security.allowlistEmpty" ns="settings" components={{ b: <b /> }} />
            </Text>
          ) : (
            <>
              <Table withTableBorder withColumnBorders verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('security.toolColumn')}</Table.Th>
                    <Table.Th w={80} ta="center">
                      {tCommon('actions')}
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {approvalAllowlist.map((name) => (
                    <Table.Tr key={name}>
                      <Table.Td>
                        <Code>{name}</Code>
                      </Table.Td>
                      <Table.Td ta="center">
                        <Tooltip label={t('security.removeToolTooltip')} withArrow>
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label={t('security.removeToolAria', { name })}
                            onClick={() => removeApprovalTool(name)}
                          >
                            <IconX size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              <Group>
                <Button variant="default" size="xs" onClick={clearApprovalAllowlist}>
                  {tCommon('clearAll')}
                </Button>
              </Group>
            </>
          )}
        </Stack>

        <Title order={4} mt="md">
          {t('security.fileAccessTitle')}
        </Title>
        <Divider my="0" />
        <Stack gap="xs">
          <Text size="xs" c="dimmed">
            {t('security.fileAccessHint')}
          </Text>
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <TextInput
              style={{ flex: 1 }}
              placeholder={t('security.folderPlaceholder')}
              value={folderInput}
              onChange={(e) => {
                setFolderInput(e.currentTarget.value);
                if (folderError) setFolderError(null);
              }}
              error={folderError ?? undefined}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddFolder();
              }}
            />
            <Tooltip label={t('security.chooseFolder')} withArrow>
              <ActionIcon
                variant="default"
                size="lg"
                aria-label={t('security.chooseFolder')}
                onClick={() => void handlePickFolder()}
              >
                <IconDots size={16} />
              </ActionIcon>
            </Tooltip>
            <Button onClick={() => void handleAddFolder()} disabled={!folderInput.trim()}>
              {tCommon('add')}
            </Button>
          </Group>

          {fsRoots.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('security.rootsEmpty')}
            </Text>
          ) : (
            <Table withTableBorder withColumnBorders verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('security.pathColumn')}</Table.Th>
                  <Table.Th w={80} ta="center">
                    {tCommon('actions')}
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {fsRoots.map((root) => (
                  <Table.Tr key={root}>
                    <Table.Td>
                      <Text size="sm" style={{ wordBreak: 'break-all' }}>
                        {root}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="center">
                      <Tooltip label={t('security.removeFolderTooltip')} withArrow>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={t('security.removeFolderAria', { path: root })}
                          onClick={() => removeFsRoot(root)}
                        >
                          <IconX size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export { SettingsSecurityPage };
