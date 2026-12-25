import { Select } from '@mantine/core';
import { IconLanguage } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { AVAILABLE_LOCALES, LOCALE_NAMES } from '@renderer/i18n';

// Селект языка интерфейса в шапке раздела Settings. Показывает только
// реально доступные локали (есть файлы переводов); названия — нативные автонимы и
// потому НЕ переводятся. Смена применяется живьём (changeLanguage перерендерит
// подписчиков useTranslation) и персистится в electron-store (`uiLanguage`) через
// домен `settings:`; setUiLanguage в main рассылает смену ВСЕМ открытым окнам
// (settings:uiLanguageChanged — подписка в i18n-бутстрапе каждого окна), так что
// уже открытые вторичные окна (окно чата) переключаются живьём.

function LanguageSelect(): React.JSX.Element {
  const { t, i18n } = useTranslation('settings');

  const handleChange = (value: string | null): void => {
    if (!value || value === i18n.language) return;
    void i18n.changeLanguage(value);
    void window.electronSettings.setUiLanguage(value);
  };

  return (
    <Select
      data={AVAILABLE_LOCALES.map((code) => ({ value: code, label: LOCALE_NAMES[code] }))}
      value={i18n.language}
      onChange={handleChange}
      allowDeselect={false}
      // Все 9 локалей видны без прокрутки: дропдаун растёт по контенту (дефолтный
      // ScrollArea режет список на ~250px). Локалей конечное число — рост ограничен.
      withScrollArea={false}
      leftSection={<IconLanguage size={16} />}
      aria-label={t('language.ariaLabel')}
      w={180}
    />
  );
}

export { LanguageSelect };
