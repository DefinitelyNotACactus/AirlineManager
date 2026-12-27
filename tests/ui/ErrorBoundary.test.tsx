import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import type { JSX } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../../src/ui/ErrorBoundary';

afterEach(cleanup);

function CrashingChild(): JSX.Element {
  throw new Error('ERR_INTERNAL_500: secret stack frame details');
}

describe('AppErrorBoundary', () => {
  it('renders children normally when no render error occurs', () => {
    render(() => (
      <AppErrorBoundary>
        <p>Systems nominal</p>
      </AppErrorBoundary>
    ));

    expect(screen.getByText('Systems nominal')).toBeTruthy();
  });

  it('renders calm fallback copy and Reload button without leaking error details', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingChild />
        </AppErrorBoundary>
      ));

      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain(
        'Something went wrong while loading AirlineManager. Reload the page to try again.',
      );

      const fullText = container.textContent ?? '';
      expect(fullText).not.toContain('ERR_INTERNAL_500');
      expect(fullText).not.toContain('secret stack frame details');
      expect(fullText).not.toContain('Error:');
      expect(fullText).not.toContain('CrashingChild');

      const reloadButton = screen.getByRole('button', { name: 'Reload' });
      fireEvent.click(reloadButton);
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
