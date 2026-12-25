import { loadEnv } from 'electron-vite';

// electron-builder читает этот файл через extends при упаковке, отдельно от Vite.
// Для отладки апдейтера используем те же пути в режиме разработки.
export default function updateFeeds({
  projectDir,
  mode = 'production',
}: {
  projectDir: string;
  mode?: string;
}) {
  const { UVI_UPDATE_FEED_URL } = loadEnv(mode, projectDir, 'UVI_UPDATE_FEED_URL');
  const base = UVI_UPDATE_FEED_URL?.trim().replace(/\/+$/, '');
  if (base) {
    const url = URL.parse(base);
    if (
      !url ||
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      /[?#]/.test(base)
    ) {
      throw new Error(
        'UVI_UPDATE_FEED_URL must be an HTTP(S) base URL without credentials, query or fragment',
      );
    }
  }

  // Явный null запрещает автоматический выбор канала по Git и переменным CI.
  // При запросе нескольких диапазонов хранилище может вернуть весь файл.
  const channel = (path: string) => ({
    publish: base
      ? { provider: 'generic' as const, url: `${base}/${path}`, useMultipleRangeRequest: false }
      : null,
  });
  // Поколение подписи меняется отдельно у каждой платформы.
  return { mac: channel('mac/g1'), win: channel('win/g1'), linux: channel('linux/g1') };
}
