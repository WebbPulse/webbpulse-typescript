import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DateInput } from './index';

afterEach(cleanup);

/** The values a browser reports as the year 2025 is typed over 2026. */
const TYPED_YEAR = ['0002-03-15', '0020-03-15', '0202-03-15', '2025-03-15'];

/**
 * Finds the rendered date box.
 *
 * @returns The input labelled Day.
 */
const box = (): HTMLInputElement => screen.getByLabelText('Day');

describe('DateInput', () => {
  it('keeps each step of a typed date while the value lags behind', () => {
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={() => undefined}
      />
    );
    fireEvent.focus(box());

    for (const day of TYPED_YEAR) {
      fireEvent.change(box(), { target: { value: day } });
      expect(box().value).toBe(day);
    }
  });

  it('reports the day only once the year is complete', () => {
    const onValueChange = vi.fn<(day: string) => void>();
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={onValueChange}
      />
    );

    for (const day of TYPED_YEAR) {
      fireEvent.change(box(), { target: { value: day } });
    }

    expect(onValueChange.mock.calls).toEqual([['2025-03-15']]);
  });

  it('reports a cleared box', () => {
    const onValueChange = vi.fn<(day: string) => void>();
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={onValueChange}
      />
    );

    fireEvent.change(box(), { target: { value: '' } });

    expect(onValueChange.mock.calls).toEqual([['']]);
  });

  it('shows the value again once focus leaves, and passes the blur on', () => {
    const onBlur = vi.fn();
    const view = (value: string): React.JSX.Element => (
      <DateInput
        aria-label="Day"
        value={value}
        onValueChange={() => undefined}
        onBlur={onBlur}
      />
    );
    const { rerender } = render(view('2026-12-30'));
    fireEvent.change(box(), { target: { value: '0202-03-15' } });
    rerender(view('2026-12-31'));
    expect(box().value).toBe('0202-03-15');

    fireEvent.blur(box());

    expect(box().value).toBe('2026-12-31');
    expect(onBlur).toHaveBeenCalledOnce();
  });
});
