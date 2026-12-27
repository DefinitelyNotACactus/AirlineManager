import { cleanup, render, screen } from '@solidjs/testing-library';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { getBuildStamp } from '../../src/ui/buildInfo';

afterEach(cleanup);

describe('App', () => {
  it('renders the semantic Coming Soon landing page copy and build stamp', () => {
    const { container } = render(() => <App />);

    const main = screen.getByRole('main');
    expect(main).toBeTruthy();

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('AirlineManager');

    expect(screen.getByText('COMING SOON')).toBeTruthy();
    expect(
      screen.getByText(
        'A standalone, single-player, turn-based airline simulation. Build routes, manage your fleet, and outmaneuver AI rivals—directly in your browser.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('In active development. Pre-flight systems are coming online.'),
    ).toBeTruthy();

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent).toContain(getBuildStamp());
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('renders a custom build stamp when provided', () => {
    render(() => <App buildStamp="Build v0.1.0 · a1b2c3d" />);

    expect(screen.getByText('Build v0.1.0 · a1b2c3d')).toBeTruthy();
  });
});
