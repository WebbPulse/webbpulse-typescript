import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Checkbox, Switch } from '@webbpulse/ui';
import { describe, expect, it } from 'vitest';

import '@webbpulse/vitest-config/setup';

describe('the shared setup', () => {
  it('registers the jest-dom matchers on expect', () => {
    render(<p>Rendered</p>);
    expect(screen.getByText('Rendered')).toBeInTheDocument();
    expect(screen.getByText('Rendered')).toHaveTextContent('Rendered');
  });

  it('unmounts what the previous test rendered', () => {
    expect(screen.queryByText('Rendered')).not.toBeInTheDocument();
  });

  it('renders the @webbpulse/ui Switch and Checkbox inside a form', async () => {
    const user = userEvent.setup();
    render(
      <form>
        <Switch name="enabled" aria-label="Enabled" />
        <Checkbox name="agree" aria-label="Agree" />
      </form>
    );
    const toggle = screen.getByRole('switch', { name: 'Enabled' });
    const box = screen.getByRole('checkbox', { name: 'Agree' });
    await user.click(toggle);
    await user.click(box);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(box).toHaveAttribute('aria-checked', 'true');
  });
});
