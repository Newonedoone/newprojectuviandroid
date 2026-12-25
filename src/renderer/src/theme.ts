import {
  createTheme,
  rem,
  type CSSVariablesResolver,
  type MantineColorsTuple,
} from '@mantine/core';

// Карточка может быть внутри модального окна, а меню — поверх карточки.
// Для них нужны разные фоны. Общие правила наведения вынесены в _theme.scss.
const dark: MantineColorsTuple = [
  '#f0eff1', // 0 — основной текст
  // На холодном фоне нейтральный серый выглядит желтоватым.
  '#ababb2', // 1 — второстепенный текст
  '#96969c', // 2 — dimmed
  '#828288', // 3 — placeholder, неактивные пункты навигации
  '#3a3a41', // 4 — бордеры инпутов, hover кнопок default
  '#333239', // 5 — кнопки default, трек Switch, плитки иконок
  '#202025', // 6 — ховеры subtle, code, подложки превью
  '#1a1a1e', // 7 — фон контента, совпадает с WINDOW_BACKGROUND_DARK в main/ipc/theme.ts
  '#151319', // 8 — сайдбар и хедер
  '#100d12', // 9 — самый тёмный оттенок
];
// Фон карточки лежит между dark-6 и dark-5, фон меню совпадает с dark-6.

// Меняем фон страницы через cssVariablesResolver. Замена theme.white
// затронула бы также карточки и модальные окна.
const gray: MantineColorsTuple = [
  '#f3f3f4', // 0 — фон при наведении
  '#efeff1', // 1 — подложки (SegmentedControl и пр.)
  '#e9e9eb', // 2
  '#e2e2e4', // 3 — границы карточек и панелей
  '#dadadc', // 4 — границы полей ввода
  '#9a9ba2', // 5 — placeholder
  '#6c6d76', // 6 — dimmed
  '#55565e', // 7
  '#404148', // 8
  '#2e2e34', // 9 — основной текст
];

// Оттенки состояний привязаны к индексам цветов компонентов Mantine.
const red: MantineColorsTuple = [
  '#ffe8e9',
  '#ffd1d2',
  '#fba1a3',
  '#f66e71',
  '#f4575b',
  '#f34b4f',
  '#f23f43', // 6 — удаление в тёмной теме
  '#da373c', // 7 — удаление в светлой теме
  '#bb3033',
  '#a02a2e',
];

const green: MantineColorsTuple = [
  '#e9fdf2',
  '#d8f7e5',
  '#b0edc9',
  '#84e3ac',
  '#52cd85',
  '#26b968',
  '#23a55a',
  '#24934e',
  '#248045',
  '#1f703c',
];

const yellow: MantineColorsTuple = [
  '#fff8e1',
  '#feeecd',
  '#f9dca0',
  '#f5c96e',
  '#f2bd4b',
  '#f1b83c',
  '#f0b232',
  '#e1a42a',
  '#d49824',
  '#bf861c',
];

