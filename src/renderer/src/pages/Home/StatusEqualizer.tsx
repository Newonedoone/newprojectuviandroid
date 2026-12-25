import { useTranslation } from 'react-i18next';
import type { AssistantStatus } from '@renderer/lib/cognitive/agent-client';
import classes from './StatusEqualizer.module.scss';

/** Статусы, для которых ControlBar может показать эквалайзер. */
export type EqualizerStatus = Extract<
  AssistantStatus,
  'ready' | 'transcribing' | 'thinking' | 'speaking'
>;

const BARS = [0, 1, 2, 3, 4, 5];

interface StatusEqualizerProps {
  status: EqualizerStatus;
  /** Полоски наследуют цвет через currentColor. */
  color?: string;
  className?: string;
}

function StatusEqualizer({ status, color, className }: StatusEqualizerProps): React.JSX.Element {
  // Для aria-label используем те же переводы, что и для текстового статуса в ControlBar.
  const { t } = useTranslation('home');
  return (
    <span
      className={`${classes.root} ${classes[status]}${className ? ` ${className}` : ''}`}
      style={color ? { color } : undefined}
      role="status"
      aria-label={t(`controlBar.status.${status}`)}
    >
      {BARS.map((i) => (
        <span key={i} className={classes.bar} />
      ))}
    </span>
  );
}

export { StatusEqualizer };
