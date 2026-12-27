/**
 * The lean route error boundary for applications on `react-router-dom` 7: it
 * catches what a rendered route throws, resets on navigation and starts
 * stale-chunk recovery, and draws only the product's own `fallback`. It never
 * imports the default fallback or its copy, so neither reaches a bundle that
 * uses only this entry.
 *
 * @packageDocumentation
 */

import type { ErrorInfo, ReactNode } from 'react';
import { isRouteErrorResponse, useLocation } from 'react-router-dom';

import { isChunkLoadError } from './chunk';
import { ErrorBoundary } from './ErrorBoundary';
import { withReloadingFallback } from './route-fallback';

/**
 * What went wrong: `not-found` for a 404 response, `response` for any other
 * thrown response, `chunk` for a code chunk that failed to load, and `error`
 * for anything else.
 */
export type RouteErrorKind = 'not-found' | 'response' | 'chunk' | 'error';

/** A thrown value reduced to what a fallback may safely show. */
export interface RouteErrorSummary {
  /** What went wrong. */
  kind: RouteErrorKind;
  /** The HTTP status of a thrown response, otherwise undefined. */
  status: number | undefined;
}

/** What a route fallback is handed: what went wrong and how to recover. */
export interface RouteErrorFallbackProps extends RouteErrorSummary {
  /**
   * The value that was thrown, for reporting or for telling errors apart.
   * Its message can carry internal detail, so think before showing it.
   */
  error: unknown;
  /**
   * Whether a page reload for a chunk error is already on its way, so the
   * fallback can draw a loading screen rather than an error.
   */
  reloading: boolean;
  /** Renders the route again, or reloads the page for a chunk error. */
  retry: () => void;
}

/** Props for {@link LeanRouteErrorBoundary}. */
export interface LeanRouteErrorBoundaryProps {
  /** The routes to guard. */
  children?: ReactNode;
  /** Draws what shows in place of the route. */
  fallback: (props: RouteErrorFallbackProps) => ReactNode;
  /**
   * Drawn in place of the fallback while a chunk reload is on its way, as an
   * element or a function returning one. Left out, the fallback draws that
   * state itself from `reloading`.
   */
  reloadingFallback?: ReactNode | (() => ReactNode);
  /**
   * Clears a caught error when it changes. Defaults to the location's
   * pathname, so navigating to another page recovers.
   */
  resetKey?: string;
  /** Told about every caught error, with React's component stack. */
  onError?: (error: unknown, info: ErrorInfo) => void;
  /**
   * Started for a chunk error, returning whether a reload is on its way.
   * Defaults to `joinChunkReload` with its default options.
   */
  recoverChunk?: () => boolean;
}

/**
 * Reduces a thrown value to its kind and status, dropping its message so no
 * caller is tempted to show it.
 *
 * @param error - The value a route threw or the router caught.
 * @returns What went wrong, and the status of a thrown response.
 */
export function summarizeRouteError(error: unknown): RouteErrorSummary {
  if (isRouteErrorResponse(error)) {
    return {
      kind: error.status === 404 ? 'not-found' : 'response',
      status: error.status,
    };
  }
  return {
    kind: isChunkLoadError(error) ? 'chunk' : 'error',
    status: undefined,
  };
}

/**
 * Catches what a rendered route throws and draws the product's `fallback` in
 * its place, keyed to the pathname, or to `resetKey` when given, so moving to
 * another page recovers. A chunk that a deploy pruned starts one page reload
 * through `joinChunkReload`, and `reloadingFallback` shows while it is
 * on its way; when recovery declines, the fallback shows instead. Must render
 * inside a router.
 *
 * @param props - The routes, fallback, reload screen, reset key and error
 *   reporting.
 * @returns The routes, or the fallback after they threw.
 */
export function LeanRouteErrorBoundary(
  props: LeanRouteErrorBoundaryProps
): ReactNode {
  const { pathname } = useLocation();
  const draw = withReloadingFallback(props.fallback, props.reloadingFallback);
  return (
    <ErrorBoundary
      resetKey={props.resetKey ?? pathname}
      {...(props.onError === undefined ? {} : { onError: props.onError })}
      {...(props.recoverChunk === undefined
        ? {}
        : { recoverChunk: props.recoverChunk })}
      fallback={({ error, retry, reloading }) =>
        draw({ ...summarizeRouteError(error), error, reloading, retry })
      }
    >
      {props.children}
    </ErrorBoundary>
  );
}
