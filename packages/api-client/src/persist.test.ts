import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApiClient } from './client.js';
import {
  configureReachability,
  isOnline,
  reportNetworkFailure,
  reportNetworkSuccess,
  subscribeToOnline,
} from './online.js';
import {
  createIndexedDbQueryStore,
  createMemoryQueryCacheStore,
  createQueryCacheSession,
  QueryCacheSessionEndedError,
  type PersistedQuery,
  type QueryCacheStore,
} from './persist.js';

/** A record with the given key and read time. */
function record(key: string, fetchedAt = 1_000): PersistedQuery {
  return { key, data: { key }, etag: `W/"${key}"`, fetchedAt, version: 1 };
}

/** A fresh IndexedDB store on its own fake factory. */
function indexedDbStore(): Required<QueryCacheStore> {
  const store = createIndexedDbQueryStore({ indexedDB: new IDBFactory() });
  if (store === undefined) {
    throw new Error('expected a store');
  }
  return store;
}

/** Sorts records by key so assertions do not depend on store order. */
function byKey(records: PersistedQuery[]): PersistedQuery[] {
  return [...records].sort((a, b) => a.key.localeCompare(b.key));
}

describe('createIndexedDbQueryStore', () => {
  it('is undefined without IndexedDB, as during server rendering', () => {
    expect(globalThis.indexedDB).toBeUndefined();
    expect(createIndexedDbQueryStore()).toBeUndefined();
  });

  it('round trips records under a namespace', async () => {
    const store = indexedDbStore();
    await store.save('u1:w1', [record('a'), record('["issues",1]', 2_000)]);

    expect(byKey(await store.load('u1:w1'))).toEqual([
      record('["issues",1]', 2_000),
      record('a'),
    ]);
  });

  it('replaces a record on the same key', async () => {
    const store = indexedDbStore();
    await store.save('ns', [record('a', 1)]);
    await store.save('ns', [record('a', 2)]);

    expect(await store.load('ns')).toEqual([record('a', 2)]);
  });

  it('keeps namespaces apart on load, remove and clear', async () => {
    const store = indexedDbStore();
    await store.save('one', [record('a'), record('b')]);
    await store.save('two', [record('a')]);

    await store.remove('one', ['a']);
    expect(await store.load('one')).toEqual([record('b')]);
    expect(await store.load('two')).toEqual([record('a')]);

    await store.clear('two');
    expect(await store.load('two')).toEqual([]);
    expect(await store.load('one')).toEqual([record('b')]);
  });

  it('lists every namespace once and clears them all', async () => {
    const store = indexedDbStore();
    expect(await store.listNamespaces()).toEqual([]);
    await store.save('one', [record('a'), record('b')]);
    await store.save('two', [record('a')]);

    expect((await store.listNamespaces()).sort()).toEqual(['one', 'two']);

    await store.clearAll();
    expect(await store.listNamespaces()).toEqual([]);
    expect(await store.load('one')).toEqual([]);
    expect(await store.load('two')).toEqual([]);
  });

  it('rejects a value that cannot be cloned without losing the store', async () => {
    const store = indexedDbStore();
    await store.save('ns', [record('a')]);

    await expect(
      store.save('ns', [{ ...record('b'), data: () => undefined }])
    ).rejects.toThrow();
    expect(await store.load('ns')).toEqual([record('a')]);
  });

  it('rejects every call when the database cannot be opened', async () => {
    const factory = new IDBFactory();
    factory.open = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    const store = createIndexedDbQueryStore({ indexedDB: factory });

    await expect(store?.load('ns')).rejects.toThrow('blocked');
    await expect(store?.save('ns', [record('a')])).rejects.toThrow('blocked');
  });
});

describe('createMemoryQueryCacheStore', () => {
  it('round trips, removes and clears per namespace', async () => {
    const store = createMemoryQueryCacheStore();
    await store.save('one', [record('a'), record('b')]);
    await store.save('two', [record('a')]);
    await store.remove('one', ['b']);
    await store.clear('two');

    expect(await store.load('one')).toEqual([record('a')]);
    expect(await store.load('two')).toEqual([]);
  });

  it('lists only namespaces holding records and clears them all', async () => {
    const store = createMemoryQueryCacheStore();
    await store.save('one', [record('a')]);
    await store.save('two', [record('a')]);
    await store.remove('two', ['a']);

    expect(await store.listNamespaces()).toEqual(['one']);

    await store.clearAll();
    expect(await store.listNamespaces()).toEqual([]);
    expect(await store.load('one')).toEqual([]);
  });
});

