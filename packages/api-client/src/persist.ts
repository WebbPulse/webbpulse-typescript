/**
 * Durable storage for the polled query cache, so a reload can paint what was
 * last read before the network answers. Framework free: the React entry's
 * `persistPolledQueryCache` decides what to write and when, and this module
 * only reads and writes records. Nothing here runs until a store is created.
 */

/** One persisted cache entry. */
export interface PersistedQuery {
  /** The serialised query key, as `serializeQueryKey` builds it. */
  key: string;
  /** The data last read for the key. Must survive a structured clone. */
  data: unknown;
  /** The ETag the data was read with, or undefined. */
  etag: string | undefined;
  /** When the data was last read or revalidated, in epoch milliseconds. */
  fetchedAt: number;
  /** The caller's schema version the record was written under. */
  version: string | number;
}

/**
 * Where persisted entries live, grouped by a caller-chosen namespace such as
 * the user and workspace. Any method may reject; the persister treats a
 * rejection as storage being unavailable and carries on in memory.
 */
export interface QueryCacheStore {
  /** Every record held under `namespace`. */
  load(namespace: string): Promise<PersistedQuery[]>;
  /** Writes `queries` under `namespace`, replacing records on the same key. */
  save(namespace: string, queries: readonly PersistedQuery[]): Promise<void>;
  /** Deletes the records on `keys` under `namespace`. */
  remove(namespace: string, keys: readonly string[]): Promise<void>;
  /** Deletes every record under `namespace`, leaving other namespaces alone. */
  clear(namespace: string): Promise<void>;
  /**
   * Every namespace holding at least one record. Optional for a custom store;
   * without it and {@link QueryCacheStore.clearAll} nothing can clear every
   * namespace at once.
   */
  listNamespaces?(): Promise<string[]>;
  /**
   * Deletes every record in every namespace, for sign-out. Optional for a
   * custom store; without it, clearing everything clears each namespace
   * {@link QueryCacheStore.listNamespaces} returns.
   */
  clearAll?(): Promise<void>;
}

/** The IndexedDB database the default store opens. */
export const QUERY_CACHE_DATABASE_NAME = 'webbpulse-query-cache';

const OBJECT_STORE = 'queries';
const NAMESPACE_INDEX = 'namespace';
const DATABASE_VERSION = 1;

/** The key of the one row that names the session stores may use. */
const SESSION_MARKER_KEY: [string, string] = ['@@session', 'marker'];

/** The row naming the current session. There is none once everything is cleared. */
interface SessionMarker {
  namespace: string;
  key: string;
  /** The id {@link beginQueryCacheSession} was given. */
  id: string;
}

/**
 * The call was refused because its session is not the current one: it ended,
 * here or in another tab, or never began, or the namespace is not one it
 * keeps. Nothing was read, written or deleted.
 */
export class QueryCacheSessionEndedError extends Error {
  constructor() {
    super('The session this query cache belongs to is not current.');
    this.name = 'QueryCacheSessionEndedError';
  }
}

/** Options for {@link createQueryCacheSessionStore}. */
export interface QueryCacheSessionOptions extends IndexedDbQueryStoreOptions {
  /**
   * The random id of this one sign-in, the same in every tab that shares it.
   * Never reuse one, not even when the same person signs in again.
   */
  id: string;
  /** Whether a namespace belongs to the person signed in. */
  keeps: (namespace: string) => boolean;
}

/** Options for {@link beginQueryCacheSession}. */
export interface BeginQueryCacheSessionOptions extends QueryCacheSessionOptions {
  /**
   * Whether `id` is still the browser's sign-in, read synchronously from a
   * record every tab shares, such as a local storage entry. It is called in
   * the transaction that begins the session. Sign-out must change that record
   * before it clears the cache, so a begin that was delayed or retried is
   * either refused here or cleared by the sign-out.
   */
  isCurrent: () => boolean;
}

/** Options for {@link createIndexedDbQueryStore}. */
export interface IndexedDbQueryStoreOptions {
  /** The database name. Defaults to {@link QUERY_CACHE_DATABASE_NAME}. */
  databaseName?: string;
  /** The IndexedDB factory. Defaults to `globalThis.indexedDB`. */
  indexedDB?: IDBFactory;
}

/** A record as it sits in the object store. */
interface StoredRecord extends PersistedQuery {
  namespace: string;
}

/**
 * The global IndexedDB factory, or undefined where it is missing or blocked.
 *
 * @returns The IndexedDB factory, or undefined.
 */
