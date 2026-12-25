import { Outlet } from 'react-router-dom';
import { Stack } from '@mantine/core';

// Шелл раздела Skills: вложенные маршруты — список (табы
// Added/Explore), создание (/skills/new) и редактирование (/skills/:skillId/edit).
// Сам layout только даёт отступы и Outlet (образец HistoryLayout).

function SkillsLayout(): React.JSX.Element {
  return (
    <Stack p="md" gap="md">
      <Outlet />
    </Stack>
  );
}

export { SkillsLayout };
