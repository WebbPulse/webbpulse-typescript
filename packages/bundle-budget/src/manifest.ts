/**
 * The build manifest the Vite plugin writes and the CLI reads: one entry per
 * emitted JavaScript and CSS chunk with its import graph and measured sizes.
 */

import { brotliCompressSync, gzipSync } from 'node:zlib';

import { isRecord } from './config.js';

/** The manifest path relative to the build output directory. */
export const MANIFEST_PATH = '.bundle-budget/manifest.json';

/** The manifest format version this package writes and reads. */
export const MANIFEST_VERSION = 1;

/** Raw and compressed byte counts of one file. */
export interface ChunkSizes {
  /** Uncompressed bytes. */
  readonly raw: number;
  /** Bytes after gzip at the default level. */
  readonly gzip: number;
  /** Bytes after brotli at the default quality. */
  readonly brotli: number;
}

/** Whether a manifest entry is a JavaScript chunk or a CSS file. */
export type ChunkKind = 'js' | 'css';

/** One emitted chunk as recorded in the manifest. */
export interface ManifestChunk extends ChunkSizes {
  /** The chunk's logical name, such as `index` or `SettingsPage`. */
  readonly name: string;
  /** The emitted path relative to the output directory. */
  readonly fileName: string;
  /** Whether this is JavaScript or CSS. */
  readonly kind: ChunkKind;
  /** Whether the chunk is an entry point the HTML loads. */
  readonly isEntry: boolean;
  /** Whether the chunk is only reached through a dynamic `import()`. */
  readonly isDynamicEntry: boolean;
  /** File names this chunk loads eagerly: static JS imports and its CSS. */
  readonly imports: readonly string[];
  /** File names this chunk loads lazily through `import()`. */
  readonly dynamicImports: readonly string[];
}

/** The whole manifest file. */
export interface BundleManifest {
  /** The format version, {@link MANIFEST_VERSION}. */
  readonly version: number;
  /** Every JavaScript and CSS chunk the build emitted. */
  readonly chunks: readonly ManifestChunk[];
}

/** The subset of a Rollup or Rolldown output chunk this package reads. */
export interface OutputChunkLike {
  readonly type: 'chunk';
  readonly name: string;
  readonly fileName: string;
  readonly code: string;
  readonly isEntry: boolean;
  readonly isDynamicEntry: boolean;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly viteMetadata?:
    { readonly importedCss: ReadonlySet<string> } | undefined;
}

/** The subset of a Rollup or Rolldown output asset this package reads. */
export interface OutputAssetLike {
  readonly type: 'asset';
  readonly fileName: string;
  readonly names: readonly string[];
  readonly source: string | Uint8Array;
}

/** A build output bundle keyed by file name. */
export type OutputBundleLike = Readonly<
  Record<string, OutputChunkLike | OutputAssetLike>
>;

/** Raised when a manifest is missing fields or has the wrong shape. */
export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
    Object.setPrototypeOf(this, ManifestError.prototype);
  }
}

/**
 * Measures the raw, gzip and brotli size of file contents.
 *
 * @param contents - The file contents; strings are encoded as UTF-8.
 * @returns The three byte counts.
 */
export function measure(contents: string | Uint8Array): ChunkSizes {
  const bytes =
    typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents;
  return {
    raw: bytes.byteLength,
    gzip: gzipSync(bytes).byteLength,
    brotli: brotliCompressSync(bytes).byteLength,
  };
}

/**
 * Builds a manifest from a Vite output bundle.
 *
 * Every JavaScript chunk and every `.css` asset becomes an entry. A chunk's
 * `imports` are its static JavaScript imports followed by the CSS Vite links
 * for it, because both load before the chunk runs. Entries are sorted by file
 * name so the manifest is deterministic.
 *
 * @param bundle - The bundle Vite hands to `writeBundle`.
 * @returns The manifest.
 */
