import { Outlet } from 'react-router-dom';
import { Stack } from '@mantine/core';

function HistoryLayout(): React.JSX.Element {
  return (
    <Stack p="md" gap="md">
      <Outlet />
    </Stack>
  );
}

export { HistoryLayout };
