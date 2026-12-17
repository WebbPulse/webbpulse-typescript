import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button, EmptyState, type EmptyStateSize } from './index';

afterEach(cleanup);

describe('EmptyState', () => {
  it('shows the message alone', () => {
    const { container } = render(<EmptyState message="No issues yet." />);
    expect(screen.getByText('No issues yet.')).toBeTruthy();
    expect(container.querySelector('.wp-empty-state-icon')).toBeNull();
    expect(container.querySelector('.wp-empty-state-action')).toBeNull();
  });

  it('shows a title, a hidden icon and a working action', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const { container } = render(
      <EmptyState
        title="Nothing here"
        message="Create the first issue."
        icon={<svg />}
        action={<Button onClick={onCreate}>New issue</Button>}
        className="extra"
      />
    );
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(
      container
        .querySelector('.wp-empty-state-icon')
        ?.getAttribute('aria-hidden')
    ).toBe('true');
    expect(container.firstElementChild?.className).toBe('wp-empty-state extra');
    await user.click(screen.getByRole('button', { name: 'New issue' }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it.each([
    [undefined, 'wp-empty-state extra'],
    ['sm', 'wp-empty-state wp-empty-state--sm extra'],
    ['md', 'wp-empty-state extra'],
    ['lg', 'wp-empty-state wp-empty-state--lg extra'],
  ] as const satisfies readonly (readonly [
    EmptyStateSize | undefined,
    string,
  ])[])(
    'draws the %s size and merges a className after it',
    (size, classes) => {
      const { container } = render(
        <EmptyState message="No issues yet." size={size} className="extra" />
      );
      expect(container.firstElementChild?.className).toBe(classes);
    }
  );
});
