/**
 * Relative and absolute timestamps on `Intl`, a shared clock that keeps them
 * current, and a `<time>` element that renders both.
 *
 * Every formatter takes an injectable `now`, `locale` and `timeZone`, so a
 * test pins the output.
 *
 * @packageDocumentation
 */

import { useCallback, useSyncExternalStore, type ReactElement } from 'react';

/** A timestamp: an ISO string, epoch milliseconds or a `Date`. */
export type TimeInput = string | number | Date;

/** The units a relative distance is counted in. */
export type RelativeUnit = 'second' | 'minute' | 'hour' | 'day';

/** How far a timestamp is from now, before any wording is chosen. */
export type RelativeDistance =
  | { kind: 'invalid' }
  | { kind: 'now' }
  | { kind: 'relative'; value: number; unit: RelativeUnit }
  | { kind: 'absolute'; date: Date };

/** Where the relative thresholds fall and how counts are rounded. */
export interface RelativeDistanceOptions {
  /** The current time, as epoch milliseconds or a `Date`. Defaults to `Date.now()`. */
  now?: number | Date;
  /** Distances under this many seconds, either way, are `now`. Defaults to 60. */
  justNowSeconds?: number;
  /** Distances of this many days or more are absolute. Defaults to 7. */
  absoluteAfterDays?: number;
  /** How a count is rounded to whole units. Defaults to `floor`. */
  rounding?: 'floor' | 'round';
  /**
   * The smallest unit a distance past `justNowSeconds` is counted in.
   * Defaults to `minute`, so a distance under a minute reads as one minute.
   */
  smallestUnit?: 'second' | 'minute';
}

/** How {@link formatRelative} words a distance. */
export interface FormatRelativeOptions extends RelativeDistanceOptions {
  /** The `Intl.RelativeTimeFormat` style. Defaults to `long`. */
  style?: Intl.RelativeTimeFormatStyle;
  /**
   * The `Intl.RelativeTimeFormat` numeric option. `auto` allows words such as
   * `yesterday`. Defaults to `auto`.
   */
  numeric?: Intl.RelativeTimeFormatNumeric;
  /** The locale. Defaults to the runtime's. */
  locale?: string;
  /** The time zone absolute dates are shown in. Defaults to the runtime's. */
  timeZone?: string;
  /**
   * How an absolute date is shown. Defaults to the short month and day, with
   * the year only when it is not the current one.
   */
  absoluteFormat?: Intl.DateTimeFormatOptions;
}

/** How {@link formatDateTime} shows a timestamp. */
export interface FormatDateTimeOptions extends Intl.DateTimeFormatOptions {
  /** The locale. Defaults to the runtime's. */
  locale?: string;
}

/** The units a distance steps through, each with its length in seconds. */
const STEPS: readonly { unit: RelativeUnit; seconds: number; next: number }[] =
  [
    { unit: 'second', seconds: 1, next: 60 },
    { unit: 'minute', seconds: 60, next: 60 },
    { unit: 'hour', seconds: 3600, next: 24 },
    { unit: 'day', seconds: 86400, next: Number.POSITIVE_INFINITY },
  ];

/** The absolute format used when a caller names none and the year matches. */
const SAME_YEAR_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
};

/** The options that choose which fields a date shows. */
const FIELD_OPTIONS: ReadonlySet<string> = new Set([
  'dateStyle',
  'timeStyle',
  'weekday',
  'era',
  'year',
  'month',
  'day',
  'dayPeriod',
  'hour',
  'minute',
  'second',
  'fractionalSecondDigits',
  'timeZoneName',
]);

/** The default for {@link formatDateTime}. */
const DATE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  dateStyle: 'medium',
  timeStyle: 'short',
};

/**
 * Parses a timestamp.
 *
 * @param value - The timestamp.
 * @returns The date, or null when it does not parse.
 */
