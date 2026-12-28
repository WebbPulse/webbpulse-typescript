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
  /**
   * How many rows match the query, read from page one only. A paged list keeps
   * it in its cached snapshot, so `useInfiniteList` still has a total when it
   * mounts from a cached or prefetched page one.
   */
  total?: number | null;
  /** True when `total` is a floor rather than the exact count. */
  totalIsLowerBound?: boolean;
}

/** The server's row count for a list, as page one reported it. */
export interface PageCount {
  /** How many rows match the query, or null when the server did not count. */
  total: number | null;
  /** True when `total` is a floor rather than the exact count. */
  totalIsLowerBound: boolean;
}

/**
 * The row count a page carries, with an absent field read as not counted.
 *
 * @param page - The page, or a snapshot built from page one.
 * @returns The count.
 */
export function pageCountOf(
  page: Pick<CursorPage<unknown>, 'total' | 'totalIsLowerBound'>
): PageCount {
  return {
    total: page.total ?? null,
    totalIsLowerBound: page.totalIsLowerBound ?? false,
  };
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
  /** The row count page one reported. */
  count: PageCount;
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
  let count: PageCount = { total: null, totalIsLowerBound: false };
  do {
    signal.throwIfAborted();
    readWith.add(next);
    lastCursor = next;
    const page = await fetchPage(next, { signal });
    signal.throwIfAborted();
    if (next === undefined) {
      count = pageCountOf(page);
    }
    items = appendPage(items, page.items, getKey);
    pageCount += 1;
    next = nextCursorOf(page, readWith);
  } while (next !== undefined && pageCount < maxPages);
  return { items, nextCursor: next, pageCount, lastCursor, count };
}

/** Options for {@link readAllPages}. */
export interface ReadAllPagesOptions<T> {
  /** Why every page is read. Required, from the closed {@link FullFetchReason} set. */
  reason: FullFetchReason;
  /** Reads one page. */
  fetchPage: PageFetcher<T>;
  /** Aborts the read between pages and is passed to every page read. */
  signal?: AbortSignal;
  /**
   * The most pages to read. When the list has pages left past it, the read
   * rejects with a {@link PageLimitError}. Defaults to no limit.
   */
  maxPages?: number;
  /** The row identity, so a row a later page repeats replaces the one held. */
  getKey?: (item: T) => string;
}

/**
 * Thrown by {@link readAllPages} when the list has pages left once `maxPages`
 * have been read, so a capped read never passes for a complete one. Carries
 * what was read.
 */
export class PageLimitError<T> extends Error {
  /** The rows read before the cap. */
  readonly items: readonly T[];
  /** How many pages were read: the cap. */
  readonly pageCount: number;
  /** The cursor of the first page not read. */
  readonly nextCursor: string;
  /** The reason the read was made with. */
  readonly reason: FullFetchReason;

  /**
   * @param init - What was read, where it stopped and why it was read.
   */
  constructor(init: {
    items: readonly T[];
    pageCount: number;
    nextCursor: string;
    reason: FullFetchReason;
  }) {
    super(
      `Read ${String(init.pageCount)} pages for ${init.reason} and the list has more.`
    );
    this.name = 'PageLimitError';
    this.items = init.items;
    this.pageCount = init.pageCount;
    this.nextCursor = init.nextCursor;
    this.reason = init.reason;
    Object.setPrototypeOf(this, PageLimitError.prototype);
  }
}

/**
 * Reads every page of a cursor paged list, one after another, and resolves
 * with all the rows: the imperative twin of `useAllPages`, for a drain that
 * runs from a click or inside another read, such as an export. It costs a
 * request per page, so it demands a {@link FullFetchReason}. Stops at a cursor
 * already read with, so a server that repeats one cannot loop it.
 *
 * @param options - The reason, the page fetcher, and the optional signal,
 *   page cap and row identity.
 * @example
 * ```ts
 * const issues = await readAllPages({
 *   reason: 'export',
 *   fetchPage: readIssuePage,
 *   signal,
 * });
 * ```
 * @returns Every row, page one first.
 * @throws The signal's reason when it aborts, whatever `fetchPage` throws, or
 *   a {@link PageLimitError} when pages are left past `maxPages`.
 */
export async function readAllPages<T>(
  options: ReadAllPagesOptions<T>
): Promise<readonly T[]> {
  const { reason, fetchPage, signal, getKey } = options;
  const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY;
  const run = await collectPages(
    fetchPage,
    signal ?? new AbortController().signal,
    maxPages,
    getKey
  );
  if (run.nextCursor !== undefined) {
    throw new PageLimitError({
      items: run.items,
      pageCount: run.pageCount,
      nextCursor: run.nextCursor,
      reason,
    });
  }
  return run.items;
}
