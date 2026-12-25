import '@mantine/core/styles.css';
import { useEffect, useState } from 'react';
import {
  MantineProvider,
  Badge,
  Button,
  Code,
  Group,
  ScrollArea,
  Stack,
  Text,
  Box,
} from '@mantine/core';
import { IconCheck, IconShieldCheck, IconX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { cssVariablesResolver, theme } from '@renderer/theme';
import { WindowTitleBar } from '@renderer/components/WindowTitleBar';

// Окно подтверждения вызова инструмента (renderer ветка ?mode=approval). Отдельное
// окно, которым управляет main (src/main/ipc/approval.ts): центрированное, поверх
// всего, видно и в режиме компаньона (когда Home свёрнут). Заменяет прежнюю инлайн-
// модалку — единый путь подтверждения для обычного режима и компаньона.
//
// Запрос тянем на старте (getRequest) и слушаем смену головы очереди (onRequest);
// решение шлём через decide — main резолвит ожидающий execute и сам закрывает окно,
// когда очередь опустеет. Закрытие окна крестиком main трактует как Deny.
//
// Тексты — i18n-неймспейс `approval`: инициализация i18n живёт в общем
// бутстрапе main.tsx, поэтому переводы доступны и этой ветке без AppProviders; окно
// создаётся по требованию и потому всегда читает актуальный язык из store.

type ApprovalRequest = Awaited<ReturnType<typeof window.electronApproval.getRequest>>;
type ApprovalDecision = Parameters<typeof window.electronApproval.decide>[1];

// Цвет бейджа по тиру риска — визуальная честность про опасность действия.
const RISK_COLOR: Record<string, string> = {
  safe: 'teal',
  sensitive: 'yellow',
  dangerous: 'red',
};

function ApprovalContent(): React.JSX.Element | null {
  const { t } = useTranslation('approval');
  const [request, setRequest] = useState<ApprovalRequest>(null);

  useEffect(() => {
    let mounted = true;
    void window.electronApproval.getRequest().then((r) => {
      if (mounted) setRequest(r);
    });
    const off = window.electronApproval.onRequest((r) => setRequest(r));
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const decide = (decision: ApprovalDecision): void => {
    if (request) window.electronApproval.decide(request.id, decision);
  };

  // Нет запроса (загрузка/закрытие) — пустой фон, окно вот-вот закроется.
  if (!request) {
    return <Box style={{ flex: 1, minHeight: 0 }} bg="var(--mantine-color-body)" />;
  }

  // Известные тиры риска показываем переводом; незнакомое значение — как есть.
  const risk = request.risk;
  const riskLabel =
    risk === 'safe' || risk === 'sensitive' || risk === 'dangerous' ? t(`risk.${risk}`) : risk;

  return (
    <Box style={{ flex: 1, minHeight: 0 }} bg="var(--mantine-color-body)" p="md">
      <Stack gap="md" h="100%">
        <Group gap="xs">
          <Text fw={600}>{request.label || request.name}</Text>
          <Badge color={RISK_COLOR[request.risk] ?? 'gray'} variant="light" size="sm">
            {riskLabel}
          </Badge>
        </Group>

        <Stack gap={4} style={{ flex: 1, minHeight: 0 }}>
          <Text size="sm" c="dimmed">
            {t('toolLabel')} <Code>{request.name}</Code>
          </Text>
          <ScrollArea style={{ flex: 1 }}>
            <ArgsView args={request.args} />
          </ScrollArea>
        </Stack>

        <Group justify="space-between">
          <Button
            variant="subtle"
            color="red"
            leftSection={<IconX size={16} />}
            onClick={() => decide('deny')}
          >
            {t('deny')}
          </Button>
          <Group gap="xs">
            <Button
              variant="default"
              leftSection={<IconShieldCheck size={16} />}
              onClick={() => decide('allow-always')}
            >
              {t('allowAlways')}
            </Button>
            <Button leftSection={<IconCheck size={16} />} onClick={() => decide('allow')}>
              {t('allow')}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------- аргументы
// Аргументы показываются ПО ПОЛЯМ: одним JSON-блоком многострочный текст
// (content у write_file, old_text/new_text у edit_file, текст сообщения у MCP-тула)
// сливался в строку с \n и не читался. Правила — по ТИПУ значения, а не по имени
// инструмента, поэтому любой, в том числе пользовательский MCP-тул, рисуется так же:
//   - короткое значение (строка без переносов, число, да/нет, null) — строкой «ключ значение»;
//   - многострочный текст — блоком с настоящими переносами;
//   - вложенный объект/массив — JSON-блоком этого поля (глубже не раскладываем);
//   - аргументы не объект — целиком JSON-блоком, как раньше; пустой объект — ничего.
// Окно — граница доверия: в «сырой» строке можно спрятать текст невидимыми символами,
// которые JSON-вид раньше экранировал. Поэтому управляющие символы (кроме переноса строки
// и табуляции) и символы смены направления текста (bidi) показываем видимыми кодами.
// Содержимое не сокращаем и пустые строки не схлопываем: подтверждают то, что видно.

// Управляющие C0/DEL (кроме \t и \n) + bidi-встраивания/переопределения/изоляты.
// eslint-disable-next-line no-control-regex
const HIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

/** Показать невидимые символы кодами `\uXXXX`; переносы CRLF сводятся к \n. */
function visible(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .replace(
      HIDDEN_CHARS,
      (c) => `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
    );
}

/** Значение целиком JSON-ом (на случай несериализуемого — строкой). */
function toJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Значению нужен отдельный блок (многострочный текст или вложенная структура)? */
function isBlockValue(value: unknown): boolean {
  if (typeof value === 'string') return /[\r\n]/.test(value);
  return value !== null && typeof value === 'object';
}

const WRAP_STYLE = { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } as const;

function ArgField({ name, value }: { name: string; value: unknown }): React.JSX.Element {
  const label = visible(name);
  if (isBlockValue(value)) {
    return (
      <Stack gap={2}>
        <Text size="xs" c="dimmed" ff="monospace" style={WRAP_STYLE}>
          {label}
        </Text>
        <Code block style={WRAP_STYLE}>
          {visible(typeof value === 'string' ? value : toJson(value))}
        </Code>
      </Stack>
    );
  }
  // Пустая строка — кавычками, иначе поле выглядело бы пропавшим.
  const text = typeof value === 'string' ? (value === '' ? '""' : visible(value)) : String(value);
  return (
    <Text size="xs" ff="monospace" style={WRAP_STYLE}>
      <Text span inherit c="dimmed">
        {label}
      </Text>
      {'  '}
      {text}
    </Text>
  );
}

function ArgsView({ args }: { args: unknown }): React.JSX.Element | null {
  if (args == null) return null;
  if (typeof args !== 'object' || Array.isArray(args)) {
    return (
      <Code block style={WRAP_STYLE}>
        {visible(typeof args === 'string' ? args : toJson(args))}
      </Code>
    );
  }
  const entries = Object.entries(args);
  if (entries.length === 0) return null;
  return (
    <Stack gap="xs">
      {/* Ключ React — индекс: имена полей приходят от модели/сервера и не обязаны быть удобными */}
      {entries.map(([name, value], i) => (
        <ArgField key={i} name={name} value={value} />
      ))}
    </Stack>
  );
}

// Самодостаточная точка входа окна: свой MantineProvider (без NativeThemeSync — окно
// тему не меняет; цветовую схему Mantine берёт из общего localStorage).
function ApprovalPage(): React.JSX.Element {
  const { t } = useTranslation('layout');
  return (
    <MantineProvider
      theme={theme}
      defaultColorScheme="dark"
      cssVariablesResolver={cssVariablesResolver}
    >
      <Stack h="100vh" gap={0}>
        <WindowTitleBar title={t('appName')} />
        <ApprovalContent />
      </Stack>
    </MantineProvider>
  );
}

export { ApprovalPage };
