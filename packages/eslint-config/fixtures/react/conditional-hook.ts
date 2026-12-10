/**
 * A stand-in hook for the rules-of-hooks check.
 *
 * @returns a fixed number.
 */
function useValue(): number {
  return 1;
}

/**
 * Calls a hook conditionally, which rules-of-hooks rejects.
 *
 * @param enabled whether to call the hook.
 * @returns the hook's value, or zero.
 */
export function useConditional(enabled: boolean): number {
  if (enabled) {
    return useValue();
  }
  return 0;
}
