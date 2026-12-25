import { useEffect } from 'react';
import { useMantineColorScheme } from '@mantine/core';

function NativeThemeSync(): null {
  const { colorScheme } = useMantineColorScheme();

  useEffect(() => {
    window.electronTheme.setPreference(colorScheme);
  }, [colorScheme]);

  return null;
}

export default NativeThemeSync;
