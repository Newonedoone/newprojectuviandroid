import { Container } from '@mantine/core';

function UiContainer({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Container size="auto" miw={720} mx="auto" px="0">
      {children}
    </Container>
  );
}

export default UiContainer;
