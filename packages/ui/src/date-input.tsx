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
   * Called with each day entered, and with `''` when the box is cleared. A half
   * typed date, such as one with no month or the year `0202`, is not reported.
   */
  onValueChange: (day: string) => void;
}

/** What is being typed, and whether it has been passed to `onValueChange`. */
interface Draft {
  readonly day: string;
  readonly reported: boolean;
}

/** The last day with a four digit year, which stops a browser taking a fifth. */
const LAST_DAY = '9999-12-31';

/**
 * Tells whether the box holds a whole day, or nothing at all. A half typed
 * date also reads as `''`, and only the browser's `badInput` tells them apart.
 *
 * @param input - The date box.
 * @returns True when its value can be reported.
 */
const isSettled = (input: HTMLInputElement): boolean =>
  input.value === ''
    ? !input.validity.badInput
    : /^[1-9]\d{3}-/.test(input.value);

/**
 * A native date box that keeps what is typed into it until focus leaves.
 *
 * A browser reports a change for every digit of the year, and putting an older
 * value back in between resets the part being typed. So a `value` that follows
 * late, from the address or a server read, is shown only once editing ends.
 * Enter does not submit a form while the date is half typed.
 *
 * @param props - Input's props, the day and its change handler.
 * @returns The date box.
 */
export function DateInput({
  value,
  onValueChange,
  onBlur,
  onKeyDown,
  disabled,
  max = LAST_DAY,
  ...props
}: DateInputProps): React.JSX.Element {
  const [draft, setDraft] = React.useState<Draft | null>(null);
  if (disabled === true && draft !== null) setDraft(null);

  return (
    <Input
      {...props}
      type="date"
      max={max}
      disabled={disabled}
      value={draft?.day ?? value}
      onChange={(event) => {
        const day = event.target.value;
        const reported = isSettled(event.target);
        setDraft({ day, reported });
        if (reported) onValueChange(day);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (
          event.key === 'Enter' &&
          draft !== null &&
          !isSettled(event.currentTarget)
        ) {
          event.preventDefault();
        }
      }}
      onBlur={(event) => {
        const emptied = draft?.day === '' && !draft.reported;
        if (emptied && isSettled(event.currentTarget)) onValueChange('');
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
