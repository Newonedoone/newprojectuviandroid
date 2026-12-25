import '@mantine/core/styles.css';
import '@mantine/dropzone/styles.css';
import '@mantine/dates/styles.css';
import { RouterProvider } from 'react-router-dom';
import { router } from '@renderer/router';

function App(): React.JSX.Element {
  return <RouterProvider router={router} />;
}

export default App;
