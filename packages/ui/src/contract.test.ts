import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  badgeVariants,
  buttonVariants,
  checkboxVariants,
  comboboxTriggerVariants,
  emptyStateVariants,
  inputVariants,
  loadErrorVariants,
  menuVariants,
  offlineBannerVariants,
  selectTriggerVariants,
  skeletonVariants,
  spinnerVariants,
  switchVariants,
  tableVariants,
  tabsVariants,
  toastVariants,
  tooltipVariants,
} from './index';

/** The fields of the package manifest this contract reads. */
interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

/**
 * Reads a file next to this test, or in the package root.
 *
 * @param relative - The path relative to this test's directory.
 * @returns The file's text.
 */
function readLocal(relative: string): string {
  return readFileSync(
    fileURLToPath(new URL(relative, import.meta.url)),
    'utf8'
  );
}

/**
 * Narrows the parsed manifest to the fields the contract reads.
 *
 * @param value - The parsed JSON.
 * @returns The manifest.
 * @throws Error when the JSON is not an object.
 */
function asManifest(value: unknown): Manifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('package.json is not an object');
  }
  return value;
}

/** Runtime dependencies a vendored copy may carry. */
const ALLOWED_RUNTIME =
  /^(react|react-dom|@radix-ui\/.+|class-variance-authority)$/;

/** The light defaults of the tokens that replaced hard-coded values, equal to the values they replaced. */
const PLAT_589_DEFAULTS: Readonly<Record<string, string>> = {
  '--wp-input-border-hover': 'var(--wp-color-input)',
  '--wp-line-height-none': '1',
  '--wp-border-width': '1px',
  '--wp-icon-size': '1rem',
  '--wp-icon-size-lg': '1.5rem',
  '--wp-spinner-stroke-width': '2px',
  '--wp-spinner-size-xs': '0.75rem',
  '--wp-spinner-size-sm': '1rem',
  '--wp-spinner-size-md': '1.5rem',
  '--wp-spinner-size-lg': '2rem',
  '--wp-spinner-size-xl': '3rem',
  '--wp-skeleton-meta-width': '4rem',
  '--wp-skeleton-pulse-opacity': '0.5',
  '--wp-switch-thumb-offset': '1px',
  '--wp-badge-height': '1.25rem',
  '--wp-textarea-min-height': '5rem',
  '--wp-tabs-indicator-width': '2px',
  '--wp-empty-state-max-width': '24rem',
};

/**
 * Reads the value each custom property takes in the first block of a stylesheet.
 *
 * @param css - The tokens stylesheet text.
 * @returns The value of each property the light block declares.
 */
function lightValues(css: string): Map<string, string> {
  const block = /\{([^}]*)\}/.exec(css)?.[1] ?? '';
  return new Map(
    Array.from(
      block.matchAll(/(--wp-[\w-]+)\s*:\s*([^;]+);/g),
      (match): [string, string] => [match[1] ?? '', (match[2] ?? '').trim()]
    )
  );
}

/**
 * Collects the custom properties a stylesheet uses or declares.
 *
 * @param css - The stylesheet text.
 * @param pattern - The pattern whose first group is the property name.
 * @returns The distinct property names.
 */
function properties(css: string, pattern: RegExp): Set<string> {
  return new Set(Array.from(css.matchAll(pattern), (match) => match[1] ?? ''));
}

/**
 * Splits a tokens stylesheet into the property names each theme block declares.
 *
 * @param css - The tokens stylesheet text.
 * @returns One set of declared names per block.
 */
function themeBlocks(css: string): Set<string>[] {
  return Array.from(css.matchAll(/\{([^}]*)\}/g), (match) =>
    properties(match[1] ?? '', /(--wp-[\w-]+)\s*:/g)
  );
}

/**
 * Lists the component source files next to this test, leaving out the tests.
 *
 * @returns The file names.
 */
function sourceFiles(): string[] {
  const directory = fileURLToPath(new URL('.', import.meta.url));
  return readdirSync(directory).filter(
    (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)
  );
}

describe('vendoring contract', () => {
  const manifest = asManifest(JSON.parse(readLocal('../package.json')));

  it('limits runtime dependencies to React, Radix and class-variance-authority', () => {
    const runtime = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ];
    expect(runtime.filter((name) => !ALLOWED_RUNTIME.test(name))).toEqual([]);
  });

  it('pins every runtime dependency exactly', () => {
    const ranges = Object.values(manifest.dependencies ?? {});
    expect(ranges.filter((range) => !/^\d+\.\d+\.\d+$/.test(range))).toEqual(
      []
    );
  });

  it('imports nothing from the source but React, Radix, class-variance-authority and itself', () => {
    const specifiers = sourceFiles().flatMap((name) =>
      Array.from(
        readLocal(name).matchAll(/from '([^']+)'/g),
        (match) => match[1] ?? ''
      )
    );
    const foreign = specifiers.filter(
      (specifier) =>
        !specifier.startsWith('./') &&
        !/^(react|@radix-ui\/.+|class-variance-authority)$/.test(specifier)
    );
    expect(foreign).toEqual([]);
  });
});

