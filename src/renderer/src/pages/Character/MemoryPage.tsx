import { Stack } from '@mantine/core';
import { DocEditor } from './DocEditor';

// «Memory» — просмотр и правка MEMORY.md (долговременная память агента).
// В отличие от AGENTS.md/USER.md этот файл дописывает и сам агент (инструменты
// remember/recall), но пользователь тоже видит его и может отредактировать. В
// системный промпт память НЕ попадает — агент подтягивает её только по recall.
function CharacterMemoryPage(): React.JSX.Element {
  return (
    <Stack>
      <DocEditor docKey="memory" />
    </Stack>
  );
}

export { CharacterMemoryPage };
