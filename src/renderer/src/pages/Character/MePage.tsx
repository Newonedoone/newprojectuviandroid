import { Stack } from '@mantine/core';
import { DocEditor } from './DocEditor';

// «About Me» — визуальное отображение и редактирование USER.md (информация о
// пользователе). Файл лежит в userData/workspace/ и попадает в системный
// промпт LLM (см. lib/cognitive/config.ts → buildSystemPrompt).
function CharacterMePage(): React.JSX.Element {
  return (
    <Stack>
      <DocEditor docKey="user" />
    </Stack>
  );
}

export { CharacterMePage };
