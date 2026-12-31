import { useState } from 'react';
import { ActionIcon, Box, Burger, Flex, Button, Stack, Text, Tooltip } from '@mantine/core';
import { IS_MAC } from '@renderer/lib/platform';
import classes from './HeaderContent.module.scss';
import {
  IconDeviceDesktopCode,
  IconMessage,
  IconPlayerStopFilled,
  IconSettingsCode,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { useCompanionStore } from '@renderer/store/useCompanionStore';
import { CompanionSettingsModal } from '@renderer/components/CompanionSettingsModal';
import { openChatWindow } from '@renderer/lib/chat-window-link';
import logoUrl from '@renderer/assets/images/logo.svg';
import logoSilhouetteUrl from '@renderer/assets/images/logo-silhouette.svg';

function HeaderContent({
  navigationOpened,
  onNavigationToggle,
}: {
  navigationOpened: boolean;
  onNavigationToggle: () => void;
}): React.JSX.Element {
  const { t } = useTranslation('layout');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const companionActive = useCompanionStore((s) => s.active);
  const companionBusy = useCompanionStore((s) => s.busy);
  const startCompanion = useCompanionStore((s) => s.start);
  const stopCompanion = useCompanionStore((s) => s.stop);

  return (
    // Слева у macOS светофор, в Windows и Linux место под системные
    // кнопки задают переменные titlebar-area-* в CSS.
    <Flex
      align="center"
      justify="space-between"
      w="100%"
      h="100%"
      pl={IS_MAC ? 84 : undefined}
      pr={IS_MAC ? 'md' : undefined}
      className={IS_MAC ? classes.drag : `${classes.drag} ${classes.winControlsPad}`}
    >
      <Burger
        className={classes.noDrag}
        hiddenFrom="sm"
        size="sm"
        opened={navigationOpened}
        onClick={onNavigationToggle}
        aria-label={t('nav.toggle')}
      />
      <Flex align="center" gap="sm" mb={-3}>
        {/* В светлой теме используем значок приложения, в тёмной — силуэт без подложки.
            Переключение CSS-ом по атрибуту схемы (lightHidden/darkHidden) — без мигания
            на старте. Декоративный: рядом имя
            приложения, поэтому alt пустой; draggable=false исключает перетаскивание картинки. */}
        <Box
          component="img"
          src={logoUrl}
          className={classes.logo}
          alt=""
          draggable={false}
          darkHidden
        />
        <Box
          component="img"
          src={logoSilhouetteUrl}
          className={classes.logo}
          alt=""
          draggable={false}
          lightHidden
        />
        <Stack gap={0}>
          <Text fw={700} size="sm" lh={1.15}>
            {t('appName')}
          </Text>
          {/* 12px (меньше xs): подзаголовок компактнее — системные кнопки теперь
              делят ширину хэдера, на узком окне всё должно вмещаться. */}
          <Text fz={12} c="dimmed" lh={1.15}>
            {t('appTagline')}
          </Text>
        </Stack>
      </Flex>
      <Flex gap="sm" align="center" className={classes.noDrag}>
        {/* Отдельное окно текстового чата — зеркало ChatPage. */}
        <Box visibleFrom="sm">
          <Tooltip label={t('chatWindow.open')}>
            <ActionIcon
              size={30}
              variant="default"
              color="gray"
              onClick={openChatWindow}
              aria-label={t('chatWindow.open')}
            >
              <IconMessage size={18} />
            </ActionIcon>
          </Tooltip>
        </Box>
        <Button
          size="xs"
          variant="default"
          color="gray"
          leftSection={<IconSettingsCode size={18} />}
          onClick={() => setSettingsOpen(true)}
          className={classes.settingsButton}
          aria-label={t('companion.settingsButton')}
        >
          <span className={classes.settingsLabel}>{t('companion.settingsButton')}</span>
        </Button>
        <CompanionSettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />

        {companionActive ? (
          <Button
            size="xs"
            variant="outline"
            color="red"
            loading={companionBusy}
            leftSection={<IconPlayerStopFilled size={18} />}
            onClick={() => void stopCompanion()}
            className={classes.companionButton}
          >
            <span className={classes.companionLabel}>{t('companion.stop')}</span>
          </Button>
        ) : (
          <Button
            size="xs"
            variant="outline"
            loading={companionBusy}
            leftSection={<IconDeviceDesktopCode size={18} />}
            onClick={() => void startCompanion()}
            className={classes.companionButton}
          >
            <span className={classes.companionLabel}>{t('companion.run')}</span>
          </Button>
        )}
      </Flex>
    </Flex>
  );
}

export default HeaderContent;
