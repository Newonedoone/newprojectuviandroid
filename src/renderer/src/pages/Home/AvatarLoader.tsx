import { useTranslation } from 'react-i18next';
import classes from './AvatarLoader.module.scss';

// Лоадер первого экрана (Home): расходящаяся «волна» акцентного цвета вместо
// дефолтного спиннера. Нарочно только для Home — остальные лоадеры приложения
// остаются штатными Mantine.
function AvatarLoader(): React.JSX.Element {
  const { t } = useTranslation('home');
  return <div className={classes.root} role="status" aria-label={t('loadingAvatarAria')} />;
}

export { AvatarLoader };
