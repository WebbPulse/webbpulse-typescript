import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button, Tooltip, type TooltipVariant } from './index';

afterEach(cleanup);

describe('Tooltip', () => {
  it('opens when its control gains keyboard focus and closes on Escape', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip text="Copy link">
        <Button size="icon" aria-label="Copy">
          C
        </Button>
      </Tooltip>
    );
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.tab();
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toBe('Copy link');
    const control = screen.getByRole('button', { name: 'Copy' });
    expect(control.getAttribute('aria-describedby')).toBe(tooltip.id);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('opens on hover and closes on Escape', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip text="Settings" delayDuration={0} side="bottom">
        <Button>Gear</Button>
      </Tooltip>
    );
    await user.hover(screen.getByRole('button', { name: 'Gear' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Settings');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('follows a controlled open prop and reports changes', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Tooltip text="Pinned" open onOpenChange={onOpenChange}>
        <Button>Pin</Button>
      </Tooltip>
    );
    expect(screen.getByRole('tooltip').textContent).toBe('Pinned');
    screen.getByRole('button', { name: 'Pin' }).focus();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('tooltip')).toBeDefined();
  });

  it('starts open with defaultOpen', () => {
    render(
      <Tooltip text="Hello" defaultOpen>
        <Button>Hi</Button>
      </Tooltip>
    );
    expect(screen.getByRole('tooltip').textContent).toBe('Hello');
  });

  it('merges a className onto the bubble after its own', () => {
    render(
      <Tooltip text="Hello" defaultOpen className="extra">
        <Button>Hi</Button>
      </Tooltip>
    );
    const bubble = document.querySelector('.wp-tooltip');
    expect(bubble?.className).toContain('wp-tooltip extra');
  });

  it.each([
    [undefined, 'wp-tooltip extra'],
    ['inverted', 'wp-tooltip extra'],
    ['surface', 'wp-tooltip wp-tooltip--surface extra'],
  ] as const satisfies readonly (readonly [
    TooltipVariant | undefined,
    string,
  ])[])(
    'draws the %s style on the bubble and merges a className after it',
    (variant, classes) => {
      render(
        <Tooltip text="Hello" defaultOpen variant={variant} className="extra">
          <Button>Hi</Button>
        </Tooltip>
      );
      expect(document.querySelector('.wp-tooltip')?.className).toContain(
        classes
      );
    }
  );
});
