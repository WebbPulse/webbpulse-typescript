interface Page {
  items: string[];
  next_cursor: string | null;
}

declare const apiClient: {
  get(
    path: string,
    options: { query: { cursor: string | null } }
  ): Promise<Page>;
};

/**
 * Reads every item by following the cursor.
 *
 * @returns every item.
 */
export async function readAll(): Promise<string[]> {
  const items: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await apiClient.get('/items', { query: { cursor } });
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor !== null);
  return items;
}
