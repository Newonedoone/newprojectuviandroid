import { Divider, Stack, Switch, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

// Таб Privacy раздела Settings: тумблер отправки
// анонимной статистики использования. Паттерн — страничное состояние (как ApiPage):
// рантайму renderer значение не нужно, вся логика в main, мутатор возвращает
// актуальное значение. Тексты — i18n-неймспейс `settings` (ветка privacy.*).

function SettingsPrivacyPage(): React.JSX.Element {
  const { t } = useTranslation('settings');

  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    void window.electronSettings.getAnalyticsEnabled().then(setEnabled);
  }, []);

  return (
    <Stack gap="md">
      <Title order={4}>{t('privacy.title')}</Title>
      <Divider my="0" />

      <Switch
        checked={enabled ?? false}
        disabled={enabled === null}
        onChange={(e) =>
          void window.electronSettings.setAnalyticsEnabled(e.currentTarget.checked).then(setEnabled)
        }
        label={t('privacy.analytics.label')}
        description={t('privacy.analytics.description')}
      />
    </Stack>
  );
}

export { SettingsPrivacyPage };