describe('online signal', () => {
  beforeEach(() => {
    configureReachability({ graceMs: 0, probe: false });
  });

  afterEach(() => {
    reportNetworkSuccess();
    configureReachability();
  });

  it('goes offline on a network failure and back on a response', () => {
    reportNetworkSuccess();
    const seen: boolean[] = [];
    const unsubscribe = subscribeToOnline((online) => seen.push(online));

    expect(isOnline()).toBe(true);
    reportNetworkFailure();
    reportNetworkFailure();
    expect(isOnline()).toBe(false);
    reportNetworkSuccess();
    reportNetworkSuccess();
    expect(isOnline()).toBe(true);
    expect(seen).toEqual([false, true]);

    unsubscribe();
  });

  it('is fed by the client on network failures and responses', async () => {
    reportNetworkSuccess();
    let fail = true;
    const client = createApiClient({
      baseUrl: 'https://api.test',
      retries: 0,
      fetch: () =>
        fail
          ? Promise.reject(new TypeError('Failed to fetch'))
          : Promise.resolve(new Response(null, { status: 503 })),
    });

    await expect(client.get('/x')).rejects.toThrow();
    expect(isOnline()).toBe(false);

    fail = false;
    await expect(client.get('/x')).rejects.toThrow();
    expect(isOnline()).toBe(true);
  });
});

describe('createQueryCacheSession', () => {
  let factory: IDBFactory;

  /** One tab's session store for a person, on the shared factory. */
  const tab = (owner: string): Required<QueryCacheStore> => {
    const store = createQueryCacheSession({
      owner,
      keeps: (namespace) => namespace.startsWith(`${owner}:`),
      indexedDB: factory,
    });
    if (store === undefined) {
      throw new Error('expected a store');
    }
    return store;
  };

  /** The plain store on the same database, as sign-out and older builds use. */
  const plain = (): Required<QueryCacheStore> => {
    const store = createIndexedDbQueryStore({ indexedDB: factory });
    if (store === undefined) {
      throw new Error('expected a store');
    }
    return store;
  };

  beforeEach(() => {
    factory = new IDBFactory();
  });

  it('is undefined without IndexedDB', () => {
    expect(
      createQueryCacheSession({ owner: 'u1', keeps: () => true })
    ).toBeUndefined();
  });

  it('shares one session between the tabs of one person', async () => {
    const first = tab('u1');
    const second = tab('u1');
    await first.save('u1:w1', [record('a')]);
    await second.save('u1:w1', [record('b')]);

    expect(byKey(await first.load('u1:w1'))).toEqual([
      record('a'),
      record('b'),
    ]);
  });

  it('refuses a write from a tab that slept through the sign-out', async () => {
    const asleep = tab('u1');
    await asleep.save('u1:w1', [record('a')]);

    await plain().clearAll();

    await expect(asleep.save('u1:w1', [record('a')])).rejects.toBeInstanceOf(
      QueryCacheSessionEndedError
    );
    await expect(asleep.load('u1:w1')).rejects.toBeInstanceOf(
      QueryCacheSessionEndedError
    );
    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('keeps refusing after the same person signs in again', async () => {
    const asleep = tab('u1');
    await asleep.load('u1:w1');
    await plain().clearAll();
    const fresh = tab('u1');
    await fresh.save('u1:w1', [record('new')]);

    await expect(asleep.save('u1:w1', [record('old')])).rejects.toBeInstanceOf(
      QueryCacheSessionEndedError
    );
    expect(await fresh.load('u1:w1')).toEqual([record('new')]);
  });

  it('refuses the first person once a second one has signed in', async () => {
    const first = tab('u1');
    await first.save('u1:w1', [record('a')]);
    const second = tab('u2');
    await second.save('u2:w1', [record('b')]);

    await expect(first.save('u1:w1', [record('a')])).rejects.toBeInstanceOf(
      QueryCacheSessionEndedError
    );
    expect(await plain().listNamespaces()).toEqual(['u2:w1']);
  });

  it('leaves nothing behind when a write races the sign-out', async () => {
    const other = tab('u1');
    await other.load('u1:w1');

    await Promise.allSettled([
      other.save('u1:w1', [record('a')]),
      plain().clearAll(),
      other.save('u1:w1', [record('b')]),
    ]);

    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('deletes what earlier people left when a session begins', async () => {
    await plain().save('u1:w1', [record('a')]);
    await plain().save('u2:w1', [record('b')]);

    expect(await tab('u2').load('u2:w1')).toEqual([record('b')]);
    expect(await plain().listNamespaces()).toEqual(['u2:w1']);
  });

  it("refuses a namespace that is not the owner's", async () => {
    await expect(tab('u1').save('u2:w1', [record('a')])).rejects.toBeInstanceOf(
      QueryCacheSessionEndedError
    );
  });

  it('rejects with the cause when a value cannot be stored', async () => {
    const store = tab('u1');
    await expect(
      store.save('u1:w1', [{ ...record('a'), data: () => undefined }])
    ).rejects.toMatchObject({ name: 'DataCloneError' });
    await store.save('u1:w1', [record('b')]);
    expect(await store.load('u1:w1')).toEqual([record('b')]);
  });

  it('removes and clears like the plain store', async () => {
    const store = tab('u1');
    await store.save('u1:w1', [record('a'), record('b')]);
    await store.remove('u1:w1', ['a']);
    expect(await store.load('u1:w1')).toEqual([record('b')]);
    await store.clear('u1:w1');
    expect(await store.load('u1:w1')).toEqual([]);
  });
});
