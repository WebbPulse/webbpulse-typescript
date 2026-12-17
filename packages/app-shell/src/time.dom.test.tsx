import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RelativeTime, useNow } from './time';

const START = Date.parse('2026-06-15T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useNow', () => {
  it('advances every interval and shares one timer per interval', () => {
    const first = renderHook(() => useNow(1000));
    const second = renderHook(() => useNow(1000));
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(first.result.current).toBe(START + 1000);
    expect(second.result.current).toBe(START + 1000);
  });

  it('stops its timer after the last reader unmounts', () => {
    const first = renderHook(() => useNow(2000));
    const second = renderHook(() => useNow(2000));
    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs no timer while disabled', () => {
    const { result } = renderHook(() => useNow(3000, { enabled: false }));
    expect(vi.getTimerCount()).toBe(0);
    const before = result.current;
    act(() => {
      vi.advanceTimersByTime(9000);
    });
    expect(result.current).toBe(before);
  });

  it('catches up when the tab is shown again', () => {
    const { result } = renderHook(() => useNow(60_000));
    vi.setSystemTime(START + 45_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(START + 45_000);
  });
});

describe('RelativeTime', () => {
  it('keeps its wording current as the clock ticks', () => {
    render(
      <RelativeTime
        value={new Date(START - 4 * 60_000)}
        intervalMs={60_000}
        relative={{ locale: 'en-US' }}
        className="stamp"
      />
    );
    const element = screen.getByText('4 minutes ago');
    expect(element.tagName).toBe('TIME');
    expect(element.className).toBe('stamp');
    expect(element.getAttribute('datetime')).toBe('2026-06-15T11:56:00.000Z');

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(element.textContent).toBe('5 minutes ago');
  });

  it('renders invalid input as given without a machine date', () => {
    render(<RelativeTime value="garbage" relative={{ now: START }} />);
    const element = screen.getByText('garbage');
    expect(element.hasAttribute('datetime')).toBe(false);
    expect(element.getAttribute('title')).toBe('garbage');
  });
});
