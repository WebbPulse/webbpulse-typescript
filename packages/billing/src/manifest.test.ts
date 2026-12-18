import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/** The fields of a package manifest these tests read. */
interface Manifest {
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

/**
 * Reads and parses a package manifest relative to this test.
 *
 * @param relative - The manifest's path relative to this test's directory.
 * @returns The parsed manifest.
 * @throws Error when the file is not a JSON object.
 */
function readManifest(relative: string): Manifest {
  const parsed: unknown = JSON.parse(
    readFileSync(new URL(relative, import.meta.url), 'utf8')
  );
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`${relative} is not an object`);
  }
  return parsed;
}

describe('package manifest', () => {
  const manifest = readManifest('../package.json');

  it('takes @webbpulse/api-client as a peer from 0.27.0 up to the next major', () => {
    expect(manifest.peerDependencies?.['@webbpulse/api-client']).toBe(
      '>=0.27.0 <1'
    );
  });

  it('never lists @webbpulse/api-client as a runtime dependency', () => {
    expect(manifest.dependencies?.['@webbpulse/api-client']).toBeUndefined();
  });

  it('builds and tests against the workspace @webbpulse/api-client', () => {
    expect(manifest.devDependencies?.['@webbpulse/api-client']).toBe(
      readManifest('../../api-client/package.json').version
    );
  });

  it('takes @webbpulse/tenancy as a peer from 0.2.5 up to the next major', () => {
    expect(manifest.peerDependencies?.['@webbpulse/tenancy']).toBe(
      '>=0.2.5 <1'
    );
  });

  it('never lists @webbpulse/tenancy as a runtime dependency', () => {
    expect(manifest.dependencies?.['@webbpulse/tenancy']).toBeUndefined();
  });

  it('builds and tests against the workspace @webbpulse/tenancy', () => {
    expect(manifest.devDependencies?.['@webbpulse/tenancy']).toBe(
      readManifest('../../tenancy/package.json').version
    );
  });
});
