import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { formatCount } from './count.js';
import { Count } from './infinite-list.js';

describe('formatCount', () => {
  it('shows a lower-bound total with a plus', () => {
    expect(
      formatCount(
        {
          total: 1000,
          totalIsLowerBound: true,
          loadedCount: 50,
          hasMore: true,
        },
        'en-US'
      )
    ).toBe('1,000+');
  });

  it('shows an exact total as is', () => {
    expect(
      formatCount(
        {
          total: 1234,
          totalIsLowerBound: false,
          loadedCount: 50,
          hasMore: true,
        },
        'en-US'
      )
    ).toBe('1,234');
  });

  it('shows the loaded count with a plus when there is no total and more pages remain', () => {
    expect(
      formatCount(
        {
          total: null,
          totalIsLowerBound: false,
          loadedCount: 50,
          hasMore: true,
        },
        'en-US'
      )
    ).toBe('50+');
  });

  it('shows the plain loaded count when there is no total and the list is fully loaded', () => {
    expect(
      formatCount(
        {
          total: null,
          totalIsLowerBound: false,
          loadedCount: 1500,
          hasMore: false,
        },
        'en-US'
      )
    ).toBe('1,500');
  });

  it('ignores the lower-bound flag when there is no total', () => {
    expect(
      formatCount(
        {
          total: null,
          totalIsLowerBound: true,
          loadedCount: 7,
          hasMore: false,
        },
        'en-US'
      )
    ).toBe('7');
  });

  it('formats for the given locale', () => {
    const state = {
      total: 1234567,
      totalIsLowerBound: true,
      loadedCount: 0,
      hasMore: true,
    };
    expect(formatCount(state, 'de-DE')).toBe('1.234.567+');
    expect(formatCount(state, 'en-IN')).toBe('12,34,567+');
  });
});

describe('Count', () => {
  it('renders the formatted count as a bare text node', () => {
    const { container } = render(
      <Count
        total={2000}
        totalIsLowerBound
        loadedCount={50}
        hasMore
        locale="en-US"
      />
    );
    expect(container.innerHTML).toBe('2,000+');
  });

  it('renders the placeholder while loading', () => {
    const { container } = render(
      <Count
        total={null}
        totalIsLowerBound={false}
        loadedCount={0}
        hasMore={false}
        isLoading
        placeholder="…"
      />
    );
    expect(container.innerHTML).toBe('…');
  });

  it('renders nothing while loading without a placeholder', () => {
    const { container } = render(
      <Count
        total={null}
        totalIsLowerBound={false}
        loadedCount={0}
        hasMore={false}
        isLoading
      />
    );
    expect(container.innerHTML).toBe('');
  });
});