function globalFactory(): IDBFactory | undefined {
  try {
    return typeof globalThis.indexedDB === 'undefined'
      ? undefined
      : globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

/**
 * The error a failed request or transaction carries, or a generic one.
 *
 * @param error - The error the request or transaction carries.
 * @param message - The message to use when it carries none.
 * @returns The error to reject with.
 */
function failure(error: DOMException | null, message: string): Error {
  return error ?? new Error(message);
}

/**
 * Coerces a thrown value to an `Error`.
 *
 * @param thrown - The thrown value.
 * @returns The value itself when it is an Error, or an Error wrapping it.
 */
function asError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown));
}

/**
 * Aborts a transaction that may already have finished.
 *
 * @param transaction - The transaction to abort.
 */
function abortQuietly(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch {
    return;
  }
}

/**
 * Resolves with a request's result.
 *
 * @param request - The request to wait on.
 * @returns A promise of the request's result.
 */
function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(failure(request.error, 'IndexedDB request failed.'));
    };
  });
}

/**
 * Resolves once a transaction commits.
 *
 * @param transaction - The transaction to wait on.
 * @returns A promise that resolves on commit and rejects on abort or error.
 */
function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = () => {
      reject(failure(transaction.error, 'IndexedDB transaction failed.'));
    };
    transaction.onabort = () => {
      reject(failure(transaction.error, 'IndexedDB transaction aborted.'));
    };
  });
}

/**
 * Opens the database, creating the object store on first use.
 *
 * @param factory - The IndexedDB factory.
 * @param name - The database name.
 * @returns A promise of the open database.
 */
function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, DATABASE_VERSION);
    } catch (thrown) {
      reject(asError(thrown));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(OBJECT_STORE)) {
        const store = database.createObjectStore(OBJECT_STORE, {
          keyPath: ['namespace', 'key'],
        });
        store.createIndex(NAMESPACE_INDEX, 'namespace');
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
      };
      resolve(database);
    };
    request.onerror = () => {
      reject(failure(request.error, 'IndexedDB open failed.'));
    };
    request.onblocked = () => {
      reject(new Error('IndexedDB open was blocked.'));
    };
  });
}

/**
 * Whether a stored value has the shape of a record.
 *
 * @param value - The stored value.
 * @returns True when the value is a well-formed record.
 */
function isRecord(value: unknown): value is StoredRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    'key' in value &&
    typeof value.key === 'string' &&
    'fetchedAt' in value &&
    typeof value.fetchedAt === 'number' &&
    'version' in value &&
    (typeof value.version === 'string' || typeof value.version === 'number') &&
    (!('etag' in value) ||
      value.etag === undefined ||
      typeof value.etag === 'string')
  );
}

/**
 * Whether a stored value is the marker of the session with `id`.
 *
 * @param value - The stored value, undefined when there is no marker.
 * @param id - The session's id.
 * @returns True when the marker names that session.
 */
function isMarkerOf(value: unknown, id: string): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    value.id === id
  );
}

/**
 * The well-formed records among stored rows, without their namespace.
 *
 * @param rows - The stored rows.
 * @returns The records.
 */
function toQueries(rows: readonly unknown[]): PersistedQuery[] {
  return rows
    .filter(isRecord)
    .map(({ key, data, etag, fetchedAt, version }) => ({
      key,
      data,
      etag,
      fetchedAt,
      version,
    }));
}

/**
 * Puts every query under a namespace.
 *
 * @param store - The object store, in a read-write transaction.
 * @param namespace - The namespace to write under.
 * @param queries - The queries to store.
 */
function putQueries(
  store: IDBObjectStore,
  namespace: string,
  queries: readonly PersistedQuery[]
): void {
  for (const query of queries) {
    const record: StoredRecord = { ...query, namespace };
    store.put(record);
  }
}

/**
 * Deletes keys under a namespace.
 *
 * @param store - The object store, in a read-write transaction.
 * @param namespace - The namespace the keys live under.
 * @param keys - The keys to delete.
 */
function deleteKeys(
  store: IDBObjectStore,
  namespace: string,
  keys: readonly string[]
): void {
  for (const key of keys) {
    store.delete([namespace, key]);
  }
}

/**
 * Deletes a namespace's records through the namespace index.
 *
 * @param store - The object store, in a read-write transaction.
 * @param namespace - The namespace to clear.
 */
function deleteNamespace(store: IDBObjectStore, namespace: string): void {
  const request = store.index(NAMESPACE_INDEX).getAllKeys(namespace);
  request.onsuccess = () => {
    for (const key of request.result) {
      store.delete(key);
    }
  };
}

/**
 * Collects the distinct namespaces, leaving the session marker out.
 *
 * @param store - The object store.
 * @param found - Receives each namespace before the transaction completes.
 */
