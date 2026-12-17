import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  Skeleton,
  SkeletonRegion,
  SkeletonRows,
  type SkeletonShape,
} from './index';

afterEach(cleanup);

describe('Skeleton', () => {
  it('is a decorative span hidden from assistive technology', () => {
    render(<Skeleton data-testid="bar" />);
    const bar = screen.getByTestId('bar');
    expect(bar.tagName).toBe('SPAN');
    expect(bar.getAttribute('aria-hidden')).toBe('true');
  });

  it('carries the stable class and slot for product CSS', () => {
    render(<Skeleton data-testid="bar" />);
    const bar = screen.getByTestId('bar');
    expect(bar.className).toBe('wp-skeleton');
    expect(bar.getAttribute('data-slot')).toBe('skeleton');
  });

  it('passes className and style through', () => {
    render(
      <Skeleton
        data-testid="bar"
        className="wide"
        style={{ width: '40%', height: '1rem' }}
      />
    );
    const bar = screen.getByTestId('bar');
    expect(bar.className).toBe('wp-skeleton wide');
    expect(bar.style.width).toBe('40%');
    expect(bar.style.height).toBe('1rem');
  });

  it('merges onto its child with asChild', () => {
    const ref = createRef<HTMLSpanElement>();
    render(
      <Skeleton asChild className="cell" ref={ref}>
        <div data-testid="block" className="own" />
      </Skeleton>
    );
    const block = screen.getByTestId('block');
    expect(block.tagName).toBe('DIV');
    expect(block.getAttribute('aria-hidden')).toBe('true');
    expect(block.getAttribute('data-slot')).toBe('skeleton');
    expect(block.classList.contains('wp-skeleton')).toBe(true);
    expect(block.classList.contains('cell')).toBe(true);
    expect(block.classList.contains('own')).toBe(true);
    expect(ref.current).toBe(block);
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

describe('SkeletonRegion', () => {
  it('marks the region busy with a visually hidden label', () => {
    render(
      <SkeletonRegion data-testid="region" label="Loading issues">
        <Skeleton />
      </SkeletonRegion>
    );
    const region = screen.getByTestId('region');
    expect(region.tagName).toBe('DIV');
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(region.getAttribute('data-slot')).toBe('skeleton-region');
    const label = screen.getByText('Loading issues');
    expect(label.className).toBe('wp-sr-only');
    expect(region.contains(label)).toBe(true);
    expect(region.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  });

  it('is only marked busy when no label is given', () => {
    render(<SkeletonRegion data-testid="region" />);
    const region = screen.getByTestId('region');
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(region.textContent).toBe('');
  });

  it('clears the busy state and the label once loaded', () => {
    render(
      <SkeletonRegion data-testid="region" busy={false} label="Loading issues">
        <p>Done</p>
      </SkeletonRegion>
    );
    const region = screen.getByTestId('region');
    expect(region.getAttribute('aria-busy')).toBe('false');
    expect(screen.queryByText('Loading issues')).toBeNull();
    expect(region.textContent).toBe('Done');
  });

  it('passes className and style through', () => {
    render(
      <SkeletonRegion
        data-testid="region"
        className="list"
        style={{ minHeight: '10rem' }}
      />
    );
    const region = screen.getByTestId('region');
    expect(region.className).toBe('list');
    expect(region.style.minHeight).toBe('10rem');
  });

  it('makes its child the region with asChild and appends the label inside it', () => {
    render(
      <SkeletonRegion asChild label="Loading rows">
        <ul data-testid="list">
          <li>
            <Skeleton />
          </li>
        </ul>
      </SkeletonRegion>
    );
    const list = screen.getByTestId('list');
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(list.getAttribute('data-slot')).toBe('skeleton-region');
    expect(list.querySelectorAll('li')).toHaveLength(1);
    expect(list.lastElementChild?.textContent).toBe('Loading rows');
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
});
