import type { TFunction } from 'i18next';
import type { Connector } from '@renderer/store/useConnectorsStore';

// Локализация курируемого каталога пресетов. Описания карточек и
// watchUi-подсказки модалки приходят из main (PRESET_CATALOG в mcp/config.ts и
// WatchProfile.ui) ДАННЫМИ на английском — main вне объёма i18n. Но
// каталог мы контролируем и все тексты знаем наперёд, поэтому для ИЗВЕСТНЫХ пресетов
// переводы живут в renderer (connectors.json → presets.<presetId>.*), а строка из main
// остаётся фолбэком: новый пресет без заведённого перевода показывается по-английски,
// не пустым. Имена пресетов (бренды) и данные кастомных коннекторов НЕ переводятся.
// При добавлении пресета в каталог — завести presets.<id>.* во всех локалях (en =
// дословная копия текстов каталога).

/** Ключи описаний карточек по id пресета (зеркалит PRESET_CATALOG). */
const DESCRIPTION_KEYS = {
  'uvi-motions': 'presets.uvi-motions.description',
  'uvi-dances': 'presets.uvi-dances.description',
  playwright: 'presets.playwright.description',
  'telegram-bot': 'presets.telegram-bot.description',
  'discord-bot': 'presets.discord-bot.description',
  gmail: 'presets.gmail.description',
  'google-calendar': 'presets.google-calendar.description',
  notion: 'presets.notion.description',
  todoist: 'presets.todoist.description',
  spotify: 'presets.spotify.description',
  twitch: 'presets.twitch.description',
} as const;

type WatchUiField = 'ownerHint' | 'chatPlaceholder' | 'trustedNote';

/** Ключи watchUi-подсказок по id watch-пресета (зеркалят WatchProfile.ui; trustedNote опционален —
 *  сейчас только у Twitch). */
const WATCH_UI_KEYS = {
  'telegram-bot': {
    ownerHint: 'presets.telegram-bot.watch.ownerHint',
    chatPlaceholder: 'presets.telegram-bot.watch.chatPlaceholder',
  },
  'discord-bot': {
    ownerHint: 'presets.discord-bot.watch.ownerHint',
    chatPlaceholder: 'presets.discord-bot.watch.chatPlaceholder',
  },
  twitch: {
    ownerHint: 'presets.twitch.watch.ownerHint',
    chatPlaceholder: 'presets.twitch.watch.chatPlaceholder',
    trustedNote: 'presets.twitch.watch.trustedNote',
  },
} as const;

/** Любой ключ watchUi-подсказки из WATCH_UI_KEYS (для типизированного t). */
type WatchUiKey = {
  [P in keyof typeof WATCH_UI_KEYS]: (typeof WATCH_UI_KEYS)[P][keyof (typeof WATCH_UI_KEYS)[P]];
}[keyof typeof WATCH_UI_KEYS];

/** Описание коннектора: перевод для известного пресета, иначе строка из main как есть. */
export function presetDescription(
  t: TFunction<'connectors'>,
  c: Pick<Connector, 'presetId' | 'description'>,
): string {
  const key = c.presetId && DESCRIPTION_KEYS[c.presetId as keyof typeof DESCRIPTION_KEYS];
  return key ? t(key) : c.description;
}

/** Поле watchUi: перевод для известного watch-пресета, иначе строка из main как есть. */
export function presetWatchUi(
  t: TFunction<'connectors'>,
  c: Pick<Connector, 'presetId' | 'watchUi'>,
  field: WatchUiField,
): string | undefined {
  const keys: Partial<Record<WatchUiField, WatchUiKey>> | undefined = c.presetId
    ? WATCH_UI_KEYS[c.presetId as keyof typeof WATCH_UI_KEYS]
    : undefined;
  const key = keys?.[field];
  return key ? t(key) : c.watchUi?.[field];
}
