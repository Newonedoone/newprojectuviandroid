// ============================================
// NATIVE TOOL — take_screenshot (зрение)
// ============================================
// Захват экрана для мультимодального хода: «что ты видишь на экране?» → LLM сама
// решает вызвать этот инструмент → main снимает основной дисплей (desktopCapturer +
// nativeImage), даунскейлит до longest edge ≤ 1568px.
//
// ВАЖНО про доставку картинки модели. OpenAI-совместимый chat API НЕ принимает
// изображение в сообщении роли `tool` (провайдер сериализует его в строку). Поэтому
// инструмент НЕ возвращает картинку результатом: он кладёт JPEG в stash (по toolCallId)
// и возвращает короткий ТЕКСТ. Картинку на следующий шаг подкладывает loop.ts через
// prepareStep — как user-сообщение с image-частью (там провайдер делает image_url).
// Так картинка эфемерна: в response.messages / контекст / персист сессии base64 НЕ
// попадает (сессии лёгкие, контекст не пухнет — выбор пользователя «компактно»).
//
// Захватываем основной дисплей целиком. Снимок передаётся модели, поэтому
// resolveAvailableTools требует поддержку зрения. При balanced запрашиваем
// подтверждение, если нет постоянного разрешения.

import { desktopCapturer, screen, shell, systemPreferences, type NativeImage } from 'electron';
import { z } from 'zod';
import { defineTool } from '../registry';
import { stashImage } from './vision-stash';
import { defaultDownloadsDir, saveBytesUnique } from './file-save';

// Длинная сторона итогового кадра (даунскейл): компромисс детализации vs токенов
// картинки у мультимодальных моделей (типовой предел ~1568px). Влияет на стоимость
// токенов (она считается по разрешению, а не по размеру файла).
const MAX_EDGE = 1568;

// Качество JPEG. JPEG вместо PNG режет вес кадра в ~3–10× (быстрее аплоад во втором
// запросе, меньше синхронной нагрузки на main) при незаметной для «опиши экран»
// деградации. На токены НЕ влияет (они от разрешения). q85 — баланс для текста/UI.
const JPEG_QUALITY = 85;

// Открыть панель Screen Recording в System Settings — один раз за сессию, чтобы
// повторные неудачные вызовы не спамили окнами. macOS часто НЕ показывает промпт
// (если «Electron»/приложение уже в списке как denied), поэтому ведём пользователя
// прямо в нужную панель — там включить тумблер вручную и перезапустить приложение.
let settingsOpened = false;
function openScreenRecordingSettingsOnce(): void {
  if (settingsOpened) return;
  settingsOpened = true;
  void shell
    .openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    .catch(() => undefined);
}

// Рассчитать размер превью desktopCapturer от пиксельного размера дисплея с
// учётом scaleFactor (Retina), ограничив длинную сторону MAX_EDGE.
function thumbSize(): { width: number; height: number } {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  const pxW = Math.max(1, Math.round(display.size.width * scale));
  const pxH = Math.max(1, Math.round(display.size.height * scale));
  const longest = Math.max(pxW, pxH);
  const ratio = longest > MAX_EDGE ? MAX_EDGE / longest : 1;
  return { width: Math.round(pxW * ratio), height: Math.round(pxH * ratio) };
}

// Выбрать источник основного дисплея (на мультимониторе getSources вернёт по
// одному на экран); фолбэк — первый доступный.
function pickPrimary(
  sources: Electron.DesktopCapturerSource[],
): Electron.DesktopCapturerSource | undefined {
  const primaryId = String(screen.getPrimaryDisplay().id);
  return sources.find((s) => s.display_id === primaryId) ?? sources[0];
}

// Имя файла сохранённого кадра: скриншоты сыплются в Downloads пачками — метка
// времени в имени, коллизии в пределах секунды добьёт суффикс saveBytesUnique.
function screenshotFileName(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return (
    `screenshot-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`
  );
}

