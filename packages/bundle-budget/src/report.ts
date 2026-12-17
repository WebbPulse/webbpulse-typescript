/**
 * Renders a budget report as a markdown table for logs and step summaries.
 */

import type { BudgetKind, BudgetReport } from './check.js';
import { formatSize } from './size.js';

const KIND_LABEL: Readonly<Record<BudgetKind, string>> = {
  initial: 'Initial',
  perChunk: 'Per chunk',
  total: 'Total',
  route: 'Route',
};

/**
 * Escapes a value for a markdown table cell.
 *
 * @param text - The raw cell text.
 * @returns The text with pipes and backticks made safe.
 */
function cell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('`', "'");
}

/**
 * Renders the report as a markdown section with a heading, verdict and table.
 *
 * @param report - The report to render.
 * @returns Markdown ending in a newline.
 */
export function renderMarkdown(report: BudgetReport): string {
  const verdict = report.ok
    ? 'Every bundle budget passed.'
    : `${String(report.results.filter((entry) => !entry.ok).length)} bundle budget(s) exceeded.`;
  const rows = report.results.map((entry) =>
    [
      '',
      entry.ok ? 'pass' : '**FAIL**',
      KIND_LABEL[entry.kind],
      `\`${cell(entry.subject)}\``,
      formatSize(entry.actual),
      formatSize(entry.limit),
      cell(entry.detail ?? ''),
      '',
    ]
      .join(' | ')
      .trim()
  );
  return [
    '## Bundle budget',
    '',
    verdict,
    '',
    '| Status | Budget | Subject | Brotli | Limit | Detail |',
    '| --- | --- | --- | ---: | ---: | --- |',
    ...rows,
    '',
  ].join('\n');
}