function collectNamespaces(store: IDBObjectStore, found: string[]): void {
  const request = store
    .index(NAMESPACE_INDEX)
    .openKeyCursor(null, 'nextunique');
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor === null) {
      return;
    }
    if (
      typeof cursor.key === 'string' &&
      cursor.key !== SESSION_MARKER_KEY[0]
    ) {
      found.push(cursor.key);
    }
    cursor.continue();
  };
}

/**
 * Makes one request and hands its result to `body` in the same transaction. A
 * throw from `body` aborts the transaction, so nothing it did is kept.
 *
 * @param database - The open database.
 * @param mode - The transaction mode.
 * @param first - Makes the request whose result `body` decides on.
 * @param body - Checks the result, then reads or writes the object store.
 * @returns A promise that resolves once the transaction commits.
 * @throws What `body` threw, or the transaction's own error.
 */
async function decideWithin<T>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  first: (store: IDBObjectStore) => IDBRequest<T>,
  body: (store: IDBObjectStore, result: T) => void
): Promise<void> {
  const transaction = database.transaction(OBJECT_STORE, mode);
  const store = transaction.objectStore(OBJECT_STORE);
  let refusal: Error | undefined;
  const request = first(store);
  request.onsuccess = () => {
    try {
      body(store, request.result);
    } catch (thrown) {
      refusal = asError(thrown);
      abortQuietly(transaction);
    }
  };
  try {
    await committed(transaction);
  } catch (thrown) {
    throw refusal ?? asError(thrown);
  }
}

/** The IndexedDB backed {@link QueryCacheStore}. */
class IndexedDbQueryStore implements Required<QueryCacheStore> {
  private readonly factory: IDBFactory;
  private readonly name: string;
  private connection: Promise<IDBDatabase> | undefined;

  constructor(factory: IDBFactory, name: string) {
    this.factory = factory;
    this.name = name;
  }

  /**
   * The open database, opened once and reopened after it closes.
   *
   * @returns A promise of the open database.
   */
  protected database(): Promise<IDBDatabase> {
    this.connection ??= openDatabase(this.factory, this.name).then(
      (database) => {
        database.onclose = () => {
          this.connection = undefined;
        };
        return database;
      },
      (thrown: unknown) => {
        this.connection = undefined;
        throw asError(thrown);
      }
    );
    return this.connection;
  }

  /**
   * Runs `body` in one read-write transaction and resolves once it commits. A
   * throw from `body`, such as a value that cannot be cloned, aborts the
   * transaction and rejects with that error.
   *
   * @param body - Writes into the object store.
   * @returns A promise that resolves once the transaction commits.
   */
  protected async write(body: (store: IDBObjectStore) => void): Promise<void> {
    const database = await this.database();
    const transaction = database.transaction(OBJECT_STORE, 'readwrite');
    const done = committed(transaction);
    try {
      body(transaction.objectStore(OBJECT_STORE));
    } catch (thrown) {
      done.catch(() => undefined);
      abortQuietly(transaction);
      throw asError(thrown);
    }
    return done;
  }

  /**
   * Reads every well-formed record under `namespace`.
   *
   * @param namespace - The namespace to read.
   * @returns The records under the namespace.
   */
  async load(namespace: string): Promise<PersistedQuery[]> {
    const database = await this.database();
    const transaction = database.transaction(OBJECT_STORE, 'readonly');
    const index = transaction.objectStore(OBJECT_STORE).index(NAMESPACE_INDEX);
    return toQueries(await settle<unknown[]>(index.getAll(namespace)));
  }

  /**
   * Puts every query in one transaction.
   *
   * @param namespace - The namespace to write under.
   * @param queries - The queries to store.
   * @returns A promise that resolves once the write commits.
   */
  save(namespace: string, queries: readonly PersistedQuery[]): Promise<void> {
    return this.write((store) => {
      putQueries(store, namespace, queries);
    });
  }

  /**
   * Deletes the keys in one transaction.
   *
   * @param namespace - The namespace the keys live under.
   * @param keys - The keys to delete.
   * @returns A promise that resolves once the delete commits.
   */
  remove(namespace: string, keys: readonly string[]): Promise<void> {
    return this.write((store) => {
      deleteKeys(store, namespace, keys);
    });
  }

  /**
   * Deletes the namespace's records through the namespace index.
   *
   * @param namespace - The namespace to clear.
   * @returns A promise that resolves once the delete commits.
   */
  clear(namespace: string): Promise<void> {
    return this.write((store) => {
      deleteNamespace(store, namespace);
    });
  }

