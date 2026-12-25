// Минимальная декларация типов для @npmcli/arborist (пакет без своих .d.ts) — только то, что
// используем в stdio-runtime.ts: конструктор + reify({ add }). Остальной API не объявляем.
declare module '@npmcli/arborist' {
  interface ArboristOptions {
    /** Корень проекта установки (там создаётся package.json + node_modules). */
    path: string;
    /** Не выполнять install-скрипты пакетов (мы ставим только pure-JS серверы). */
    ignoreScripts?: boolean;
  }
  interface ReifyOptions {
    /** Спеки пакетов для добавления, напр. `['@scope/pkg@1.2.3']`. */
    add?: string[];
  }
  export default class Arborist {
    constructor(options: ArboristOptions);
    reify(options?: ReifyOptions): Promise<unknown>;
  }
}
