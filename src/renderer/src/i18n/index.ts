import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import deApproval from './locales/de/approval.json';
import deAvatars from './locales/de/avatars.json';
import deCharacter from './locales/de/character.json';
import deCommon from './locales/de/common.json';
import deConnectors from './locales/de/connectors.json';
import deErrors from './locales/de/errors.json';
import deHistory from './locales/de/history.json';
import deHome from './locales/de/home.json';
import deLayout from './locales/de/layout.json';
import deModules from './locales/de/modules.json';
import deOnboarding from './locales/de/onboarding.json';
import deScheduler from './locales/de/scheduler.json';
import deSettings from './locales/de/settings.json';
import deSkills from './locales/de/skills.json';
import enApproval from './locales/en/approval.json';
import enAvatars from './locales/en/avatars.json';
import enCharacter from './locales/en/character.json';
import enCommon from './locales/en/common.json';
import enConnectors from './locales/en/connectors.json';
import enErrors from './locales/en/errors.json';
import enHistory from './locales/en/history.json';
import enHome from './locales/en/home.json';
import enLayout from './locales/en/layout.json';
import enModules from './locales/en/modules.json';
import enOnboarding from './locales/en/onboarding.json';
import enScheduler from './locales/en/scheduler.json';
import enSettings from './locales/en/settings.json';
import enSkills from './locales/en/skills.json';
import esApproval from './locales/es/approval.json';
import esAvatars from './locales/es/avatars.json';
import esCharacter from './locales/es/character.json';
import esCommon from './locales/es/common.json';
import esConnectors from './locales/es/connectors.json';
import esErrors from './locales/es/errors.json';
import esHistory from './locales/es/history.json';
import esHome from './locales/es/home.json';
import esLayout from './locales/es/layout.json';
import esModules from './locales/es/modules.json';
import esOnboarding from './locales/es/onboarding.json';
import esScheduler from './locales/es/scheduler.json';
import esSettings from './locales/es/settings.json';
import esSkills from './locales/es/skills.json';
import frApproval from './locales/fr/approval.json';
import frAvatars from './locales/fr/avatars.json';
import frCharacter from './locales/fr/character.json';
import frCommon from './locales/fr/common.json';
import frConnectors from './locales/fr/connectors.json';
import frErrors from './locales/fr/errors.json';
import frHistory from './locales/fr/history.json';
import frHome from './locales/fr/home.json';
import frLayout from './locales/fr/layout.json';
import frModules from './locales/fr/modules.json';
import frOnboarding from './locales/fr/onboarding.json';
import frScheduler from './locales/fr/scheduler.json';
import frSettings from './locales/fr/settings.json';
import frSkills from './locales/fr/skills.json';
import jaApproval from './locales/ja/approval.json';
import jaAvatars from './locales/ja/avatars.json';
import jaCharacter from './locales/ja/character.json';
import jaCommon from './locales/ja/common.json';
import jaConnectors from './locales/ja/connectors.json';
import jaErrors from './locales/ja/errors.json';
import jaHistory from './locales/ja/history.json';
import jaHome from './locales/ja/home.json';
import jaLayout from './locales/ja/layout.json';
import jaModules from './locales/ja/modules.json';
import jaOnboarding from './locales/ja/onboarding.json';
import jaScheduler from './locales/ja/scheduler.json';
import jaSettings from './locales/ja/settings.json';
import jaSkills from './locales/ja/skills.json';
import koApproval from './locales/ko/approval.json';
import koAvatars from './locales/ko/avatars.json';
import koCharacter from './locales/ko/character.json';
import koCommon from './locales/ko/common.json';
import koConnectors from './locales/ko/connectors.json';
import koErrors from './locales/ko/errors.json';
import koHistory from './locales/ko/history.json';
import koHome from './locales/ko/home.json';
import koLayout from './locales/ko/layout.json';
import koModules from './locales/ko/modules.json';
import koOnboarding from './locales/ko/onboarding.json';
import koScheduler from './locales/ko/scheduler.json';
import koSettings from './locales/ko/settings.json';
import koSkills from './locales/ko/skills.json';
import ptBRApproval from './locales/pt-BR/approval.json';
import ptBRAvatars from './locales/pt-BR/avatars.json';
import ptBRCharacter from './locales/pt-BR/character.json';
import ptBRCommon from './locales/pt-BR/common.json';
import ptBRConnectors from './locales/pt-BR/connectors.json';
import ptBRErrors from './locales/pt-BR/errors.json';
import ptBRHistory from './locales/pt-BR/history.json';
import ptBRHome from './locales/pt-BR/home.json';
import ptBRLayout from './locales/pt-BR/layout.json';
import ptBRModules from './locales/pt-BR/modules.json';
import ptBROnboarding from './locales/pt-BR/onboarding.json';
import ptBRScheduler from './locales/pt-BR/scheduler.json';
import ptBRSettings from './locales/pt-BR/settings.json';
import ptBRSkills from './locales/pt-BR/skills.json';
import ruApproval from './locales/ru/approval.json';
import ruAvatars from './locales/ru/avatars.json';
import ruCharacter from './locales/ru/character.json';
import ruCommon from './locales/ru/common.json';
import ruConnectors from './locales/ru/connectors.json';
import ruErrors from './locales/ru/errors.json';
import ruHistory from './locales/ru/history.json';
import ruHome from './locales/ru/home.json';
import ruLayout from './locales/ru/layout.json';
import ruModules from './locales/ru/modules.json';
import ruOnboarding from './locales/ru/onboarding.json';
import ruScheduler from './locales/ru/scheduler.json';
import ruSettings from './locales/ru/settings.json';
import ruSkills from './locales/ru/skills.json';
import zhHansApproval from './locales/zh-Hans/approval.json';
import zhHansAvatars from './locales/zh-Hans/avatars.json';
import zhHansCharacter from './locales/zh-Hans/character.json';
import zhHansCommon from './locales/zh-Hans/common.json';
import zhHansConnectors from './locales/zh-Hans/connectors.json';
import zhHansErrors from './locales/zh-Hans/errors.json';
import zhHansHistory from './locales/zh-Hans/history.json';
import zhHansHome from './locales/zh-Hans/home.json';
import zhHansLayout from './locales/zh-Hans/layout.json';
import zhHansModules from './locales/zh-Hans/modules.json';
import zhHansOnboarding from './locales/zh-Hans/onboarding.json';
import zhHansScheduler from './locales/zh-Hans/scheduler.json';
import zhHansSettings from './locales/zh-Hans/settings.json';
import zhHansSkills from './locales/zh-Hans/skills.json';

