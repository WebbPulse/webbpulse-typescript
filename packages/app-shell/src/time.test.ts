import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  RelativeTime,
  formatDateTime,
  formatRelative,
  relativeDistance,
  type FormatRelativeOptions,
  type RelativeDistanceOptions,
} from './time';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * An ISO timestamp some milliseconds before the fixed now.
 *
 * @param ms - How long ago.
 * @returns The timestamp.
 */
function ago(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

const EN: FormatRelativeOptions = {
  now: NOW,
  locale: 'en-US',
  timeZone: 'UTC',
};

describe('relativeDistance', () => {
  it('reports invalid input', () => {
    expect(relativeDistance('not a date', { now: NOW })).toEqual({
      kind: 'invalid',
    });
  });

  it('counts each threshold with floor rounding by default', () => {
    expect(relativeDistance(ago(59 * SECOND), { now: NOW })).toEqual({
      kind: 'now',
    });
    expect(relativeDistance(ago(MINUTE), { now: NOW })).toEqual({
      kind: 'relative',
      value: -1,
      unit: 'minute',
    });
    expect(
      relativeDistance(ago(59 * MINUTE + 59 * SECOND), { now: NOW })
    ).toMatchObject({
      value: -59,
      unit: 'minute',
    });
    expect(relativeDistance(ago(HOUR), { now: NOW })).toMatchObject({
      value: -1,
      unit: 'hour',
    });
    expect(
      relativeDistance(ago(23 * HOUR + 59 * MINUTE), { now: NOW })
    ).toMatchObject({
      value: -23,
      unit: 'hour',
    });
    expect(relativeDistance(ago(DAY), { now: NOW })).toMatchObject({
      value: -1,
      unit: 'day',
    });
    expect(relativeDistance(ago(7 * DAY - SECOND), { now: NOW })).toMatchObject(
      {
        value: -6,
        unit: 'day',
      }
    );
    expect(relativeDistance(ago(7 * DAY), { now: NOW })).toMatchObject({
      kind: 'absolute',
    });
  });

  it('rounds to the nearest unit and moves up a unit when it rounds over', () => {
    const options: RelativeDistanceOptions = {
      now: NOW,
      rounding: 'round',
      justNowSeconds: 45,
    };
    expect(relativeDistance(ago(44 * SECOND), options)).toEqual({
      kind: 'now',
    });
    expect(relativeDistance(ago(50 * SECOND), options)).toMatchObject({
      value: -1,
      unit: 'minute',
    });
    expect(relativeDistance(ago(90 * MINUTE), options)).toMatchObject({
      value: -2,
      unit: 'hour',
    });
    expect(
      relativeDistance(ago(59 * MINUTE + 40 * SECOND), options)
    ).toMatchObject({
      value: -1,
      unit: 'hour',
    });
  });

  it('counts seconds under a lowered just-now threshold', () => {
    expect(
      relativeDistance(ago(30 * SECOND), {
        now: NOW,
        justNowSeconds: 10,
        smallestUnit: 'second',
      })
    ).toMatchObject({
      value: -30,
      unit: 'second',
    });
  });

  it('counts future timestamps as positive and honours absoluteAfterDays', () => {
    expect(
      relativeDistance(NOW + 5 * MINUTE, { now: new Date(NOW) })
    ).toMatchObject({
      value: 5,
      unit: 'minute',
    });
    expect(
      relativeDistance(ago(2 * DAY), { now: NOW, absoluteAfterDays: 1 })
    ).toMatchObject({
      kind: 'absolute',
    });
  });
});

describe('formatRelative', () => {
  it('returns invalid input as given', () => {
    expect(formatRelative('garbage', EN)).toBe('garbage');
  });

  it('words each threshold in the long style', () => {
    expect(formatRelative(ago(10 * SECOND), EN)).toBe('now');
    expect(formatRelative(ago(5 * MINUTE), EN)).toBe('5 minutes ago');
    expect(formatRelative(ago(2 * HOUR), EN)).toBe('2 hours ago');
    expect(formatRelative(ago(DAY), EN)).toBe('yesterday');
    expect(formatRelative(ago(3 * DAY), EN)).toBe('3 days ago');
    expect(formatRelative(NOW + 4 * MINUTE, EN)).toBe('in 4 minutes');
  });

  it('follows the style, numeric and locale options', () => {
    expect(formatRelative(ago(5 * MINUTE), { ...EN, style: 'narrow' })).toBe(
      '5m ago'
    );
    expect(formatRelative(ago(2 * HOUR), { ...EN, style: 'short' })).toBe(
      '2 hr. ago'
    );
    expect(
      formatRelative(ago(DAY), { ...EN, style: 'narrow', numeric: 'always' })
    ).toBe('1d ago');
    expect(formatRelative(ago(3 * DAY), { ...EN, locale: 'de' })).toBe(
      'vor 3 Tagen'
    );
  });

  it('shows an absolute date once the distance is old, with the year only when it differs', () => {
    expect(formatRelative('2026-03-05T12:00:00Z', EN)).toBe('Mar 5');
    expect(formatRelative('2025-03-05T12:00:00Z', EN)).toBe('Mar 5, 2025');
    expect(
      formatRelative('2026-03-05T12:00:00Z', {
        ...EN,
        absoluteFormat: { dateStyle: 'medium', timeStyle: 'short' },
      })
    ).toBe('Mar 5, 2026, 12:00 PM');
  });
});

describe('formatDateTime', () => {
  it('defaults to a medium date and short time', () => {
    expect(
      formatDateTime('2026-03-05T12:00:00Z', {
        locale: 'en-US',
        timeZone: 'UTC',
      })
    ).toBe('Mar 5, 2026, 12:00 PM');
  });

  it('uses the fields a caller picks', () => {
    expect(
      formatDateTime(Date.parse('2026-03-05T12:00:00Z'), {
        locale: 'en-US',
        timeZone: 'UTC',
        year: 'numeric',
        month: 'long',
      })
    ).toBe('March 2026');
  });

  it('returns invalid input as given', () => {
    expect(formatDateTime('nope')).toBe('nope');
  });
});

describe('RelativeTime without a window', () => {
  it('prerenders the wording, machine date and tooltip', () => {
    expect(typeof window).toBe('undefined');
    const html = renderToString(
      createElement(RelativeTime, {
        value: ago(5 * MINUTE),
        relative: EN,
        dateTime: { locale: 'en-US', timeZone: 'UTC' },
      })
    );
    expect(html).toBe(
      '<time dateTime="2026-06-15T11:55:00.000Z" title="Jun 15, 2026, 11:55 AM">5 minutes ago</time>'
    );
  });
});
