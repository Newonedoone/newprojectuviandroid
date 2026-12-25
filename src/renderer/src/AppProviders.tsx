import '@mantine/core/styles.css';
import { MantineProvider } from '@mantine/core';
import NativeThemeSync from '@renderer/components/NativeThemeSync';
import { cssVariablesResolver, theme } from '@renderer/theme';

function AppProviders({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <>
      <MantineProvider
        theme={theme}
        defaultColorScheme="dark"
        cssVariablesResolver={cssVariablesResolver}
      >
        <NativeThemeSync />
        {children}
      </MantineProvider>
    </>
  );
}

export default AppProviders;
