import { useEffect, useState } from 'react';
import { ActionIcon, Group, Text, ThemeIcon } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { IconSparkles, IconX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import classes from './SpeechBubble.module.scss';

// Чистая презентация «реплики» возле аватара: пузырь-«сообщение
// мессенджера» (асимметричный радиус — маленький нижний левый угол к аватару;
// опциональная подпись спикера), typing-индикатор из трёх точек → живая
// посимвольная печать (джиттер интервала + паузы после знаков препинания) →
// действия после допечатки; лёгкое покачивание в idle. Про онбординг ничего не
// знает — переиспользуем для будущих текстовых реплик Юви. При
// prefers-reduced-motion печать и анимации отключаются, всё видно сразу.

/** Базовая скорость печати, мс/символ (реальная — с джиттером и паузами). */
const TYPE_INTERVAL_MS = 28;
/** Длительность typing-индикатора (три точки) перед началом печати. */
const TYPING_DOTS_MS = 750;

// Задержка перед следующим символом: база с джиттером ±30% + ощутимая пауза
// после знаков препинания — печать живая, а не метроном.
function typeDelay(prevChar: string | undefined): number {
  const base = TYPE_INTERVAL_MS * (0.7 + Math.random() * 0.6);
  if (prevChar !== undefined && '.!?…'.includes(prevChar)) return base + 280;
  if (prevChar !== undefined && ',—;:'.includes(prevChar)) return base + 120;
  return base;
}

interface SpeechBubbleProps {
  text: string;
  /** Печатать текст посимвольно (выкл. — сразу целиком). */
  typing?: boolean;
  /** Подпись спикера в шапке пузыря (фиолетовый мини-кружок + имя). */
  speaker?: string;
  /** Действия (кнопки) — появляются после допечатки текста. */
  actions?: React.ReactNode;
  /** Крестик в углу пузыря. */
  onDismiss?: () => void;
  /** Пузырь «уходит» (анимация схлопывания в хвост) — хост убирает из DOM по таймеру. */
  leaving?: boolean;
}

function SpeechBubble({
  text,
  typing = false,
  speaker,
  actions,
  onDismiss,
  leaving = false,
}: SpeechBubbleProps): React.JSX.Element {
  // Текст пузыря приходит пропом (переводит хозяин); своя лишь aria «Dismiss».
  const { t: tCommon } = useTranslation('common');
  const reduceMotion = useReducedMotion() ?? false;
  const showTyping = typing && !reduceMotion;
  // Печать считаем В КОДПОИНТАХ (Array.from), не в UTF-16-единицах: эмодзи в
  // тексте — суррогатная пара, срез посередине давал бы «битый» символ.
  const chars = Array.from(text);
  // Фаза typing-индикатора: точки идут до старта печати.
  const [dotsDone, setDotsDone] = useState(false);
  // Счётчик напечатанного растёт ТОЛЬКО таймером; показываемое — производное
  // (без печати/при reduced-motion — весь текст сразу). Смена text на лету не
  // поддерживается — пересоздавайте компонент через key.
  const [typedChars, setTypedChars] = useState(0);

  useEffect(() => {
    if (!showTyping || dotsDone) return undefined;
    const timer = setTimeout(() => setDotsDone(true), TYPING_DOTS_MS);
    return () => clearTimeout(timer);
  }, [showTyping, dotsDone]);

  // Печать цепочкой setTimeout (не interval — каждый тик чистится сам и несёт
  // свою «живую» задержку).
  useEffect(() => {
    if (!showTyping || !dotsDone || typedChars >= chars.length) return undefined;
    const timer = setTimeout(() => setTypedChars((n) => n + 1), typeDelay(chars[typedChars - 1]));
    return () => clearTimeout(timer);
  }, [showTyping, dotsDone, typedChars, chars]);

  const visibleChars = showTyping ? Math.min(typedChars, chars.length) : chars.length;
  const done = visibleChars >= chars.length;
  const showDots = showTyping && !dotsDone;

  const className = [classes.bubble, leaving ? classes.leaving : ''].filter(Boolean).join(' ');

  return (
    <div className={className} role="status">
      {onDismiss && (
        <ActionIcon
          className={classes.dismiss}
          size="xs"
          variant="subtle"
          color="gray"
          onClick={onDismiss}
          aria-label={tCommon('dismiss')}
        >
          <IconX size={12} />
        </ActionIcon>
      )}
      {speaker !== undefined && (
        <Group gap={6} mb={4}>
          <ThemeIcon size={18} radius="xl" color="violet" variant="filled">
            <IconSparkles size={11} />
          </ThemeIcon>
          <Text size="xs" fw={600}>
            {speaker}
          </Text>
        </Group>
      )}
      {showDots ? (
        <span className={classes.typingDots}>
          <span />
          <span />
          <span />
        </span>
      ) : (
        <Text size="sm" className={classes.text}>
          {chars.slice(0, visibleChars).join('')}
          {showTyping && !done && <span className={classes.caret} />}
        </Text>
      )}
      {done && actions && <div className={classes.actions}>{actions}</div>}
    </div>
  );
}

export { SpeechBubble };
