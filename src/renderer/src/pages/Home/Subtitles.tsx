import { useAssistantStore } from '@renderer/store/useAssistantStore';
import { useSubtitlesStore } from '@renderer/store/useSubtitlesStore';
import { SubtitlesOverlay } from '@renderer/components/Subtitles/SubtitlesOverlay';

// Субтитры на Home: обёртка над общим SubtitlesOverlay —
// собирает текст (живой стрим приоритетнее зафиксированной последней реплики) и
// настройки из сторов. Зона поднята над ControlBar (высота бара 2.25rem + его
// нижний отступ + зазор). Видимость по режимам (редактирование/компаньон)
// решает хост-страница (index.tsx), здесь — только гейт свитчера настроек.

// Высота ControlBar (= .statusBadge в Home.module.scss) + отступ бара от низа + зазор.
const BOTTOM_OFFSET =
  'calc(2.25rem * var(--mantine-scale) + var(--mantine-spacing-md) + var(--mantine-spacing-sm))';

function HomeSubtitles(): React.JSX.Element | null {
  const streamingText = useAssistantStore((s) => s.streamingText);
  const settings = useSubtitlesStore((s) => s.settings);
  const reply = useSubtitlesStore((s) => s.reply);
  const hiding = useSubtitlesStore((s) => s.hiding);

  if (!settings.enabled) return null;
  return (
    <SubtitlesOverlay
      text={streamingText ?? reply}
      // Фейд относится только к зафиксированной реплике; живой стрим не тухнет.
      hiding={streamingText ? false : hiding}
      fontSize={settings.fontSize}
      color={settings.color}
      bottomOffset={BOTTOM_OFFSET}
    />
  );
}

export { HomeSubtitles };