export const theme = createTheme({
  primaryColor: 'violet',
  defaultRadius: 'md',
  fontFamily: "'Inter', system-ui, sans-serif",
  // Увеличиваем мелкие подписи, оставляя разницу между sm и md.
  fontSizes: {
    xs: rem(14),
    sm: rem(15),
    md: rem(16),
    lg: rem(18),
    xl: rem(20),
  },
  colors: { dark, gray, red, green, yellow },
  components: {
    Card: {
      styles: {
        root: {
          borderColor: 'light-dark(var(--mantine-color-gray-3), transparent)',
          // По умолчанию у Card и всплывающего меню одинаковый фон.
          backgroundColor: 'light-dark(var(--mantine-color-body), var(--app-surface-card))',
        },
      },
    },
    Input: {
      styles: {
        input: {
          // Инлайн-значение --input-bd перекроет цвета рамки при фокусе и ошибке.
          '--input-bg': 'light-dark(var(--mantine-color-white), #1b1b1f)',
        },
      },
    },
    Modal: {
      // Модальные окна и Drawer должны одинаково затемнять фон.
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.5 },
      },
      styles: {
        content: {
          backgroundColor: 'light-dark(var(--mantine-color-body), var(--app-surface-high))',
          border: '1px solid light-dark(transparent, var(--app-border-subtle))',
        },
        // При прокрутке закреплённый заголовок должен закрывать текст под ним.
        header: {
          backgroundColor: 'light-dark(var(--mantine-color-body), var(--app-surface-high))',
        },
      },
    },
    Drawer: {
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.5 },
      },
    },
    Popover: {
      styles: {
        dropdown: {
          // Эти стили также действуют на выпадающие списки Menu, Select и Autocomplete.
          backgroundColor: 'light-dark(var(--mantine-color-white), var(--app-surface-high))',
          // Стрелка Popover берёт цвет из переменной, а Menu и Combobox
          // задают border-color напрямую, поэтому нужны оба свойства.
          '--popover-border-color':
            'light-dark(var(--mantine-color-gray-2), var(--app-border-subtle))',
          borderColor: 'var(--popover-border-color)',
        },
      },
    },
    // На тёмном фоне стандартная подсветка вкладок почти незаметна.
    Tabs: {
      styles: {
        root: {
          '--tab-hover-color': 'light-dark(var(--mantine-color-gray-0), var(--app-hover-overlay))',
        },
      },
    },
    NavLink: {
      styles: {
        root: {
          borderRadius: 'var(--mantine-radius-md)',
          // Подсветка неактивных пунктов при наведении задана в _theme.scss.
          '--nl-bg': 'light-dark(var(--mantine-color-gray-1), var(--app-surface-card))',
          '--nl-color': 'light-dark(var(--mantine-color-black), var(--mantine-color-white))',
          '--nl-hover': 'light-dark(var(--mantine-color-gray-1), var(--app-surface-card))',
        },
        label: {
          fontWeight: 500,
        },
      },
    },
    AppShell: {
      styles: {
        root: {
          // В тёмной схеме панели отделены от контента цветом фона.
          '--app-shell-border-color': 'light-dark(var(--mantine-color-gray-3), transparent)',
        },
        header: {
          backgroundColor: 'light-dark(var(--mantine-color-body), var(--mantine-color-dark-8))',
        },
        navbar: {
          backgroundColor: 'light-dark(var(--mantine-color-body), var(--mantine-color-dark-8))',
        },
      },
    },
  },
});

// Оба MantineProvider используют общие переменные, включая окно подтверждения.
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {
    // Объявляем токены в обеих схемах. Неопределённый var() внутри light-dark()
    // делает недействительным всё свойство даже при активной светлой схеме.
    '--app-surface-card': '#25252a',
    // Цвет обводки карточек меняется независимо от кнопок и переключателей.
    '--app-card-outline': '#333337',
    // Полупрозрачная подсветка видна на любой подложке, в том числе в модалке
    // с тем же фоном, что у стандартного ховера Mantine.
    '--app-hover-overlay': 'rgba(255, 255, 255, 0.07)',
    // Модальные окна и меню должны выделяться на фоне карточек.
    '--app-surface-high': '#202025',
    // У меню и модальных окон границу задаёт рамка. Она светлее фона примерно
    // на 7,5 п. п. по шкале HSL. Для полей ввода сохраняем отдельный цвет dark-4.
    '--app-border-subtle': '#323239',
  },
  light: {
    '--mantine-color-body': '#fbfbfb',
    '--mantine-color-text': '#2e2e34',
  },
  dark: {
    '--mantine-color-gray-light-hover': 'var(--app-hover-overlay)',
    '--mantine-color-default': 'var(--mantine-color-dark-5)',
    '--mantine-color-default-hover': 'var(--mantine-color-dark-4)',
    '--mantine-color-default-border': 'transparent',
  },
});
