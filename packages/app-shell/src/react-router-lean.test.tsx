import { act, cleanup, render, screen } from '@testing-library/react';
import type { ErrorInfo, ReactNode } from 'react';
import { Link, MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LeanRouteErrorBoundary,
  summarizeRouteError,
  type LeanRouteErrorBoundaryProps,
  type RouteErrorFallbackProps,
} from './react-router-lean';

type ExtraProps = Omit<LeanRouteErrorBoundaryProps, 'fallback' | 'children'>;

const chunkError = (): TypeError =>
  new TypeError(
    'Failed to fetch dynamically imported module: /assets/Page-abc.js'
  );

/**
 * Throws the given error while `throwing.current` is true.
 *
 * @param props - The error and the switch.
 * @returns The page text once the switch is off.
 */
function Thrower(props: {
  error: unknown;
  throwing: { current: boolean };
}): string {
  if (props.throwing.current) throw props.error;
  return 'page';
}

/**
 * Draws what the fallback was handed and a retry button.
 *
 * @param props - The fallback props.
 * @returns The fallback markup.
 */
function Probe(props: RouteErrorFallbackProps): ReactNode {
  const message = props.error instanceof Error ? props.error.message : '';
  return (
    <div>
      <p>
        {props.kind}: {message} reloading={String(props.reloading)}
      </p>
      <button type="button" onClick={props.retry}>
        again
      </button>
    </div>
  );
}

/**
 * Renders two routes inside the lean boundary, the first throwing while the
 * switch is on.
 *
 * @param error - What the first route throws.
 * @param throwing - The switch.
 * @param props - Extra boundary props.
 * @returns A function that re-renders with new boundary props.
 */
function renderLean(
  error: unknown,
  throwing: { current: boolean },
  props: ExtraProps = {}
): (next: ExtraProps) => void {
  /**
   * Builds the tree for the given boundary props.
   *
   * @param boundaryProps - The boundary props.
   * @returns The router tree.
   */
  const tree = (boundaryProps: ExtraProps): ReactNode => (
    <MemoryRouter initialEntries={['/broken']}>
      <Link to="/other">other</Link>
      <Routes>
        <Route
          element={
            <LeanRouteErrorBoundary
              {...boundaryProps}
              fallback={(fallbackProps) => <Probe {...fallbackProps} />}
            >
              <Outlet />
            </LeanRouteErrorBoundary>
          }
        >
          <Route
            path="/broken"
            element={<Thrower error={error} throwing={throwing} />}
          />
          <Route path="/other" element={<p>other page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  const { rerender } = render(tree(props));
  return (next) => {
    rerender(tree(next));
  };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LeanRouteErrorBoundary', () => {
  it('draws only the product fallback, reports the error, and resets on navigation', () => {
    const onError = vi.fn<(error: unknown, info: ErrorInfo) => void>();
    const error = new Error('boom');
    renderLean(error, { current: true }, { onError });
    expect(screen.getByText('error: boom reloading=false')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(onError).toHaveBeenCalledWith(error, expect.anything());
    act(() => {
      screen.getByText('other').click();
    });
    expect(screen.getByText('other page')).toBeTruthy();
  });

  it('reloads once for a chunk error and draws the reload screen', () => {
    const recoverChunk = vi.fn(() => true);
    renderLean(
      chunkError(),
      { current: true },
      { recoverChunk, reloadingFallback: <p>updating</p> }
    );
    expect(screen.getByText('updating')).toBeTruthy();
    expect(screen.queryByText(/reloading=/)).toBeNull();
    expect(recoverChunk).toHaveBeenCalledTimes(1);
  });

  it('takes the reload screen as a render prop', () => {
    renderLean(
      chunkError(),
      { current: true },
      {
        recoverChunk: () => true,
        reloadingFallback: () => <p>updating from a function</p>,
      }
    );
    expect(screen.getByText('updating from a function')).toBeTruthy();
  });

  it('hands the fallback the reloading state when no reload screen is given', () => {
    renderLean(chunkError(), { current: true }, { recoverChunk: () => true });
    expect(screen.getByText(/^chunk: .* reloading=true$/)).toBeTruthy();
  });

  it('shows the fallback when chunk recovery declines to reload', () => {
    renderLean(
      chunkError(),
      { current: true },
      { recoverChunk: () => false, reloadingFallback: <p>updating</p> }
    );
    expect(screen.getByText(/^chunk: .* reloading=false$/)).toBeTruthy();
    expect(screen.queryByText('updating')).toBeNull();
  });

  it('renders again on retry, and resets on an explicit reset key', () => {
    const throwing = { current: true };
    const rerender = renderLean(new Error('boom'), throwing, {
      resetKey: 'a',
    });
    throwing.current = false;
    act(() => {
      screen.getByRole('button', { name: 'again' }).click();
    });
    expect(screen.getByText('page')).toBeTruthy();

    throwing.current = true;
    rerender({ resetKey: 'b' });
    expect(screen.getByText('error: boom reloading=false')).toBeTruthy();
    throwing.current = false;
    rerender({ resetKey: 'c' });
    expect(screen.getByText('page')).toBeTruthy();
  });
});

describe('summarizeRouteError from the lean entry', () => {
  it('keeps only the kind of a thrown value', () => {
    expect(summarizeRouteError(chunkError())).toEqual({
      kind: 'chunk',
      status: undefined,
    });
  });
});
