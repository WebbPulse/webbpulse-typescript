import fc from 'fast-check';

/** The fast-check settings the shared Property tests job exports. */
interface PropertySettings {
  /** Examples to run per property, when the job set a count. */
  numRuns?: number;
  /** Seed for every property, when the job set one. */
  seed?: number;
}

/**
 * Reads a non-negative integer from an environment variable.
 *
 * @param value - The raw variable, or undefined when unset.
 * @returns The integer, or undefined when the variable is unset or malformed.
 */
function readInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/**
 * Builds the fast-check settings from WEBBPULSE_PROPERTY_EXAMPLES and
 * WEBBPULSE_PROPERTY_SEED, leaving fast-check's defaults for a plain unit run
 * where neither is set.
 *
 * @param environment - The process environment.
 * @returns The settings to hand to fc.configureGlobal.
 */
function propertySettings(environment: NodeJS.ProcessEnv): PropertySettings {
  const settings: PropertySettings = {};
  const numRuns = readInteger(environment['WEBBPULSE_PROPERTY_EXAMPLES']);
  const seed = readInteger(environment['WEBBPULSE_PROPERTY_SEED']);
  if (numRuns !== undefined && numRuns > 0) {
    settings.numRuns = numRuns;
  }
  if (seed !== undefined) {
    settings.seed = seed;
  }
  return settings;
}

fc.configureGlobal(propertySettings(process.env));
