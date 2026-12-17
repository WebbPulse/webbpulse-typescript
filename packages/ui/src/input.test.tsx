import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Input, type InputSize } from './index';

afterEach(cleanup);

const SIZES: readonly (readonly [InputSize, string])[] = [
  ['sm', 'wp-input wp-input--sm extra'],
  ['md', 'wp-input extra'],
  ['lg', 'wp-input wp-input--lg extra'],
];

describe('Input', () => {
  it('renders the md size by default, with no size class', () => {
    render(<Input aria-label="Title" />);
    expect(screen.getByRole('textbox', { name: 'Title' }).className).toBe(
      'wp-input'
    );
  });

  it.each(SIZES)(
    'draws the %s size and merges a className after it',
    (size, classes) => {
      render(<Input aria-label="Title" size={size} className="extra" />);
      const input = screen.getByRole('textbox', { name: 'Title' });
      expect(input.className).toBe(classes);
      expect(input.hasAttribute('size')).toBe(false);
    }
  );
});
