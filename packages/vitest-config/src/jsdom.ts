/**
 * Fills the browser APIs jsdom lacks and the Radix primitives behind
 * `@webbpulse/ui` call. Importing the module installs every shim whose API is
 * missing and leaves a real implementation alone.
 *
 * @packageDocumentation
 */

/**
 * A `ResizeObserver` that never reports. jsdom lays nothing out, so no element
 * ever resizes; Radix's `useSize` only needs the constructor and methods.
 */
export class InertResizeObserver implements ResizeObserver {
  /** Starts watching an element; it never reports. */
  observe(): void {}

  /** Stops watching an element. */
  unobserve(): void {}

  /** Stops watching every element. */
  disconnect(): void {}
}

/**
 * Answers that no pointer is captured, standing in for
 * `Element.prototype.hasPointerCapture`, which Radix Select calls on pointer
 * down.
 *
 * @returns Always false.
 */
function hasNoPointerCapture(): boolean {
  return false;
}

/** Does nothing, standing in for an element method jsdom does not implement. */
function doNothing(): void {}

/**
 * Defines a method on a prototype when the prototype does not already have one.
 *
 * @param prototype - The prototype to patch.
 * @param name - The method name.
 * @param value - The stand-in implementation.
 */
function defineMissingMethod(
  prototype: object,
  name: string,
  value: () => unknown
): void {
  if (name in prototype) {
    return;
  }
  Object.defineProperty(prototype, name, {
    configurable: true,
    writable: true,
    value,
  });
}

/**
 * Installs the jsdom shims on the current global scope. Each shim is installed
 * only when its API is missing, so running it twice, or in a real browser, is
 * harmless. Outside a DOM environment it installs only `ResizeObserver`.
 */
export function installJsdomShims(): void {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = InertResizeObserver;
  }
  if (typeof Element === 'undefined') {
    return;
  }
  defineMissingMethod(
    Element.prototype,
    'hasPointerCapture',
    hasNoPointerCapture
  );
  defineMissingMethod(Element.prototype, 'setPointerCapture', doNothing);
  defineMissingMethod(Element.prototype, 'releasePointerCapture', doNothing);
  defineMissingMethod(Element.prototype, 'scrollIntoView', doNothing);
}

installJsdomShims();
