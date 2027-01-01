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

/**
 * Sets whether the browser says the box holds a half typed date, which jsdom
 * never does.
 *
 * @param badInput - The flag to report.
 */
const setBadInput = (badInput: boolean): void => {
  Object.defineProperty(box(), 'validity', {
    configurable: true,
    value: { badInput },
  });
};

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

  it('does not report a half typed date as cleared', () => {
    const onValueChange = vi.fn<(day: string) => void>();
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={onValueChange}
      />
    );

    setBadInput(true);
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.blur(box());

    expect(onValueChange).not.toHaveBeenCalled();
    expect(box().value).toBe('2026-12-30');
  });

  it('reports a box emptied one part at a time once focus leaves', () => {
    const onValueChange = vi.fn<(day: string) => void>();
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={onValueChange}
      />
    );

    setBadInput(true);
    fireEvent.change(box(), { target: { value: '' } });
    setBadInput(false);
    fireEvent.blur(box());

    expect(onValueChange.mock.calls).toEqual([['']]);
  });

  it('drops what was typed when the box is disabled', () => {
    const view = (value: string, disabled: boolean): React.JSX.Element => (
      <DateInput
        aria-label="Day"
        value={value}
        disabled={disabled}
        onValueChange={() => undefined}
      />
    );
    const { rerender } = render(view('2026-12-30', false));
    fireEvent.change(box(), { target: { value: '0202-03-15' } });

    rerender(view('2026-12-31', true));
    expect(box().value).toBe('2026-12-31');

    rerender(view('2027-01-01', false));
    expect(box().value).toBe('2027-01-01');
  });

  it('holds Enter back only while the year is half typed', () => {
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={() => undefined}
      />
    );

    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(true);
    fireEvent.change(box(), { target: { value: '0020-03-15' } });
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(false);
    fireEvent.change(box(), { target: { value: '2025-03-15' } });
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(true);
  });

  it('does not report a year of five digits, and caps the box at four', () => {
    const onValueChange = vi.fn<(day: string) => void>();
    render(
      <DateInput
        aria-label="Day"
        value="2026-12-30"
        onValueChange={onValueChange}
      />
    );

    expect(box().max).toBe('9999-12-31');
    fireEvent.change(box(), { target: { value: '20255-03-15' } });

    expect(onValueChange).not.toHaveBeenCalled();
  });
});
