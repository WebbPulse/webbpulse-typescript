import * as React from 'react';

import { Input, type InputProps } from './input';

/** Props for DateInput: Input's, with the value as a `YYYY-MM-DD` day. */
export interface DateInputProps extends Omit<
  InputProps,
  'type' | 'value' | 'defaultValue' | 'onChange'
> {
  /** The day shown while the box is not being edited, or `''` for none. */
  value: string;
  /**
   * Called with each day entered, and with `''` when the box is cleared. A day
   * whose year is still being typed, such as `0202-03-15`, is not reported.
   */
  onValueChange: (day: string) => void;
}

/**
 * Tells whether a native date value has all four digits of its year.
 *
 * @param day - The box's value, a `YYYY-MM-DD` day.
 * @returns True once the year no longer starts with a zero.
 */
const hasFullYear = (day: string): boolean => /^[1-9]\d{3,}-/.test(day);

/**
 * A native date box that keeps what is typed into it until focus leaves.
 *
 * A browser reports a change for every digit of the year, and putting an older
 * value back in between resets the part being typed. So a `value` that follows
 * late, from the address or a server read, is shown only once editing ends.
 *
 * @param props - Input's props, the day and its change handler.
 * @returns The date box.
 */
export function DateInput({
  value,
  onValueChange,
  onBlur,
  ...props
}: DateInputProps): React.JSX.Element {
  const [draft, setDraft] = React.useState<string | null>(null);

  return (
    <Input
      {...props}
      type="date"
      value={draft ?? value}
      onChange={(event) => {
        const day = event.target.value;
        setDraft(day);
        if (day === '' || hasFullYear(day)) onValueChange(day);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