export const screenshotTool = defineTool({
  name: 'take_screenshot',
  description:
    "Capture a screenshot of the user's main screen so you can see what is currently displayed. Use when the user asks what is on their screen, to look at something, or when seeing the screen is needed to help. With save:true it also writes the frame to a JPEG file and returns its path — combine with send_file when asked to send the screenshot to a messenger chat.",
  // Дефолт (без save) — прежнее поведение: эфемерный кадр, диск не трогается. Про сценарии
  // (локальный ход vs watcher-ход) тул НЕ знает — разницу задают контекст хода и описания.
  inputSchema: z.object({
    save: z
      .boolean()
      .optional()
      .describe(
        "Also save the screenshot as a JPEG file in the user's Downloads folder and return its path. Set true when the user wants the screenshot as a file — for example to send it to a messenger chat with send_file. Default false: the frame is only shown to you, nothing is written to disk.",
      ),
  }),
  risk: 'sensitive',
  capability: 'vision',
  speakLabel: 'Taking a screenshot',
  execute: async ({ save }, { toolCallId, signal }) => {
    const size = thumbSize();
    // ВАЖНО (macOS): НЕ короткозамыкаем по getMediaAccessStatus('screen'). Для записи
    // экрана нет API запроса доступа (в отличие от микрофона) — системный TCC-промпт
    // появляется ИМЕННО при первом вызове desktopCapturer.getSources. Поэтому захват
    // надо ПОПЫТАТЬСЯ выполнить, иначе пользователь никогда не увидит запрос.
    //
    // Два режима провала без доступа (зависит от версии macOS/Electron):
    //   - getSources БРОСАЕТ «Failed to get sources.» (свежие версии), либо
    //   - возвращает пустой/чёрный thumbnail.
    // Оба ведём в одну ветку captureUnavailable (лог статуса + открыть панель настроек).
    let sources: Electron.DesktopCapturerSource[];
    try {
      sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    } catch (e) {
      return captureUnavailable(`getSources бросил: ${e instanceof Error ? e.message : String(e)}`);
    }
    const src = pickPrimary(sources);
    const thumb: NativeImage | undefined = src?.thumbnail;
    if (!thumb || thumb.isEmpty()) {
      return captureUnavailable(`пустой кадр (sources=${sources.length})`);
    }
    const actual = thumb.getSize();
    // Картинку — в stash (её подложит prepareStep); модели возвращаем короткий текст.
    // JPEG q85: лёгкий кадр (быстрее аплоад), качество для описания экрана достаточно.
    const jpeg = thumb.toJPEG(JPEG_QUALITY);
    stashImage(toolCallId, {
      data: jpeg.toString('base64'),
      mediaType: 'image/jpeg',
      label: 'Screenshot of the current screen:',
    });
    const base = {
      ok: true,
      note: 'Screenshot captured.',
      width: actual.width,
      height: actual.height,
    };
    if (!save) return base;
    // save: ТОТ ЖЕ кадр — в Downloads общим слоем записи (белый список/суффиксы).
    // Провал сохранения кадр не обесценивает (модель его видит) — отдаём saveError текстом.
    const dir = defaultDownloadsDir();
    if (!dir) return { ...base, saveError: 'No Downloads folder on this system.' };
    const saved = await saveBytesUnique(dir, screenshotFileName(), jpeg, signal);
    return saved.ok ? { ...base, savedTo: saved.path } : { ...base, saveError: saved.error };
  },
});

// Причину сбоя записываем в журнал. На macOS дополнительно проверяем
// разрешение на запись экрана и один раз открываем системные настройки.
function captureUnavailable(reason: string): { ok: false; error: string } {
  if (process.platform === 'darwin') {
    const status = systemPreferences.getMediaAccessStatus('screen');
    console.warn(`[Agent][tool] take_screenshot: ${reason}; screenAccess=${status}`);
    openScreenRecordingSettingsOnce();
    return {
      ok: false,
      error:
        'Screen Recording permission is missing. I opened System Settings → Privacy & Security → Screen Recording — enable this app there (in dev it is listed as "Electron"), then fully quit and restart the app. macOS does not show a prompt if the app was added to the list before.',
    };
  }
  console.warn(`[Agent][tool] take_screenshot: ${reason}`);
  return { ok: false, error: 'Screen capture unavailable.' };
}