  /**
   * Reads the distinct namespaces from the namespace index.
   *
   * @returns The namespaces with stored records.
   */
  async listNamespaces(): Promise<string[]> {
    const database = await this.database();
    const transaction = database.transaction(OBJECT_STORE, 'readonly');
    const found: string[] = [];
    collectNamespaces(transaction.objectStore(OBJECT_STORE), found);
    await committed(transaction);
    return found;
  }

  /**
   * Deletes every record and the session marker in one transaction, which ends
   * the current session in every tab.
   *
   * @returns A promise that resolves once the delete commits.
   */
  clearAll(): Promise<void> {
    return this.write((store) => {
      store.clear();
    });
  }
}

/**
 * A store that works only while its session is the current one. It compares the
 * session marker and never writes it. `clearAll` is not checked, so sign-out
 * always works.
 */
class SessionQueryStore extends IndexedDbQueryStore {
  private readonly id: string;
  private readonly keeps: (namespace: string) => boolean;

  constructor(
    factory: IDBFactory,
    name: string,
    options: QueryCacheSessionOptions
  ) {
    super(factory, name);
    this.id = options.id;
    this.keeps = options.keeps;
  }

  /**
   * Runs `body` only if this store's session is current, checked in the
   * transaction `body` uses.
   *
   * @param mode - The transaction mode.
   * @param body - Reads or writes the object store.
   * @returns A promise that resolves once the transaction commits.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  private async whileCurrent(
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore) => void
  ): Promise<void> {
    await decideWithin<unknown>(
      await this.database(),
      mode,
      (store) => store.get(SESSION_MARKER_KEY),
      (store, marker) => {
        if (!isMarkerOf(marker, this.id)) {
          throw new QueryCacheSessionEndedError();
        }
        body(store);
      }
    );
  }

  /**
   * Runs `body` like {@link whileCurrent}, for a namespace the session keeps.
   *
   * @param namespace - The namespace `body` uses.
   * @param mode - The transaction mode.
   * @param body - Reads or writes the object store.
   * @returns A promise that resolves once the transaction commits.
   * @throws QueryCacheSessionEndedError when the session is not current or
   *   does not keep the namespace.
   */
  private async within(
    namespace: string,
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore) => void
  ): Promise<void> {
    if (!this.keeps(namespace)) {
      throw new QueryCacheSessionEndedError();
    }
    await this.whileCurrent(mode, body);
  }

  /**
   * Reads a namespace's records in the transaction that checks the session.
   *
   * @param namespace - The namespace to read.
   * @returns Its records.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  override async load(namespace: string): Promise<PersistedQuery[]> {
    let rows: unknown[] = [];
    await this.within(namespace, 'readonly', (store) => {
      const request = store.index(NAMESPACE_INDEX).getAll(namespace);
      request.onsuccess = () => {
        rows = request.result;
      };
    });
    return toQueries(rows);
  }

  /**
   * Writes records in the transaction that checks the session.
   *
   * @param namespace - The namespace to write.
   * @param queries - The records.
   * @returns A promise that resolves once the write commits.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  override save(
    namespace: string,
    queries: readonly PersistedQuery[]
  ): Promise<void> {
    return this.within(namespace, 'readwrite', (store) => {
      putQueries(store, namespace, queries);
    });
  }

  /**
   * Deletes keys in the transaction that checks the session.
   *
   * @param namespace - The namespace the keys live under.
   * @param keys - The keys to delete.
   * @returns A promise that resolves once the delete commits.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  override remove(namespace: string, keys: readonly string[]): Promise<void> {
    return this.within(namespace, 'readwrite', (store) => {
      deleteKeys(store, namespace, keys);
    });
  }

  /**
   * Deletes a namespace's records in the transaction that checks the session.
   *
   * @param namespace - The namespace to clear.
   * @returns A promise that resolves once the delete commits.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  override clear(namespace: string): Promise<void> {
    return this.within(namespace, 'readwrite', (store) => {
      deleteNamespace(store, namespace);
    });
  }

  /**
   * Lists the namespaces in the transaction that checks the session.
   *
   * @returns The namespaces with stored records.
   * @throws QueryCacheSessionEndedError when the session is not current.
   */
  override async listNamespaces(): Promise<string[]> {
    const found: string[] = [];
    await this.whileCurrent('readonly', (store) => {
      collectNamespaces(store, found);
    });
    return found;
  }
}

