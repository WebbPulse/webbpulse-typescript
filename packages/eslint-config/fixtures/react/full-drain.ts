interface Page {
  items: string[];
  next_cursor: string | null;
}

declare const apiClient: {
  get(
    path: string,
    options: { cursor: string | null; limit: number }
  ): Promise<Page>;
};

declare function useAllPages(options: { reason: string }): string[];

/**
 * Reads every item by following the cursor, a large page at a time.
 *
 * @returns every item.
 */
export async function readAll(): Promise<string[]> {
  const items: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await apiClient.get('/items', {
      cursor,
      limit: 500,
    });
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor !== null);
  return items;
}

/**
 * Reads every item from a cursor onward by calling itself with the next one.
 *
 * @param cursor - The cursor to start from.
 * @returns every item from the cursor onward.
 */
export async function readFrom(cursor: string | null): Promise<string[]> {
  const page = await apiClient.get('/items', { cursor, limit: 500 });
  if (page.next_cursor === null) {
    return page.items;
  }
  return [...page.items, ...(await readFrom(page.next_cursor))];
}

/**
 * Reads every row for a CSV export, which needs the whole collection.
 *
 * @returns every row.
 */
export async function exportRows(): Promise<string[]> {
  const rows: string[] = [];
  let cursor: string | null = null;
  // eslint-disable-next-line webbpulse-perf/no-full-drain -- the CSV export needs every row
  do {
    const page: Page = await apiClient.get('/rows', {
      cursor,
      limit: 500,
    });
    rows.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor !== null);
  return rows;
}

/**
 * Drains every row through the shared opt-in hook.
 *
 * @returns every row.
 */
export function useExportRows(): string[] {
  return useAllPages({ reason: 'export' });
}
