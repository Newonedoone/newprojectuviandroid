import 'i18next';

// Типизация ключей переводов: источник типов — английские JSON через
// `resources` в i18n/index.ts. Благодаря этому `npm run typecheck` ловит опечатки
// и обращения к несуществующим ключам в t()/Trans по всем неймспейсам.

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: (typeof import('./index').resources)['en'];
  }
}
