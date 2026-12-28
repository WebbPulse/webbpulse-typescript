import { readdirSync, readFileSync } from 'node:fs';

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ContactLink, LegalFooter, LegalPage } from './legal';

const REPOSITORY_ROOT = new URL('../../../', import.meta.url);
const COMPANY_AUTHOR = 'WebbPulse <support@webbpulse.com>';
const PERSONAL_MENTION = /tyler/i;

const packageDirectories: readonly string[] = readdirSync(
  new URL('packages/', REPOSITORY_ROOT),
  { withFileTypes: true }
)
  .filter((entry) => entry.isDirectory())
  .map((entry) => `packages/${entry.name}`);

const manifestPaths: readonly string[] = [
  'package.json',
  ...packageDirectories.map((directory) => `${directory}/package.json`),
];

const readmePaths: readonly string[] = [
  'README.md',
  ...packageDirectories.map((directory) => `${directory}/README.md`),
];

const shippedSourcePaths: readonly string[] = packageDirectories.flatMap(
  (directory) =>
    readdirSync(new URL(`${directory}/`, REPOSITORY_ROOT), {
      encoding: 'utf8',
      recursive: true,
    })
      .filter((path) => /^(?!.*(?:node_modules|dist)\/).*\.[jt]sx?$/.test(path))
      .filter((path) => !/\.test\.tsx?$/.test(path))
      .map((path) => `${directory}/${path}`)
);

/**
 * Reads a text file of this repository.
 *
 * @param path - The file's path relative to the repository root.
 * @returns The file's contents.
 */
function readRepositoryFile(path: string): string {
  return readFileSync(new URL(path, REPOSITORY_ROOT), 'utf8');
}

/**
 * Reads the author a package manifest publishes.
 *
 * @param path - The manifest's path relative to the repository root.
 * @returns The author field, or undefined when there is none.
 * @throws Error when the manifest is not a JSON object.
 */
function readAuthor(path: string): unknown {
  const manifest: unknown = JSON.parse(readRepositoryFile(path));
  if (typeof manifest !== 'object' || manifest === null) {
    throw new Error(`${path} is not an object`);
  }
  return 'author' in manifest ? manifest.author : undefined;
}

describe('company identity', () => {
  it.each(manifestPaths)('names WebbPulse as the author in %s', (path) => {
    const author = readAuthor(path);
    expect(author).toBe(COMPANY_AUTHOR);
    expect(author).not.toMatch(PERSONAL_MENTION);
  });

  it.each(readmePaths)('names no individual in %s', (path) => {
    expect(readRepositoryFile(path)).not.toMatch(PERSONAL_MENTION);
  });

  it('names no individual in any shipped source file', () => {
    expect(shippedSourcePaths).toContain('packages/app-shell/src/legal.tsx');
    expect(
      shippedSourcePaths.filter((path) =>
        PERSONAL_MENTION.test(readRepositoryFile(path))
      )
    ).toEqual([]);
  });

  it('adds no individual to the default footer or contact copy', () => {
    const html = renderToString(
      createElement(LegalPage, {
        title: 'Contact',
        effectiveDate: 'December 27, 2026',
        contactEmail: 'support@webbpulse.com',
        children: [
          createElement(ContactLink, { key: 'contact' }),
          createElement(LegalFooter, {
            key: 'footer',
            links: [{ href: '/privacy', label: 'Privacy' }],
          }),
        ],
      })
    );
    expect(html).toContain('href="mailto:support@webbpulse.com"');
    expect(html).toContain('<footer>');
    expect(html).not.toMatch(PERSONAL_MENTION);
  });
});
