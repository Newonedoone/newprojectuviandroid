import { Stack } from '@mantine/core';
import { DocEditor } from './DocEditor';

// Таб «Personality» (ru «Характер») — визуальное отображение и редактирование
// AGENTS.md (личность/правила агента). Имя файла — отраслевая конвенция и с
// ярлыком таба намеренно не совпадает: файл смотрит наружу (экосистема, сам
// агент), ярлык — на пользователя. Файл лежит в userData/workspace/ и попадает
// в системный промпт LLM (см. main/agent/config.ts → buildSystemPrompt).
function CharacterMyAgentPage(): React.JSX.Element {
  return (
    <Stack>
      <DocEditor docKey="agent" />
    </Stack>
  );
}

export { CharacterMyAgentPage };
