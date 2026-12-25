// Минимальная декларация типов для pacote (пакет без своих .d.ts) — только manifest(), который
// используем в stdio-runtime.ts: чтение name/version из локального тарбола npm pack.
// Остальной API (extract/tarball/packument) не объявляем. Образец — arborist.d.ts рядом.
declare module 'pacote' {
  /** Манифест пакета (усечён до используемых полей). */
  export interface PacoteManifest {
    name: string;
    version?: string;
  }
  interface Pacote {
    /** Прочитать манифест по спеку: `file:<путь к .tgz>`, `имя[@версия]` и т.п. */
    manifest(spec: string, opts?: Record<string, unknown>): Promise<PacoteManifest>;
  }
  const pacote: Pacote;
  export default pacote;
}
