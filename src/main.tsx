import '@/index.css';
import { render } from 'solid-js/web';
import { App } from '@/ui/App';
import { AppErrorBoundary } from '@/ui/ErrorBoundary';

const rootElement = document.getElementById('root');

if (rootElement !== null) {
  render(
    () => (
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    ),
    rootElement,
  );
}
