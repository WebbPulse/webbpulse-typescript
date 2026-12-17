import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT, run, type CliIo } from './cli.js';
import { MANIFEST_PATH, type BundleManifest } from './manifest.js';

const MANIFEST: BundleManifest = {
  version: 1,
  chunks: [
    {
      name: 'index',
      fileName: 'assets/index-a.js',
      kind: 'js',
      isEntry: true,
      isDynamicEntry: false,
      imports: [],
      dynamicImports: [],
      raw: 3000,
      gzip: 1200,
      brotli: 1000,
    },
  ],
};

const PASSING = { initial: '1 kB', perChunk: 1000, total: '1 kB' };

let cwd: string;
let out: string;
let err: string;

/**
 * Builds the CLI effects over the temporary directory.
 *
 * @param env - The environment to expose.
 * @returns Effects that capture output into `out` and `err`.
 */
function io(env: Record<string, string | undefined> = {}): CliIo {
  return {
    cwd,
    env,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
  };
}

/**
 * Writes a JSON file under the temporary directory.
 *
 * @param path - The path relative to the temporary directory.
 * @param value - The value to serialise.
 */
async function writeJson(path: string, value: unknown): Promise<void> {
  const full = join(cwd, path);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, JSON.stringify(value), 'utf8');
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'bundle-budget-cli-'));
  out = '';
  err = '';
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('run', () => {
  it('exits 0 within budget using the default config and dist paths', async () => {
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(run([], io())).resolves.toBe(EXIT.ok);
    expect(out).toContain('Every bundle budget passed.');
    expect(err).toBe('');
  });

  it('exits 1 on a breach and prints the failing row', async () => {
    await writeJson('bundle-budget.json', { ...PASSING, perChunk: 999 });
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(run([], io())).resolves.toBe(EXIT.breach);
    expect(out).toContain('| **FAIL** | Per chunk | `assets/index-a.js` |');
  });

  it('honours --config and --dist', async () => {
    await writeJson('budgets/web.json', PASSING);
    await writeJson(join('build/out', MANIFEST_PATH), MANIFEST);
    await expect(
      run(['--config', 'budgets/web.json', '--dist', 'build/out'], io())
    ).resolves.toBe(EXIT.ok);
  });

  it('appends the table to GITHUB_STEP_SUMMARY with --summary', async () => {
    const summary = join(cwd, 'summary.md');
    await writeFile(summary, 'earlier step\n', 'utf8');
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(
      run(['--summary'], io({ GITHUB_STEP_SUMMARY: summary }))
    ).resolves.toBe(EXIT.ok);
    const written = await readFile(summary, 'utf8');
    expect(written.startsWith('earlier step\n## Bundle budget\n')).toBe(true);
  });

  it('skips the summary when GITHUB_STEP_SUMMARY is unset or empty', async () => {
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(run(['--summary'], io())).resolves.toBe(EXIT.ok);
    await expect(
      run(['--summary'], io({ GITHUB_STEP_SUMMARY: '' }))
    ).resolves.toBe(EXIT.ok);
  });

  it('does not write the summary without --summary', async () => {
    const summary = join(cwd, 'summary.md');
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await run([], io({ GITHUB_STEP_SUMMARY: summary }));
    await expect(readFile(summary, 'utf8')).rejects.toThrow();
  });

  it('exits 2 when the config is missing', async () => {
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(run([], io())).resolves.toBe(EXIT.usage);
    expect(err).toMatch(/cannot read budget config at .*bundle-budget\.json/);
  });

  it('exits 2 when the config is not JSON', async () => {
    await writeFile(join(cwd, 'bundle-budget.json'), '{ initial', 'utf8');
    await expect(run([], io())).resolves.toBe(EXIT.usage);
    expect(err).toContain('budget config at');
    expect(err).toContain('is not valid JSON');
  });

  it('exits 2 when the config fails the schema', async () => {
    await writeJson('bundle-budget.json', { initial: '1 kB' });
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    await expect(run([], io())).resolves.toBe(EXIT.usage);
    expect(err).toContain('perChunk is required');
  });

  it('exits 2 when the manifest is missing', async () => {
    await writeJson('bundle-budget.json', PASSING);
    await expect(run([], io())).resolves.toBe(EXIT.usage);
    expect(err).toContain('is bundleBudgetPlugin() in the Vite config?');
    expect(out).toBe('');
  });

  it('exits 2 when the manifest is malformed', async () => {
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), { version: 1, chunks: {} });
    await expect(run([], io())).resolves.toBe(EXIT.usage);
    expect(err).toContain('chunks must be an array');
  });

  it('exits 2 on an unknown flag or a positional argument', async () => {
    await expect(run(['--budget', 'x'], io())).resolves.toBe(EXIT.usage);
    expect(err).toContain('Usage: webbpulse-bundle-budget');
    await expect(run(['extra'], io())).resolves.toBe(EXIT.usage);
  });

  it('prints usage and exits 0 with --help', async () => {
    await expect(run(['--help'], io())).resolves.toBe(EXIT.ok);
    expect(out).toContain('--config <path>');
  });

  it('rethrows unexpected failures', async () => {
    await writeJson('bundle-budget.json', PASSING);
    await writeJson(join('dist', MANIFEST_PATH), MANIFEST);
    const broken: CliIo = {
      ...io(),
      stdout: () => {
        throw new TypeError('stdout closed');
      },
    };
    await expect(run([], broken)).rejects.toThrowError('stdout closed');
  });
});
