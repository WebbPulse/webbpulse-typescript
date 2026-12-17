/**
 * The `webbpulse-bundle-budget` command: reads the budgets and the manifest,
 * checks them and reports, with every effect injectable for tests.
 */

import { appendFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { checkBudgets } from './check.js';
import { BudgetConfigError, parseConfig, type BudgetConfig } from './config.js';
import { MANIFEST_PATH, ManifestError, parseManifest } from './manifest.js';
import type { BundleManifest } from './manifest.js';
import { renderMarkdown } from './report.js';

/** Exit codes the CLI contract fixes. */
export const EXIT = {
  /** Every budget passed. */
  ok: 0,
  /** At least one budget was exceeded. */
  breach: 1,
  /** The arguments, configuration or manifest could not be used. */
  usage: 2,
} as const;

/** One of the CLI's exit codes. */
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** The effects the CLI performs, injectable for tests. */
export interface CliIo {
  /** The directory relative paths resolve against. */
  readonly cwd: string;
  /** The environment, read for `GITHUB_STEP_SUMMARY`. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Writes report output. */
  readonly stdout: (text: string) => void;
  /** Writes errors. */
  readonly stderr: (text: string) => void;
}

const USAGE = `Usage: webbpulse-bundle-budget [--config bundle-budget.json] [--dist dist] [--summary]

Checks <dist>/${MANIFEST_PATH}, written by bundleBudgetPlugin() during vite build,
against the budgets in the config file.

  --config <path>  Budget file (default bundle-budget.json)
  --dist <dir>     Vite output directory (default dist)
  --summary        Append the report to $GITHUB_STEP_SUMMARY when it is set

Exits 0 within budget, 1 on a breach, 2 on a bad or missing config or manifest.
`;

/** A failure the CLI reports with exit code 2. */
class UsageFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageFailure';
    Object.setPrototypeOf(this, UsageFailure.prototype);
  }
}

/**
 * Describes a caught value for an error message.
 *
 * @param error - Whatever was thrown.
 * @returns The error's message, or the value as a string.
 */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reads and parses a JSON file, mapping every failure to a usage failure.
 *
 * @param path - The absolute path.
 * @param label - What the file is, for messages.
 * @returns The parsed JSON.
 * @throws {@link UsageFailure} When the file is missing or not JSON.
 */
async function readJson(path: string, label: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new UsageFailure(
      `cannot read ${label} at ${path}: ${reasonOf(error)}`
    );
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    throw new UsageFailure(
      `${label} at ${path} is not valid JSON: ${reasonOf(error)}`
    );
  }
}

/**
 * Loads and validates the budget configuration.
 *
 * @param path - The absolute config path.
 * @returns The budgets.
 * @throws {@link UsageFailure} When the file is missing or invalid.
 */
async function loadConfig(path: string): Promise<BudgetConfig> {
  const raw = await readJson(path, 'budget config');
  try {
    return parseConfig(raw);
  } catch (error) {
    if (error instanceof BudgetConfigError) {
      throw new UsageFailure(`${path}: ${error.message}`);
    }
    throw error;
  }
}

/**
 * Loads and validates the build manifest.
 *
 * @param path - The absolute manifest path.
 * @returns The manifest.
 * @throws {@link UsageFailure} When the file is missing or malformed.
 */
async function loadManifest(path: string): Promise<BundleManifest> {
  const raw = await readJson(
    path,
    'bundle manifest (is bundleBudgetPlugin() in the Vite config?)'
  );
  try {
    return parseManifest(raw);
  } catch (error) {
    if (error instanceof ManifestError) {
      throw new UsageFailure(`${path}: ${error.message}`);
    }
    throw error;
  }
}

/**
 * Runs the CLI.
 *
 * @param argv - The arguments after the executable and script.
 * @param io - The effects to use.
 * @returns The exit code: 0 within budget, 1 on a breach, 2 on bad input.
 */
export async function run(
  argv: readonly string[],
  io: CliIo
): Promise<ExitCode> {
  try {
    let values: {
      config: string;
      dist: string;
      summary: boolean;
      help: boolean;
    };
    try {
      const parsed = parseArgs({
        args: [...argv],
        strict: true,
        allowPositionals: false,
        options: {
          config: { type: 'string', default: 'bundle-budget.json' },
          dist: { type: 'string', default: 'dist' },
          summary: { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false },
        },
      });
      values = parsed.values;
    } catch (error) {
      throw new UsageFailure(`${reasonOf(error)}\n\n${USAGE}`);
    }
    if (values.help) {
      io.stdout(USAGE);
      return EXIT.ok;
    }
    const config = await loadConfig(resolve(io.cwd, values.config));
    const manifest = await loadManifest(
      resolve(io.cwd, values.dist, MANIFEST_PATH)
    );
    const report = checkBudgets(manifest, config);
    const markdown = renderMarkdown(report);
    io.stdout(markdown);
    const summaryPath = io.env['GITHUB_STEP_SUMMARY'];
    if (values.summary && summaryPath !== undefined && summaryPath !== '') {
      await appendFile(summaryPath, `${markdown}\n`, 'utf8');
    }
    return report.ok ? EXIT.ok : EXIT.breach;
  } catch (error) {
    if (error instanceof UsageFailure) {
      io.stderr(`webbpulse-bundle-budget: ${error.message}\n`);
      return EXIT.usage;
    }
    throw error;
  }
}