/**
 * Makes one sign-in's session the current one, ending any other session in
 * every tab, and deletes every namespace `keeps` refuses. Call it after a
 * sign-in, or at page start once the server confirmed who is signed in, and
 * await it before using a {@link createQueryCacheSessionStore} store with the
 * same id. Beginning the current session again, as each tab does, leaves its
 * records in place.
 *
 * Does nothing without IndexedDB. After a rejection the session has not begun,
 * and its stores stay refused.
 *
 * @param options - The sign-in's id, its namespaces and the currency check.
 * @returns A promise that resolves once the session is current.
 * @throws QueryCacheSessionEndedError when `isCurrent` returns false.
 * @throws TypeError when the id is empty.
 */
export async function beginQueryCacheSession(
  options: BeginQueryCacheSessionOptions
): Promise<void> {
  const { id, keeps, isCurrent } = options;
  if (id === '') {
    throw new TypeError('A query cache session needs an id.');
  }
  const factory = options.indexedDB ?? globalFactory();
  if (factory === undefined) {
    return;
  }
  const database = await openDatabase(
    factory,
    options.databaseName ?? QUERY_CACHE_DATABASE_NAME
  );
  try {
    await decideWithin(
      database,
      'readwrite',
      (store) => store.getAllKeys(),
      (store, keys) => {
        if (!isCurrent()) {
          throw new QueryCacheSessionEndedError();
        }
        for (const key of keys) {
          const namespace: unknown = Array.isArray(key) ? key[0] : undefined;
          if (
            typeof namespace === 'string' &&
            namespace !== SESSION_MARKER_KEY[0] &&
            !keeps(namespace)
          ) {
            store.delete(key);
          }
        }
        const [namespace, key] = SESSION_MARKER_KEY;
        const marker: SessionMarker = { namespace, key, id };
        store.put(marker);
      }
    );
  } finally {
    database.close();
  }
}

/**
 * An IndexedDB store tied to one session, for `persistPolledQueryCache`. It
 * works only while the session {@link beginQueryCacheSession} began with the
 * same id is current, and never begins one itself.
 *
 * Every call except `clearAll` checks the session in the transaction it reads
 * or writes in, and rejects with {@link QueryCacheSessionEndedError} once any
 * tab cleared everything or began another session. A tab that was hidden,
 * frozen or offline at the time is refused when it wakes.
 *
 * @param options - The session's id, its namespaces and the database.
 * @returns The store, or undefined without IndexedDB.
 */
export function createQueryCacheSessionStore(
  options: QueryCacheSessionOptions
): Required<QueryCacheStore> | undefined {
  const factory = options.indexedDB ?? globalFactory();
  if (factory === undefined) {
    return undefined;
  }
  return new SessionQueryStore(
    factory,
    options.databaseName ?? QUERY_CACHE_DATABASE_NAME,
    options
  );
}

/**
 * The IndexedDB store, or undefined where IndexedDB is missing or blocked, as
 * during server rendering, so the caller stays memory only. The database is
 * opened on first use, not here.
 *
 * @param options - The database name and factory to use.
 * @returns The store, or undefined without IndexedDB.
 */
export function createIndexedDbQueryStore(
  options: IndexedDbQueryStoreOptions = {}
): Required<QueryCacheStore> | undefined {
  const factory = options.indexedDB ?? globalFactory();
  if (factory === undefined) {
    return undefined;
  }
  return new IndexedDbQueryStore(
    factory,
    options.databaseName ?? QUERY_CACHE_DATABASE_NAME
  );
}

/**
 * An in-memory {@link QueryCacheStore}, for tests and for a caller that wants
 * the persister's shape without durable storage.
 *
 * @returns The in-memory store.
 */
export function createMemoryQueryCacheStore(): Required<QueryCacheStore> {
  const namespaces = new Map<string, Map<string, PersistedQuery>>();
  const bucket = (namespace: string): Map<string, PersistedQuery> => {
    let held = namespaces.get(namespace);
    if (held === undefined) {
      held = new Map();
      namespaces.set(namespace, held);
    }
    return held;
  };
  return {
    load(namespace) {
      return Promise.resolve(
        [...(namespaces.get(namespace)?.values() ?? [])].map((query) => ({
          ...query,
        }))
      );
    },
    save(namespace, queries) {
      const held = bucket(namespace);
      for (const query of queries) {
        held.set(query.key, { ...query });
      }
      return Promise.resolve();
    },
    remove(namespace, keys) {
      const held = namespaces.get(namespace);
      for (const key of keys) {
        held?.delete(key);
      }
      return Promise.resolve();
    },
    clear(namespace) {
      namespaces.delete(namespace);
      return Promise.resolve();
    },
    listNamespaces() {
      return Promise.resolve(
        [...namespaces]
          .filter(([, held]) => held.size > 0)
          .map(([namespace]) => namespace)
      );
    },
    clearAll() {
      namespaces.clear();
      return Promise.resolve();
    },
  };
}
