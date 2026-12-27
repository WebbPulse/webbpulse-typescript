/**
 * The reload-screen wrapper shared by the route error boundaries and the
 * route error element.
 *
 * @packageDocumentation
 */

import type { ReactNode } from 'react';

/**
 * Wraps a fallback so the product's reload screen draws while a chunk reload
 * is on its way, and the fallback draws otherwise.
 *
 * @param fallback - Draws the error state from what the fallback is handed.
 * @param reloadingFallback - The reload screen, as an element or a function
 *   returning one. Left out, `fallback` is returned unchanged.
 * @returns A function drawing the fallback or the reload screen.
 */
export function withReloadingFallback<Props extends { reloading: boolean }>(
  fallback: (props: Props) => ReactNode,
  reloadingFallback: ReactNode | (() => ReactNode) | undefined
): (props: Props) => ReactNode {
  if (reloadingFallback === undefined) return fallback;
  return (props) => {
    if (!props.reloading) return fallback(props);
    return typeof reloadingFallback === 'function'
      ? reloadingFallback()
      : reloadingFallback;
  };
}