// Мультиязычность интерфейса: i18next + react-i18next.
//
// Принципы:
//  - Локали ВБАНДЛЕНЫ статическими импортами JSON (никакого i18next-http-backend):
//    рантайм-фетч по относительным путям ломается на file:// и завязан на способ
//    доставки renderer'а. Импорты от
//    этого не зависят + дают типизацию ключей (см. i18next.d.ts).
//  - Инициализация — в main.tsx (общий бутстрап ВСЕХ окон-веток: Home, approval,
//    companion), а НЕ в AppProviders — ветка approval рендерится без него.
//  - Выбор языка — настройка приложения (electron-store, ключ `uiLanguage`, домен
//    IPC `settings:`), а не эвристика браузера. Не задан = первый запуск: берём
//    системный язык (navigator.language), если поддерживается, иначе 'en'.
//  - Неймспейс = раздел UI (settings, home, …) — внедрение идёт посекционно,
//    один раздел добавляет свой JSON в `resources` и появляется здесь.

export const resources = {
  en: {
    common: enCommon,
    settings: enSettings,
    layout: enLayout,
    home: enHome,
    history: enHistory,
    character: enCharacter,
    avatars: enAvatars,
    skills: enSkills,
    modules: enModules,
    connectors: enConnectors,
    scheduler: enScheduler,
    onboarding: enOnboarding,
    errors: enErrors,
    approval: enApproval,
  },
  ru: {
    common: ruCommon,
    settings: ruSettings,
    layout: ruLayout,
    home: ruHome,
    history: ruHistory,
    character: ruCharacter,
    avatars: ruAvatars,
    skills: ruSkills,
    modules: ruModules,
    connectors: ruConnectors,
    scheduler: ruScheduler,
    onboarding: ruOnboarding,
    errors: ruErrors,
    approval: ruApproval,
  },
  es: {
    common: esCommon,
    settings: esSettings,
    layout: esLayout,
    home: esHome,
    history: esHistory,
    character: esCharacter,
    avatars: esAvatars,
    skills: esSkills,
    modules: esModules,
    connectors: esConnectors,
    scheduler: esScheduler,
    onboarding: esOnboarding,
    errors: esErrors,
    approval: esApproval,
  },
  fr: {
    common: frCommon,
    settings: frSettings,
    layout: frLayout,
    home: frHome,
    history: frHistory,
    character: frCharacter,
    avatars: frAvatars,
    skills: frSkills,
    modules: frModules,
    connectors: frConnectors,
    scheduler: frScheduler,
    onboarding: frOnboarding,
    errors: frErrors,
    approval: frApproval,
  },
  'pt-BR': {
    common: ptBRCommon,
    settings: ptBRSettings,
    layout: ptBRLayout,
    home: ptBRHome,
    history: ptBRHistory,
    character: ptBRCharacter,
    avatars: ptBRAvatars,
    skills: ptBRSkills,
    modules: ptBRModules,
    connectors: ptBRConnectors,
    scheduler: ptBRScheduler,
    onboarding: ptBROnboarding,
    errors: ptBRErrors,
    approval: ptBRApproval,
  },
  de: {
    common: deCommon,
    settings: deSettings,
    layout: deLayout,
    home: deHome,
    history: deHistory,
    character: deCharacter,
    avatars: deAvatars,
    skills: deSkills,
    modules: deModules,
    connectors: deConnectors,
    scheduler: deScheduler,
    onboarding: deOnboarding,
    errors: deErrors,
    approval: deApproval,
  },
  'zh-Hans': {
    common: zhHansCommon,
    settings: zhHansSettings,
    layout: zhHansLayout,
    home: zhHansHome,
    history: zhHansHistory,
    character: zhHansCharacter,
    avatars: zhHansAvatars,
    skills: zhHansSkills,
    modules: zhHansModules,
    connectors: zhHansConnectors,
    scheduler: zhHansScheduler,
    onboarding: zhHansOnboarding,
    errors: zhHansErrors,
    approval: zhHansApproval,
  },
  ja: {
    common: jaCommon,
    settings: jaSettings,
    layout: jaLayout,
    home: jaHome,
    history: jaHistory,
    character: jaCharacter,
    avatars: jaAvatars,
    skills: jaSkills,
    modules: jaModules,
    connectors: jaConnectors,
    scheduler: jaScheduler,
    onboarding: jaOnboarding,
    errors: jaErrors,
    approval: jaApproval,
  },
  ko: {
    common: koCommon,
    settings: koSettings,
    layout: koLayout,
    home: koHome,
    history: koHistory,
    character: koCharacter,
    avatars: koAvatars,
    skills: koSkills,
    modules: koModules,
    connectors: koConnectors,
    scheduler: koScheduler,
    onboarding: koOnboarding,
    errors: koErrors,
    approval: koApproval,
  },
};