export function collectManifest(bundle: OutputBundleLike): BundleManifest {
  const chunks: ManifestChunk[] = [];
  for (const output of Object.values(bundle)) {
    if (output.type === 'chunk') {
      chunks.push({
        name: output.name,
        fileName: output.fileName,
        kind: 'js',
        isEntry: output.isEntry,
        isDynamicEntry: output.isDynamicEntry,
        imports: [
          ...output.imports,
          ...(output.viteMetadata?.importedCss ?? []),
        ],
        dynamicImports: [...output.dynamicImports],
        ...measure(output.code),
      });
    } else if (output.fileName.endsWith('.css')) {
      chunks.push({
        name: output.names[0] ?? output.fileName,
        fileName: output.fileName,
        kind: 'css',
        isEntry: false,
        isDynamicEntry: false,
        imports: [],
        dynamicImports: [],
        ...measure(output.source),
      });
    }
  }
  chunks.sort((left, right) => left.fileName.localeCompare(right.fileName));
  return { version: MANIFEST_VERSION, chunks };
}

/**
 * Reads a string array field, throwing when it is not one.
 *
 * @param where - The location, for the error message.
 * @param value - The raw value.
 * @returns The strings.
 * @throws {@link ManifestError} When the value is not an array of strings.
 */
function stringArray(where: string, value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((item): item is string => typeof item === 'string')
  ) {
    throw new ManifestError(`${where} must be an array of strings`);
  }
  return value;
}

/**
 * Reads a non-negative integer byte count, throwing when it is not one.
 *
 * @param where - The location, for the error message.
 * @param value - The raw value.
 * @returns The byte count.
 * @throws {@link ManifestError} When the value is not a non-negative integer.
 */
function byteCount(where: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ManifestError(`${where} must be a non-negative integer`);
  }
  return value;
}

/**
 * Reads a string field, throwing when it is not a non-empty string.
 *
 * @param where - The location, for the error message.
 * @param value - The raw value.
 * @returns The string.
 * @throws {@link ManifestError} When the value is not a non-empty string.
 */
function nonEmptyString(where: string, value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw new ManifestError(`${where} must be a non-empty string`);
  }
  return value;
}

/**
 * Reads a boolean field, throwing when it is not one.
 *
 * @param where - The location, for the error message.
 * @param value - The raw value.
 * @returns The boolean.
 * @throws {@link ManifestError} When the value is not a boolean.
 */
function boolean(where: string, value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new ManifestError(`${where} must be a boolean`);
  }
  return value;
}

/**
 * Validates one manifest chunk.
 *
 * @param index - The chunk's position, for error messages.
 * @param value - The raw chunk.
 * @returns The chunk.
 * @throws {@link ManifestError} When a field is missing or mistyped.
 */
function parseChunk(index: number, value: unknown): ManifestChunk {
  const where = `chunks[${String(index)}]`;
  if (!isRecord(value)) {
    throw new ManifestError(`${where} must be an object`);
  }
  const kind = value['kind'];
  if (kind !== 'js' && kind !== 'css') {
    throw new ManifestError(`${where}.kind must be "js" or "css"`);
  }
  return {
    name: nonEmptyString(`${where}.name`, value['name']),
    fileName: nonEmptyString(`${where}.fileName`, value['fileName']),
    kind,
    isEntry: boolean(`${where}.isEntry`, value['isEntry']),
    isDynamicEntry: boolean(`${where}.isDynamicEntry`, value['isDynamicEntry']),
    imports: stringArray(`${where}.imports`, value['imports']),
    dynamicImports: stringArray(
      `${where}.dynamicImports`,
      value['dynamicImports']
    ),
    raw: byteCount(`${where}.raw`, value['raw']),
    gzip: byteCount(`${where}.gzip`, value['gzip']),
    brotli: byteCount(`${where}.brotli`, value['brotli']),
  };
}

/**
 * Validates parsed manifest JSON.
 *
 * @param input - The parsed JSON.
 * @returns The manifest.
 * @throws {@link ManifestError} When the version is unsupported or any chunk
 *   is malformed.
 */
export function parseManifest(input: unknown): BundleManifest {
  if (!isRecord(input)) {
    throw new ManifestError('the manifest must be a JSON object');
  }
  if (input['version'] !== MANIFEST_VERSION) {
    throw new ManifestError(
      `unsupported manifest version ${JSON.stringify(input['version']) ?? 'undefined'}, expected ${String(MANIFEST_VERSION)}`
    );
  }
  const rawChunks = input['chunks'];
  if (!Array.isArray(rawChunks)) {
    throw new ManifestError('chunks must be an array');
  }
  return {
    version: MANIFEST_VERSION,
    chunks: rawChunks.map((chunk: unknown, index) => parseChunk(index, chunk)),
  };
}