function parseTime(value: TimeInput): Date | null {
  const date =
    value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reads epoch milliseconds from a `now` option.
 *
 * @param now - The option.
 * @returns Its milliseconds, or the current time when omitted.
 */
function nowMs(now: number | Date | undefined): number {
  if (now === undefined) return Date.now();
  return now instanceof Date ? now.getTime() : now;
}

/**
 * The calendar year of a date in a time zone.
 *
 * @param date - The date.
 * @param timeZone - The zone, or the runtime's.
 * @returns The year as written in that zone.
 */
function yearIn(date: Date, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(
    date
  );
}

/**
 * Measures how far a timestamp is from now, in the largest whole unit under
 * the next, without choosing any wording. Use it to keep product copy while
 * sharing the thresholds.
 *
 * @param value - The timestamp.
 * @param options - `now`, the thresholds and the rounding.
 * @returns `invalid`, `now`, a signed count of a unit (negative in the past),
 *   or `absolute` once the distance reaches `absoluteAfterDays`.
 */
export function relativeDistance(
  value: TimeInput,
  options: RelativeDistanceOptions = {}
): RelativeDistance {
  const date = parseTime(value);
  if (date === null) return { kind: 'invalid' };
  const elapsedSeconds = (date.getTime() - nowMs(options.now)) / 1000;
  const sign = elapsedSeconds < 0 ? -1 : 1;
  const seconds = Math.abs(elapsedSeconds);
  if (seconds < (options.justNowSeconds ?? 60)) return { kind: 'now' };
  if (seconds >= (options.absoluteAfterDays ?? 7) * 86400) {
    return { kind: 'absolute', date };
  }
  const round = options.rounding === 'round' ? Math.round : Math.floor;
  const smallest = options.smallestUnit ?? 'minute';
  const steps = smallest === 'second' ? STEPS : STEPS.slice(1);
  for (const step of steps) {
    const count = round(seconds / step.seconds);
    if (count < step.next) {
      return {
        kind: 'relative',
        value: sign * Math.max(1, count),
        unit: step.unit,
      };
    }
  }
  return { kind: 'absolute', date };
}

/**
 * Shows a timestamp as a local date and time with `Intl.DateTimeFormat`.
 *
 * @param value - The timestamp.
 * @param options - `locale` and any `Intl.DateTimeFormat` options. Without
 *   any option that picks fields, a medium date and a short time.
 * @returns The formatted date, or the value as given when it does not parse.
 */
export function formatDateTime(
  value: TimeInput,
  options: FormatDateTimeOptions = {}
): string {
  const date = parseTime(value);
  if (date === null) return String(value);
  const { locale, ...format } = options;
  const hasFields = Object.keys(format).some((key) => FIELD_OPTIONS.has(key));
  return new Intl.DateTimeFormat(
    locale,
    hasFields ? format : { ...DATE_TIME_FORMAT, ...format }
  ).format(date);
}

/**
 * Words how far a timestamp is from now with `Intl.RelativeTimeFormat`, such
 * as `5 minutes ago` or `in 2 hours`, falling back to an absolute date once
 * it is `absoluteAfterDays` away.
 *
 * @param value - The timestamp.
 * @param options - `now`, thresholds, rounding, style, locale and time zone.
 * @returns The wording, or the value as given when it does not parse.
 */
export function formatRelative(
  value: TimeInput,
  options: FormatRelativeOptions = {}
): string {
  const distance = relativeDistance(value, options);
  const { locale, timeZone } = options;
  switch (distance.kind) {
    case 'invalid':
      return String(value);
    case 'now':
      return new Intl.RelativeTimeFormat(locale, {
        style: options.style ?? 'long',
        numeric: 'auto',
      }).format(0, 'second');
    case 'relative':
      return new Intl.RelativeTimeFormat(locale, {
        style: options.style ?? 'long',
        numeric: options.numeric ?? 'auto',
      }).format(distance.value, distance.unit);
    case 'absolute': {
      const sameYear =
        yearIn(distance.date, timeZone) ===
        yearIn(new Date(nowMs(options.now)), timeZone);
      const format =
        options.absoluteFormat ??
        (sameYear
          ? SAME_YEAR_FORMAT
          : { ...SAME_YEAR_FORMAT, year: 'numeric' });
      return new Intl.DateTimeFormat(locale, { ...format, timeZone }).format(
        distance.date
      );
    }
  }
}

/** One interval's shared clock. */
interface Clock {
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | undefined;
}

/** The clock for each interval in use. */
const clocks = new Map<number, Clock>();

/**
 * The shared clock for an interval, created on first use.
 *
 * @param intervalMs - The tick interval.
 * @returns The clock.
 */
function clockFor(intervalMs: number): Clock {
  let clock = clocks.get(intervalMs);
  if (clock === undefined) {
    clock = { now: Date.now(), listeners: new Set(), timer: undefined };
    clocks.set(intervalMs, clock);
  }
  return clock;
}

/**
 * Advances a clock to the current time and tells every reader.
 *
 * @param clock - The clock.
 */
function tick(clock: Clock): void {
  clock.now = Date.now();
  for (const listener of [...clock.listeners]) listener();
}

/**
 * Catches every running clock up when the tab is shown again, since a hidden
 * tab throttles its timers.
 */
function onVisible(): void {
  if (document.visibilityState !== 'visible') return;
  for (const clock of clocks.values()) {
    if (clock.timer !== undefined) tick(clock);
  }
}

/** How many clocks are running, so the visibility listener is shared. */
let running = 0;

/**
 * Subscribes a reader to an interval's clock, starting its timer for the
 * first reader and stopping it after the last, so an idle page runs none.
 *
 * @param intervalMs - The tick interval.
 * @param listener - Called on every tick.
 * @returns A function that unsubscribes.
 */
function subscribeClock(intervalMs: number, listener: () => void): () => void {
  const clock = clockFor(intervalMs);
  clock.listeners.add(listener);
  if (clock.timer === undefined) {
    clock.now = Date.now();
    clock.timer = setInterval(() => {
      tick(clock);
    }, intervalMs);
    if (running === 0) document.addEventListener('visibilitychange', onVisible);
    running += 1;
  }
  return () => {
    clock.listeners.delete(listener);
    if (clock.listeners.size === 0 && clock.timer !== undefined) {
      clearInterval(clock.timer);
      clock.timer = undefined;
      running -= 1;
      if (running === 0)
        document.removeEventListener('visibilitychange', onVisible);
    }
  };
}

/** Options for {@link useNow}. */
export interface UseNowOptions {
  /** Whether the clock ticks. A stopped clock re-renders nothing. Defaults to true. */
  enabled?: boolean;
}

/**
 * The current time in epoch milliseconds, re-rendering the caller every
 * `intervalMs`. Every caller with the same interval shares one timer, the
 * timer runs only while something reads it, and a tab shown again catches up
 * at once.
 *
 * @param intervalMs - How often the time advances.
 * @param options - `enabled`, to stop ticking while nothing is moving.
 * @returns The clock's current reading.
 */
export function useNow(
  intervalMs: number,
  options: UseNowOptions = {}
): number {
  const enabled = options.enabled ?? true;
  const clock = clockFor(intervalMs);
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled ? subscribeClock(intervalMs, listener) : () => undefined,
    [enabled, intervalMs]
  );
  const read = (): number => clock.now;
  return useSyncExternalStore(subscribe, read, read);
}

/** Props for {@link RelativeTime}. */
export interface RelativeTimeProps {
  /** The timestamp to describe. */
  value: TimeInput;
  /** How the visible text is worded. A fixed `now` here stops the clock. */
  relative?: FormatRelativeOptions;
  /** How the tooltip and accessible label show the full date. */
  dateTime?: FormatDateTimeOptions;
  /** How often the text is recomputed. Defaults to 30 seconds. */
  intervalMs?: number;
  /** The class on the `<time>` element. */
  className?: string;
}

/**
 * A `<time>` element reading `5 minutes ago`, with the full date and time as
 * its title, kept current by the shared clock.
 *
 * @param props - The timestamp and how it is shown.
 * @returns The element.
 */
export function RelativeTime({
  value,
  relative = {},
  dateTime = {},
  intervalMs = 30_000,
  className,
}: RelativeTimeProps): ReactElement {
  const ticking = useNow(intervalMs, { enabled: relative.now === undefined });
  const date = parseTime(value);
  return (
    <time
      dateTime={date === null ? undefined : date.toISOString()}
      title={formatDateTime(value, dateTime)}
      className={className}
    >
      {formatRelative(value, { now: ticking, ...relative })}
    </time>
  );
}
