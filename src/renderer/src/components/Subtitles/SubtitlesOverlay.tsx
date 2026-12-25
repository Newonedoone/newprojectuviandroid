import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import classes from './SubtitlesOverlay.module.scss';

// Оверлей субтитров поверх аватара — общая презентация для
// Home и окна-компаньона. Текст прижат к низу зоны (заполнение снизу вверх),
// высота зоны — 30% окна аватара, уходящее выше «растворяется» (CSS-маска).
// Markdown — как в ChatPage (react-markdown + remark-gfm) ради консистентности.
//
// ⚠️ Компонент НАМЕРЕННО без Mantine: окно-компаньон рендерится без
// MantineProvider (см. main.tsx), поэтому вся стилизация — самодостаточный
// SCSS-модуль без var(--mantine-*). Хосты передают текст и стиль пропсами.

interface SubtitlesOverlayProps {
  /** Markdown-текст (живой стрим или последняя реплика); null — оверлея нет. */
  text: string | null;
  /** Плавное скрытие: текст ещё в DOM, opacity → 0 (таймер очистки — у хоста). */
  hiding: boolean;
  /** Размер шрифта, px (настройка Appearance). */
  fontSize: number;
  /** Цвет шрифта (настройка Appearance); тень для читаемости добавляется всегда. */
  color: string;
  /** Отступ зоны от низа окна (Home поднимает субтитры над ControlBar). */
  bottomOffset?: string;
}

function SubtitlesOverlay({
  text,
  hiding,
  fontSize,
  color,
  bottomOffset,
}: SubtitlesOverlayProps): React.JSX.Element | null {
  if (!text) return null;
  return (
    <div className={classes.zone} style={{ bottom: bottomOffset }} aria-live="polite">
      <div
        className={hiding ? `${classes.content} ${classes.hiding}` : classes.content}
        style={{ fontSize, color }}
      >
        <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
      </div>
    </div>
  );
}

export { SubtitlesOverlay };
