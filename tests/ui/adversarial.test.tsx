import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import type { JSX } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/ui/App';
import { AppErrorBoundary } from '../../src/ui/ErrorBoundary';
import { formatBuildStamp, getBuildStamp } from '../../src/ui/buildInfo';

afterEach(cleanup);

function makeThrowingComponent(thrownValue: unknown): () => JSX.Element {
  return function ThrowingChild(): JSX.Element {
    throw thrownValue;
  };
}

describe('App adversarial checks', () => {
  it('renders semantic landmarks with a single h1 inside main, footer outside main, and zero debug controls', () => {
    const { container } = render(() => <App />);

    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    const main = mains[0];
    expect(main).toBeDefined();

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    const heading = headings[0];
    expect(heading).toBeDefined();
    expect(heading?.textContent).toBe('AirlineManager');
    expect(main?.contains(heading ?? null)).toBe(true);

    const footers = screen.getAllByRole('contentinfo');
    expect(footers).toHaveLength(1);
    const footer = footers[0];
    expect(footer).toBeDefined();
    expect(main?.contains(footer ?? null)).toBe(false);

    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(container.querySelectorAll('select')).toHaveLength(0);
    expect(container.querySelectorAll('textarea')).toHaveLength(0);
    expect(container.querySelectorAll('form')).toHaveLength(0);
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });

  it('renders exact spec copy character-for-character including typographic punctuation', () => {
    const { container } = render(() => <App buildStamp="Build v0.1.0 · a1b2c3d" />);

    expect(screen.getByText('COMING SOON').textContent).toBe('COMING SOON');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirlineManager');

    const expectedSubheadline =
      'A standalone, single-player, turn-based airline simulation. Build routes, manage your fleet, and outmaneuver AI rivals\u2014directly in your browser.';
    const subheadline = screen.getByText(expectedSubheadline);
    expect(subheadline.textContent?.replace(/\s+/g, ' ').trim()).toBe(expectedSubheadline);

    const expectedStatus = 'In active development. Pre-flight systems are coming online.';
    expect(screen.getByText(expectedStatus).textContent).toBe(expectedStatus);

    const expectedFooter = 'Build v0.1.0 \u00b7 a1b2c3d';
    expect(screen.getByRole('contentinfo').textContent?.trim()).toBe(expectedFooter);

    const decorativeSvgs = container.querySelectorAll('svg');
    expect(decorativeSvgs).toHaveLength(1);
    expect(decorativeSvgs[0]?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('renders normally when wrapped inside AppErrorBoundary', () => {
    render(() => (
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    ));

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirlineManager');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('AppErrorBoundary adversarial checks', () => {
  it('catches an Error with stack trace and internal code without leaking details to DOM', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const errorWithStack = new Error('ERR_INTERNAL_500: database handle exhausted');
    errorWithStack.stack =
      'Error: ERR_INTERNAL_500: database handle exhausted\n    at secretFrame (file:///internal/engine.ts:99:13)';
    const CrashingWithError = makeThrowingComponent(errorWithStack);

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithError />
        </AppErrorBoundary>
      ));

      const main = screen.getByRole('main');
      const alert = screen.getByRole('alert');
      expect(main.contains(alert)).toBe(true);

      const expectedCopy =
        'Something went wrong while loading AirlineManager. Reload the page to try again.';
      expect(screen.getByText(expectedCopy).textContent?.trim()).toBe(expectedCopy);

      const reloadButton = screen.getByRole('button', { name: 'Reload' });
      expect(reloadButton.getAttribute('type')).toBe('button');
      expect(reloadButton.textContent?.trim()).toBe('Reload');

      const domText = container.textContent ?? '';
      const domHtml = container.innerHTML;
      for (const forbidden of [
        'ERR_INTERNAL_500',
        'database handle exhausted',
        'secretFrame',
        'internal/engine.ts',
        'Error:',
        'ThrowingChild',
      ]) {
        expect(domText).not.toContain(forbidden);
        expect(domHtml).not.toContain(forbidden);
      }

      fireEvent.click(reloadButton);
      fireEvent.click(reloadButton);
      expect(onReload).toHaveBeenCalledTimes(2);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('catches non-Error thrown strings without leaking the payload', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const CrashingWithString = makeThrowingComponent('ERR_PANIC_STRING_777: raw secret trace');

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithString />
        </AppErrorBoundary>
      ));

      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen.getByText(
          'Something went wrong while loading AirlineManager. Reload the page to try again.',
        ),
      ).toBeTruthy();

      const domText = container.textContent ?? '';
      const domHtml = container.innerHTML;
      expect(domText).not.toContain('ERR_PANIC_STRING_777');
      expect(domText).not.toContain('raw secret trace');
      expect(domHtml).not.toContain('ERR_PANIC_STRING_777');

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('catches non-Error thrown plain objects and primitives without leaking keys or values', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const CrashingWithObject = makeThrowingComponent({
      code: 'ERR_OBJ_901',
      detail: 'internal_secret_payload',
      stack: 'at hiddenStackFrame:1:1',
    });

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithObject />
        </AppErrorBoundary>
      ));

      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen.getByText(
          'Something went wrong while loading AirlineManager. Reload the page to try again.',
        ),
      ).toBeTruthy();

      const domText = container.textContent ?? '';
      const domHtml = container.innerHTML;
      for (const forbidden of [
        'ERR_OBJ_901',
        'internal_secret_payload',
        'hiddenStackFrame',
        '[object Object]',
      ]) {
        expect(domText).not.toContain(forbidden);
        expect(domHtml).not.toContain(forbidden);
      }

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

describe('buildInfo adversarial checks', () => {
  it('formats dev and 7-char lowercase hex SHAs cleanly with middle dot separator', () => {
    expect(formatBuildStamp('0.1.0', 'dev')).toBe('Build v0.1.0 \u00b7 dev');
    expect(formatBuildStamp('0.1.0', '0000000')).toBe('Build v0.1.0 \u00b7 0000000');
    expect(formatBuildStamp('0.1.0', 'abcdef1')).toBe('Build v0.1.0 \u00b7 abcdef1');
    expect(formatBuildStamp('10.20.30', 'fffffff')).toBe('Build v10.20.30 \u00b7 fffffff');
  });

  it('handles edge-case version prefixes and whitespace safely', () => {
    expect(formatBuildStamp('V2.4.6', 'dev')).toBe('Build v2.4.6 \u00b7 dev');
    expect(formatBuildStamp('v', '   ')).toBe('Build v0.0.0 \u00b7 dev');
    expect(formatBuildStamp('   ', '9a8b7c6')).toBe('Build v0.0.0 \u00b7 9a8b7c6');
  });

  it('returns the formatted injected build globals from getBuildStamp', () => {
    expect(getBuildStamp()).toBe(formatBuildStamp(__APP_VERSION__, __GIT_SHA__));
    expect(getBuildStamp()).toMatch(/^Build v\d+\.\d+\.\d+ \u00b7 ([0-9a-f]{7}|dev)$/);
  });
});
