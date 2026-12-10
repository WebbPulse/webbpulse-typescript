/**
 * Whether a value is a non-null object, so its properties can be read by key.
 *
 * @param value - The value to test, typically parsed JSON.
 * @returns True for any non-null object, arrays included.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Reads one property off an untyped value.
 *
 * @param value - The value to read from, typically a parsed response body.
 * @param key - The property name.
 * @returns The property's value, or undefined when `value` is not an object.
 */
export function readField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/**
 * Calls a zero-argument method on an untyped object, with the object as `this`.
 *
 * @param value - The object that owns the method.
 * @param key - The method name.
 * @returns What the method returned, or undefined when there is no such method.
 */
export function callMethod(
  value: Record<string, unknown>,
  key: string
): unknown {
  const method = value[key];
  if (typeof method !== 'function') {
    return undefined;
  }
  const result: unknown = Reflect.apply(method, value, []);
  return result;
}

/**
 * The page's location, which only a browser defines.
 *
 * @returns `globalThis.location`, or undefined outside a browser.
 */
export function currentLocation(): Location | undefined {
  const location: Location | undefined = globalThis.location;
  return location;
}

/**
 * The runtime's navigator, which browsers and recent Node versions define.
 *
 * @returns `globalThis.navigator`, or undefined where the runtime has none.
 */
export function currentNavigator(): Navigator | undefined {
  const navigator: Navigator | undefined = globalThis.navigator;
  return navigator;
}

/**
 * Whether a refusal's reason is one of the given reasons, narrowing the
 * refusal union to the members that carry them.
 *
 * @param refusal - The refusal to test.
 * @param reasons - The reasons to accept.
 * @returns True when `refusal.reason` is in `reasons`.
 */
export function hasReasonIn<
  TRefusal extends { reason: string },
  TReason extends TRefusal['reason'],
>(
  refusal: TRefusal,
  reasons: ReadonlySet<TReason>
): refusal is Extract<TRefusal, { reason: TReason }> {
  const accepted: ReadonlySet<string> = reasons;
  return accepted.has(refusal.reason);
}