describe('theme', () => {
  const tokens = readLocal('tokens.css');
  const styles = readLocal('styles.css');

  it('declares every variable the stylesheet uses', () => {
    const declared = properties(tokens, /(--wp-[\w-]+)\s*:/g);
    const used = properties(styles, /var\((--wp-[\w-]+)\)/g);
    expect([...used].filter((name) => !declared.has(name))).toEqual([]);
  });

  it('styles from the variables alone, with no literal colours', () => {
    expect(styles.match(/#[0-9a-f]{3,8}\b|hsl\(|rgb\(/gi)).toBeNull();
  });

  it('hard-codes no length, line height or opacity outside the visually hidden rule', () => {
    const visual = styles.replace(/\.wp-sr-only\s*\{[^}]*\}/, '');
    expect(visual.match(/-?\d*\.?\d+(px|rem|em)\b/g)).toBeNull();
    expect(visual.match(/(line-height|opacity)\s*:\s*[\d.]+/g)).toBeNull();
  });

  it('defaults every new size, border and line-height token to the value it replaced', () => {
    const values = lightValues(tokens);
    expect(
      Object.fromEntries(
        Object.keys(PLAT_589_DEFAULTS).map((name) => [name, values.get(name)])
      )
    ).toEqual(PLAT_589_DEFAULTS);
  });

  it('borders the input on hover from its own token, defaulting to the input colour', () => {
    expect(styles).toMatch(
      /\.wp-input:hover[^{]*\{\s*border-color: var\(--wp-input-border-hover\);/
    );
    const defaults = Array.from(
      tokens.matchAll(/--wp-input-border-hover:\s*([^;]+);/g),
      (match) => match[1]
    );
    expect(defaults).toEqual([
      'var(--wp-color-input)',
      'var(--wp-color-input)',
    ]);
  });

  it('keeps the md size of every form control on the unsized classes', () => {
    expect([
      inputVariants({ size: 'md' }),
      selectTriggerVariants({ size: 'md' }),
      comboboxTriggerVariants({ size: 'md' }),
      checkboxVariants({ size: 'md' }),
      switchVariants({ size: 'md' }),
    ]).toEqual([
      'wp-input',
      'wp-select-trigger',
      'wp-combobox-trigger',
      'wp-checkbox',
      'wp-switch',
    ]);
  });

  it('keeps the default look of every display component on its base class', () => {
    expect([
      tabsVariants(),
      tableVariants(),
      toastVariants(),
      menuVariants(),
      tooltipVariants(),
      emptyStateVariants(),
      loadErrorVariants(),
      skeletonVariants(),
      offlineBannerVariants(),
    ]).toEqual([
      'wp-tabs',
      'wp-table-wrapper',
      'wp-toast',
      'wp-menu',
      'wp-tooltip',
      'wp-empty-state',
      'wp-load-error',
      'wp-skeleton',
      'wp-offline-banner',
    ]);
  });

  it('overrides only tokens the light theme declares', () => {
    const [light, dark] = themeBlocks(tokens);
    expect(light).toBeDefined();
    expect(dark).toBeDefined();
    expect([...(dark ?? [])].filter((name) => !light?.has(name))).toEqual([]);
  });

  it('styles every class the components emit', () => {
    const emitted = [
      ...(
        [
          'primary',
          'secondary',
          'outline',
          'ghost',
          'destructive',
          'destructive-outline',
          'inverse',
          'link',
        ] as const
      ).map((variant) => buttonVariants({ variant })),
      ...(['sm', 'md', 'lg', 'icon'] as const).map((size) =>
        buttonVariants({ size })
      ),
      ...(['xs', 'sm', 'md', 'lg', 'xl'] as const).map((size) =>
        spinnerVariants({ size })
      ),
      inputVariants({ multiline: true }),
      ...(['sm', 'md', 'lg'] as const).flatMap((size) => [
        inputVariants({ size }),
        inputVariants({ size, multiline: true }),
        selectTriggerVariants({ size }),
        comboboxTriggerVariants({ size }),
        checkboxVariants({ size }),
        switchVariants({ size }),
      ]),
      ...(
        [
          'neutral',
          'primary',
          'success',
          'warning',
          'destructive',
          'info',
          'outline',
        ] as const
      ).map((variant) => badgeVariants({ variant })),
      'wp-spinner-status wp-spinner-label wp-sr-only',
      ...(['underline', 'pills'] as const).map((variant) =>
        tabsVariants({ variant })
      ),
      ...(['comfortable', 'compact'] as const).flatMap((density) => [
        tableVariants({ density }),
        menuVariants({ density }),
      ]),
      ...(['info', 'success', 'warning', 'error'] as const).map((tone) =>
        toastVariants({ tone })
      ),
      ...(['inverted', 'surface'] as const).map((variant) =>
        tooltipVariants({ variant })
      ),
      ...(['sm', 'md', 'lg'] as const).map((size) =>
        emptyStateVariants({ size })
      ),
      ...(['banner', 'inline'] as const).map((variant) =>
        loadErrorVariants({ variant })
      ),
      ...(['bar', 'circle'] as const).map((shape) =>
        skeletonVariants({ shape })
      ),
      ...(['neutral', 'warning'] as const).map((tone) =>
        offlineBannerVariants({ tone })
      ),
    ].flatMap((classes) => classes.split(' '));
    const styled = properties(styles, /\.(wp-[\w-]+)/g);
    expect([...new Set(emitted)].filter((name) => !styled.has(name))).toEqual(
      []
    );
  });

  it('styles every wp- class the source names', () => {
    const named = new Set(
      sourceFiles().flatMap((name) =>
        Array.from(
          readLocal(name).matchAll(
            /(?<![\w-])wp-[a-z0-9]+(?:-{1,2}[a-z0-9]+)*/g
          ),
          (match) => match[0]
        )
      )
    );
    const styled = properties(styles, /\.(wp-[\w-]+)/g);
    expect(named.size).toBeGreaterThan(0);
    expect([...named].filter((name) => !styled.has(name))).toEqual([]);
  });
});
