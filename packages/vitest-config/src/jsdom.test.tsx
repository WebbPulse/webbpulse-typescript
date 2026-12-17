import { afterEach, describe, expect, it, vi } from 'vitest';

import { InertResizeObserver, installJsdomShims } from './jsdom';

/** The element methods the shims stand in for. */
const ELEMENT_METHODS = [
  'hasPointerCapture',
  'setPointerCapture',
  'releasePointerCapture',
  'scrollIntoView',
] as const;

/** The global `ResizeObserver` as the test file found it. */
const originalResizeObserver = globalThis.ResizeObserver;

/** The element method descriptors as the test file found them. */
const originalDescriptors = ELEMENT_METHODS.map(
  (name) =>
    [name, Object.getOwnPropertyDescriptor(Element.prototype, name)] as const
);

/** Removes every shimmed API so a test sees jsdom as it ships. */
function removeShims(): void {
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
  for (const name of ELEMENT_METHODS) {
    Reflect.deleteProperty(Element.prototype, name);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.ResizeObserver = originalResizeObserver;
  for (const [name, descriptor] of originalDescriptors) {
    if (descriptor === undefined) {
      Reflect.deleteProperty(Element.prototype, name);
    } else {
      Object.defineProperty(Element.prototype, name, descriptor);
    }
  }
});

describe('installJsdomShims', () => {
  it('installs an inert ResizeObserver when jsdom has none', () => {
    removeShims();
    expect(typeof globalThis.ResizeObserver).toBe('undefined');
    installJsdomShims();
    expect(globalThis.ResizeObserver).toBe(InertResizeObserver);
    const observer = new ResizeObserver(() => undefined);
    const element = document.createElement('div');
    expect(observer.observe(element)).toBeUndefined();
    expect(observer.unobserve(element)).toBeUndefined();
    expect(observer.disconnect()).toBeUndefined();
  });

  it('installs the pointer capture and scrolling methods Radix Select calls', () => {
    removeShims();
    installJsdomShims();
    const element = document.createElement('div');
    expect(element.hasPointerCapture(1)).toBe(false);
    expect(element.setPointerCapture(1)).toBeUndefined();
    expect(element.releasePointerCapture(1)).toBeUndefined();
    expect(element.scrollIntoView({ block: 'nearest' })).toBeUndefined();
  });

  it('leaves a real implementation in place', () => {
    removeShims();
    const RealObserver = vi.fn();
    const realScroll = vi.fn();
    vi.stubGlobal('ResizeObserver', RealObserver);
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: realScroll,
    });
    installJsdomShims();
    expect(globalThis.ResizeObserver).toBe(RealObserver);
    document.createElement('div').scrollIntoView();
    expect(realScroll).toHaveBeenCalledTimes(1);
  });

  it('installs only ResizeObserver outside a DOM environment', () => {
    removeShims();
    vi.stubGlobal('Element', undefined);
    installJsdomShims();
    vi.unstubAllGlobals();
    expect(globalThis.ResizeObserver).toBe(InertResizeObserver);
    expect('scrollIntoView' in Element.prototype).toBe(false);
  });
});
