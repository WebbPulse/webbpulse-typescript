/**
 * Framework free cursor paging: the page and fetcher contract the paged list
 * hooks share, and the loop that reads a run of pages one after another.
 */

/** What a page fetcher receives alongside the cursor. */
export interface PageFetchContext {
  /**
   * Aborts when the read is superseded by a key change, a refetch or unmount,
   * or when the caller's own signal aborts. Pass it straight to the client.
   */
  signal: AbortSignal;
}

/**
 * One page of a cursor paged list. Map the backend's body into it, for
 * example `{ items: body.issues, nextCursor: body.next_cursor }`. A null,
 * undefined or empty `nextCursor` means this was the last page.
 */
export interface CursorPage<T> {
  /** The rows on this page, in order. */
  items: readonly T[];
  /** The cursor that reads the page after this one, or nothing at the end. */
  nextCursor: string | null | undefined;
}

/**
 * Reads one page. `cursor` is undefined for page one and the previous page's
 * `nextCursor` after that.
 */
export type PageFetcher<T> = (
  cursor: string | undefined,
  context: PageFetchContext
) => Promise<CursorPage<T>>;

/**
 * Why a caller needs every page rather than the first. A string literal union
 * on purpose: adding a reason is a reviewed change to this package, not a
 * free-text escape hatch at the call site.
 *
 * - `export`: writing the whole set to a file or the clipboard.
 * - `bulk-edit`: applying one change to every matching row.
 * - `client-side-aggregate`: a count, sum or chart the backend cannot compute.
 * - `completeness-critical`: a view that is wrong, not merely short, when
 *   rows are missing, such as a picker that must offer every option.
 */
export type FullFetchReason =
  'export' | 'bulk-edit' | 'client-side-aggregate' | 'completeness-critical';

/**
 * The cursor to read next, or undefined when the list has ended. A page that
 * hands back a cursor already read with also ends the list, so a backend that
 * repeats itself cannot spin a drain forever.
 *
 * @param page - The page just read.
 * @param readWith - Every cursor a page has been read with so far.
 * @returns The next cursor, or undefined at the end.
 */
export function nextCursorOf<T>(
  page: CursorPage<T>,
  readWith: ReadonlySet<string | undefined>
): string | undefined {
  const next = page.nextCursor;
  if (typeof next !== 'string' || next === '' || readWith.has(next)) {
    return undefined;
  }
  return next;
}

/**
 * Appends a later page to the rows held. With a `getKey`, a row the page
 * repeats replaces the one held in place rather than appearing twice.
 *
 * @param held - The rows read so far.
 * @param page - The rows of the page just read.
 * @param getKey - The row identity, or undefined to append as is.
 * @returns The combined rows.
 */
export function appendPage<T>(
  held: readonly T[],
  page: readonly T[],
  getKey: ((item: T) => string) | undefined
): readonly T[] {
  if (getKey === undefined) {
    return [...held, ...page];
  }
  const incoming = new Map<string, T>();
  for (const item of page) {
    incoming.set(getKey(item), item);
  }
  const replaced = new Set<string>();
  const kept = held.map((item) => {
    const key = getKey(item);
    const update = incoming.get(key);
    if (update === undefined) {
      return item;
    }
    replaced.add(key);
    return update;
  });
  const appended: T[] = [];
  for (const [key, item] of incoming) {
    if (!replaced.has(key)) {
      appended.push(item);
    }
  }
  return [...kept, ...appended];
}

/** A run of pages read from page one, as {@link collectPages} returns it. */
export interface CollectedPages<T> {
  /** Every row read, page one first. */
  items: readonly T[];
  /** The cursor of the page after the last one read, or undefined at the end. */
  nextCursor: string | undefined;
  /** How many pages were read. */
  pageCount: number;
  /** The cursor the last page was read with, or undefined for page one. */
  lastCursor: string | undefined;
}

/**
 * Reads pages from page one, one after another, until the list ends or
 * `maxPages` have been read. Stops at a cursor already read with, and throws
 * the signal's reason as soon as it aborts.
 *
 * @param fetchPage - Reads one page.
 * @param signal - Aborts the run.
 * @param maxPages - The most pages to read; Infinity for no limit.
 * @param getKey - The row identity, so a repeated row replaces the one held.
 * @returns The rows and where the run stopped.
 * @throws The signal's reason when it aborts, or whatever `fetchPage` throws.
 */
export async function collectPages<T>(
  fetchPage: PageFetcher<T>,
  signal: AbortSignal,
  maxPages: number,
  getKey: ((item: T) => string) | undefined
): Promise<CollectedPages<T>> {
  const readWith = new Set<string | undefined>();
  let items: readonly T[] = [];
  let next: string | undefined;
  let lastCursor: string | undefined;
  let pageCount = 0;
  do {
    signal.throwIfAborted();
    readWith.add(next);
    lastCursor = next;
    const page = await fetchPage(next, { signal });
    signal.throwIfAborted();
    items = appendPage(items, page.items, getKey);
    pageCount += 1;
    next = nextCursorOf(page, readWith);
  } while (next !== undefined && pageCount < maxPages);
  return { items, nextCursor: next, pageCount, lastCursor };
}
