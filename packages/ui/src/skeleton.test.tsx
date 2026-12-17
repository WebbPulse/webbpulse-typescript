import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Skeleton, SkeletonRows, type SkeletonShape } from './index';

afterEach(cleanup);

describe('Skeleton', () => {
  it('is a decorative bar hidden from assistive technology', () => {
    render(<Skeleton data-testid="bar" className="wide" />);
    const bar = screen.getByTestId('bar');
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.className).toBe('wp-skeleton wide');
  });
});

describe('SkeletonRows', () => {
  it('is a busy status named Loading with three rows by default', () => {
    render(<SkeletonRows />);
    const status = screen.getByRole('status', { name: 'Loading' });
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(status.querySelectorAll('.wp-skeleton-row')).toHaveLength(3);
  });

  it('draws the asked-for rows under a custom label', () => {
    render(<SkeletonRows count={5} label="Loading issues" />);
    const status = screen.getByRole('status', { name: 'Loading issues' });
    expect(status.querySelectorAll('.wp-skeleton-row')).toHaveLength(5);
  });

  it.each([
    [undefined, 'wp-skeleton extra'],
    ['bar', 'wp-skeleton extra'],
    ['circle', 'wp-skeleton wp-skeleton--circle extra'],
  ] as const satisfies readonly (readonly [
    SkeletonShape | undefined,
    string,
  ])[])(
    'draws the %s shape and merges a className after it',
    (shape, classes) => {
      render(<Skeleton data-testid="bar" shape={shape} className="extra" />);
      expect(screen.getByTestId('bar').className).toBe(classes);
    }
  );
});
