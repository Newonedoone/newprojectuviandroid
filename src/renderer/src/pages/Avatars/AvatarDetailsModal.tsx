import { Anchor, Group, Image, Modal, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { CatalogAvatar } from '@renderer/store/useAvatarCatalogStore';
import classes from './Avatars.module.scss';

// Модалка показывает сведения об аватаре из Added или Explore. Действия
// с моделью доступны на карточке после закрытия модалки.
//
// Отсутствующие поля не выводятся вовсе — никаких «нет данных» и пустых
// заголовков секций. Если ни одна ось лицензии не разобралась, модалка
// схлопывается до превью, имени и автора — это нормальное состояние (свой импорт
// с битой метой, мета до появления поля).

type AvatarLicense = NonNullable<CatalogAvatar['license']>;

/** Данные для модалки — общий структурный срез CatalogAvatar и MarketplaceItem. */
export interface AvatarDetails {
  name: string;
  thumbnail: string | null;
  /** Кураторское имя автора (манифест витрины) — приоритетнее license.author. */
  author: string | null;
  /** Кураторская ссылка на автора — приоритетнее license.contact. */
  authorUrl: string | null;
  license: AvatarLicense | null;
}

interface AvatarDetailsModalProps {
  opened: boolean;
  onClose: () => void;
  /** null — до первого открытия; при закрытии хост НЕ обнуляет, чтобы контент не мигал в exit-анимации. */
  avatar: AvatarDetails | null;
}

type AxisKey = 'redistribution' | 'modification' | 'credit' | 'commercial';
type ValueKey = 'allowed' | 'notAllowed' | 'required' | 'notRequired' | 'personalOnly';

/**
 * http(s)-адрес? `license.contact` бывает и просто текстом («Twich: 0caxapok») —
 * ссылкой становится только настоящий URL, текст без адреса ссылкой не рисуем.
 */
function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Оси лицензии → строки модалки (ключи i18n); оси со значением unknown пропускаются. */
function licenseRows(license: AvatarLicense): { axis: AxisKey; value: ValueKey }[] {
  const rows: { axis: AxisKey; value: ValueKey }[] = [];
  const permission = (v: AvatarLicense['redistribution']): ValueKey | null =>
    v === 'allow' ? 'allowed' : v === 'disallow' ? 'notAllowed' : null;

  const redistribution = permission(license.redistribution);
  if (redistribution) rows.push({ axis: 'redistribution', value: redistribution });
  const modification = permission(license.modification);
  if (modification) rows.push({ axis: 'modification', value: modification });
  if (license.credit === 'required') rows.push({ axis: 'credit', value: 'required' });
  else if (license.credit === 'unnecessary') rows.push({ axis: 'credit', value: 'notRequired' });
  const commercial: ValueKey | null =
    license.commercial === 'allow'
      ? 'allowed'
      : license.commercial === 'personalOnly'
        ? 'personalOnly'
        : license.commercial === 'disallow'
          ? 'notAllowed'
          : null;
  if (commercial) rows.push({ axis: 'commercial', value: commercial });
  return rows;
}

function AvatarDetailsModal({
  opened,
  onClose,
  avatar,
}: AvatarDetailsModalProps): React.JSX.Element {
  // Тексты — i18n-неймспейс `avatars` (details.*); имена авторов — данные, не переводятся.
  const { t } = useTranslation('avatars');
  const axisLabels: Record<AxisKey, string> = {
    redistribution: t('details.redistribution'),
    modification: t('details.modification'),
    credit: t('details.credit'),
    commercial: t('details.commercial'),
  };
  const valueLabels: Record<ValueKey, string> = {
    allowed: t('details.allowed'),
    notAllowed: t('details.notAllowed'),
    required: t('details.required'),
    notRequired: t('details.notRequired'),
    personalOnly: t('details.personalOnly'),
  };

  // Автор: кураторское имя приоритетнее имени из файла; ссылка — кураторская, иначе
  // контакт из файла, и только если это настоящий http(s)-адрес.
  const authorName = avatar?.author ?? avatar?.license?.author ?? null;
  const authorHref = avatar?.authorUrl ?? avatar?.license?.contact ?? null;
  const authorLink = isHttpUrl(authorHref) ? authorHref : null;

  const rows = avatar?.license ? licenseRows(avatar.license) : [];

  return (
    <Modal opened={opened} onClose={onClose} title={avatar?.name ?? ''} centered size="md">
      {avatar && (
        <Stack gap="md">
          {/* Превью до 400px высотой без растяжения по ширине: PNG генерится 320×400
              (640×800 на retina), так что апскейла нет даже в худшем случае. Нет превью
              (ещё генерится / витрина без картинки) — блока нет. */}
          {avatar.thumbnail && (
            <div className={classes.detailsPreview}>
              <Image
                src={avatar.thumbnail}
                alt={avatar.name}
                fit="contain"
                h={400}
                w="auto"
                mx="auto"
              />
            </div>
          )}

          {authorName && (
            <Group gap="xs" wrap="nowrap">
              <Text size="sm" c="dimmed">
                {t('details.author')}
              </Text>
              {authorLink ? (
                // Ссылка — кликабельным именем, URL в title (человеку полезно видеть
                // цель заранее); target=_blank — иначе клик уводит само окно с
                // приложения, а так он уходит в setWindowOpenHandler → системный браузер.
                <Anchor
                  size="sm"
                  href={authorLink}
                  target="_blank"
                  rel="noreferrer"
                  title={authorLink}
                >
                  {authorName}
                </Anchor>
              ) : (
                <Text size="sm">{authorName}</Text>
              )}
            </Group>
          )}

          {rows.length > 0 && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t('details.license')}
              </Text>
              {rows.map((row) => (
                <Group key={row.axis} justify="space-between" gap="md" wrap="nowrap">
                  <Text size="sm" c="dimmed">
                    {axisLabels[row.axis]}
                  </Text>
                  <Text size="sm">{valueLabels[row.value]}</Text>
                </Group>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Modal>
  );
}

export { AvatarDetailsModal };
