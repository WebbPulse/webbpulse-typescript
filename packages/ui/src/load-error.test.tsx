import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LoadError, type LoadErrorVariant } from './index';

afterEach(cleanup);

describe('LoadError', () => {
  it('announces the failure as an alert and retries on click', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<LoadError message="Could not load issues." onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain(
      'Could not load issues.'
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('disables the retry while retrying', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <LoadError
        message="Could not load."
        onRetry={onRetry}
        retryLabel="Try again"
        retrying
      />
    );
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    await user.click(button);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('draws no button without a retry callback', () => {
    render(<LoadError message="Gone." />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    [undefined, 'wp-load-error extra'],
    ['banner', 'wp-load-error extra'],
    ['inline', 'wp-load-error wp-load-error--inline extra'],
  ] as const satisfies readonly (readonly [
    LoadErrorVariant | undefined,
    string,
  ])[])(
    'draws the %s style and merges a className after it',
    (variant, classes) => {
      render(
        <LoadError
          message="Could not load issues."
          variant={variant}
          className="extra"
        />
      );
      expect(screen.getByRole('alert').className).toBe(classes);
    }
  );
});
