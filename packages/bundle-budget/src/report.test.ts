import { describe, expect, it } from 'vitest';

import { renderMarkdown } from './report.js';

describe('renderMarkdown', () => {
  it('renders a passing report as a table', () => {
    expect(
      renderMarkdown({
        ok: true,
        results: [
          {
            kind: 'initial',
            subject: 'assets/index-a.js',
            actual: 150_000,
            limit: 180_000,
            ok: true,
            detail: '3 files',
          },
          {
            kind: 'total',
            subject: 'all chunks',
            actual: 900,
            limit: 1000,
            ok: true,
          },
        ],
      })
    ).toBe(
      [
        '## Bundle budget',
        '',
        'Every bundle budget passed.',
        '',
        '| Status | Budget | Subject | Brotli | Limit | Detail |',
        '| --- | --- | --- | ---: | ---: | --- |',
        '| pass | Initial | `assets/index-a.js` | 150.00 kB | 180.00 kB | 3 files |',
        '| pass | Total | `all chunks` | 900 B | 1.00 kB |  |',
        '',
      ].join('\n')
    );
  });

  it('counts failures and escapes table syntax in cells', () => {
    const markdown = renderMarkdown({
      ok: false,
      results: [
        {
          kind: 'route',
          subject: 'a|b`c',
          actual: 2,
          limit: 1,
          ok: false,
          detail: 'x|y',
        },
        { kind: 'perChunk', subject: 'big.js', actual: 5, limit: 1, ok: false },
      ],
    });
    expect(markdown).toContain('2 bundle budget(s) exceeded.');
    expect(markdown).toContain(
      "| **FAIL** | Route | `a\\|b'c` | 2 B | 1 B | x\\|y |"
    );
    expect(markdown).toContain('| **FAIL** | Per chunk | `big.js` |');
  });
});