/**
 * Нативные названия всех ЦЕЛЕВЫХ локалей (утверждённый список).
 * Порядок = порядок в селекте языка (по убыванию потенциальной аудитории).
 * Названия — автонимы, они принципиально НЕ переводятся.
 */
export const LOCALE_NAMES: Record<string, string> = {
  en: 'English',
  'zh-Hans': '简体中文',
  es: 'Español',
  fr: 'Français',
  // «(BR)» вместо «(Brasil)» — полный автоним не влезал в свёрнутый селект
  'pt-BR': 'Português (BR)',
  ru: 'Русский',
  de: 'Deutsch',
  ja: '日本語',
  ko: '한국어',
};

/**
 * Реально доступные локали (есть файлы переводов в `resources`) в порядке селекта.
 * Селект языка показывает только их — целевой список выше «оживает» по мере
 * добавления переводов.
 */
export const AVAILABLE_LOCALES = Object.keys(LOCALE_NAMES).filter((code) => code in resources);

/**
 * Свести произвольный языковой тег (persisted-значение или navigator.language вида
 * 'ru-RU'/'zh-CN') к доступной локали; null — не поддерживается. Семейные
 * схлопывания: любой zh-* → zh-Hans, любой pt-* → pt-BR; иначе матч по первичному
 * субтегу ('es-MX' → 'es').
 */
export function resolveLocale(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const lower = tag.toLowerCase();
  const exact = AVAILABLE_LOCALES.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  if (lower.startsWith('zh')) return AVAILABLE_LOCALES.includes('zh-Hans') ? 'zh-Hans' : null;
  if (lower.startsWith('pt')) return AVAILABLE_LOCALES.includes('pt-BR') ? 'pt-BR' : null;
  const primary = lower.split('-')[0];
  return AVAILABLE_LOCALES.find((code) => code.toLowerCase() === primary) ?? null;
}

void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  resources,
  // React сам экранирует значения при рендере — двойное экранирование не нужно.
  interpolation: { escapeValue: false },
});

/**
 * Применить сохранённый (или системный) язык ДО первого рендера — зовётся из
 * бутстрапа main.tsx. Никогда не бросает: любая ошибка (нет preload-API и т.п.)
 * оставляет дефолтный 'en'. Заодно подписывает окно на живую смену языка из
 * других окон (settings:uiLanguageChanged — main рассылает всем окнам при
 * settings:setUiLanguage): react-i18next перерендерит подписчиков useTranslation.
 * Повод — долгоживущее окно чата; окну-инициатору смены
 * событие тоже приходит — повторный changeLanguage тем же кодом безвреден.
 */
export async function initUiLanguage(): Promise<void> {
  try {
    window.electronSettings.onUiLanguageChanged((lang) => {
      const locale = resolveLocale(lang);
      if (locale && locale !== i18n.language) void i18n.changeLanguage(locale);
    });
    const persisted = await window.electronSettings.getUiLanguage();
    const locale = resolveLocale(persisted) ?? resolveLocale(navigator.language) ?? 'en';
    if (locale !== i18n.language) await i18n.changeLanguage(locale);
  } catch (err) {
    console.warn('[i18n] failed to apply saved language, falling back to en:', err);
  }
}

export default i18n;
