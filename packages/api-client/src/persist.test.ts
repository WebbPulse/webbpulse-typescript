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
  beginQueryCacheSession,
  createIndexedDbQueryStore,
  createMemoryQueryCacheStore,
  createQueryCacheSessionStore,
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

describe('query cache sessions', () => {
  let factory: IDBFactory;
  /** The sign-in every tab of this browser sees, as local storage holds it. */
  let signedIn: string | null;

  /** Whether a namespace belongs to a person. */
  const keepsFor =
    (owner: string) =>
    (namespace: string): boolean =>
      namespace.startsWith(`${owner}:`);

  /** One tab's store for a sign-in, on the shared factory. */
  const tab = (owner: string, id: string): Required<QueryCacheStore> => {
    const store = createQueryCacheSessionStore({
      id,
      keeps: keepsFor(owner),
      indexedDB: factory,
    });
    if (store === undefined) {
      throw new Error('expected a store');
    }
    return store;
  };

  /** Begins a sign-in's session if the browser is still signed in with it. */
  const begin = (owner: string, id: string): Promise<void> =>
    beginQueryCacheSession({
      id,
      keeps: keepsFor(owner),
      isCurrent: () => signedIn === id,
      indexedDB: factory,
    });

  /** Signs a person in and returns their tab's store. */
  const signIn = async (
    owner: string,
    id: string
  ): Promise<Required<QueryCacheStore>> => {
    signedIn = id;
    await begin(owner, id);
    return tab(owner, id);
  };

  /** The plain store on the same database, as sign-out uses. */
  const plain = (): Required<QueryCacheStore> => {
    const store = createIndexedDbQueryStore({ indexedDB: factory });
    if (store === undefined) {
      throw new Error('expected a store');
    }
    return store;
  };

  /** Signs out: the shared record first, then the cache. */
  const signOut = (): Promise<void> => {
    signedIn = null;
    return plain().clearAll();
  };

  /** Makes the next open of the database fail. */
  const failNextOpen = (): void => {
    const open = factory.open.bind(factory);
    factory.open = () => {
      factory.open = open;
      throw new DOMException('blocked', 'SecurityError');
    };
  };

  /** Expects a call to be refused because its session is not current. */
  const expectRefused = (call: Promise<unknown>): Promise<void> =>
    expect(call).rejects.toBeInstanceOf(QueryCacheSessionEndedError);

  beforeEach(() => {
    factory = new IDBFactory();
    signedIn = null;
  });

  it('does nothing without IndexedDB', async () => {
    const session = { id: 's1', keeps: () => true };
    expect(createQueryCacheSessionStore(session)).toBeUndefined();
    await expect(
      beginQueryCacheSession({ ...session, isCurrent: () => true })
    ).resolves.toBeUndefined();
  });

  it('refuses an empty id', async () => {
    signedIn = '';
    await expect(begin('u1', '')).rejects.toBeInstanceOf(TypeError);
    await expectRefused(tab('u1', '').load('u1:w1'));
  });

  it('shares one session between the tabs of one sign-in', async () => {
    const first = await signIn('u1', 's1');
    await first.save('u1:w1', [record('a')]);
    const second = await signIn('u1', 's1');
    await second.save('u1:w1', [record('b')]);

    expect(byKey(await first.load('u1:w1'))).toEqual([
      record('a'),
      record('b'),
    ]);
    expect(await first.listNamespaces()).toEqual(['u1:w1']);
  });

  it('refuses every call of a store whose session never began', async () => {
    await plain().save('u1:w1', [record('a')]);
    const store = tab('u1', 's1');

    await expectRefused(store.load('u1:w1'));
    await expectRefused(store.save('u1:w1', [record('b')]));
    await expectRefused(store.remove('u1:w1', ['a']));
    await expectRefused(store.clear('u1:w1'));
    await expectRefused(store.listNamespaces());
    expect(await plain().load('u1:w1')).toEqual([record('a')]);
  });

  it('refuses a store first used after the sign-out', async () => {
    const unused = await signIn('u1', 's1');
    await signOut();

    await expectRefused(unused.save('u1:w1', [record('a')]));
    await expectRefused(unused.load('u1:w1'));
    expect(await plain().listNamespaces()).toEqual([]);
  });

  it("leaves the next person's session alone when first used late", async () => {
    const unused = await signIn('u1', 's1');
    await signOut();
    const next = await signIn('u2', 's2');
    await next.save('u2:w1', [record('b')]);

    await expectRefused(unused.load('u1:w1'));
    await expectRefused(unused.save('u1:w1', [record('a')]));
    await next.save('u2:w1', [record('c')]);
    expect(byKey(await next.load('u2:w1'))).toEqual([record('b'), record('c')]);
    expect(await plain().listNamespaces()).toEqual(['u2:w1']);
  });

  it('refuses a used store after the sign-out', async () => {
    const asleep = await signIn('u1', 's1');
    await asleep.save('u1:w1', [record('a')]);
    await signOut();

    await expectRefused(asleep.save('u1:w1', [record('a')]));
    await expectRefused(asleep.load('u1:w1'));
    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('keeps the rows of a later sign-in of the same person', async () => {
    const asleep = await signIn('u1', 's1');
    await asleep.save('u1:w1', [record('a')]);
    await signOut();
    const fresh = await signIn('u1', 's2');
    await fresh.save('u1:w1', [record('a', 2)]);

    await expectRefused(asleep.save('u1:w1', [record('a')]));
    await expectRefused(asleep.remove('u1:w1', ['a']));
    await expectRefused(asleep.clear('u1:w1'));
    expect(await fresh.load('u1:w1')).toEqual([record('a', 2)]);
  });

  it('refuses a retried begin after a failed one and a sign-out', async () => {
    signedIn = 's1';
    failNextOpen();
    await expect(begin('u1', 's1')).rejects.toThrow('blocked');
    await signOut();

    await expectRefused(begin('u1', 's1'));
    await expectRefused(tab('u1', 's1').save('u1:w1', [record('a')]));
    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('refuses a retried begin once the next person signed in', async () => {
    signedIn = 's1';
    failNextOpen();
    await expect(begin('u1', 's1')).rejects.toThrow('blocked');
    await signOut();
    const next = await signIn('u2', 's2');
    await next.save('u2:w1', [record('b')]);

    await expectRefused(begin('u1', 's1'));
    expect(await next.load('u2:w1')).toEqual([record('b')]);
  });

  it('refuses a store whose first call failed before the sign-out', async () => {
    const store = await signIn('u1', 's1');
    failNextOpen();
    await expect(store.load('u1:w1')).rejects.toThrow('blocked');
    await signOut();

    await expectRefused(store.save('u1:w1', [record('a')]));
    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('can begin again after a failure while still signed in', async () => {
    signedIn = 's1';
    failNextOpen();
    await expect(begin('u1', 's1')).rejects.toThrow('blocked');
    await begin('u1', 's1');

    const store = tab('u1', 's1');
    await store.save('u1:w1', [record('a')]);
    expect(await store.load('u1:w1')).toEqual([record('a')]);
  });

  it('leaves no session behind when a begin races the sign-out', async () => {
    signedIn = 's1';
    await Promise.allSettled([begin('u1', 's1'), signOut()]);

    await expectRefused(tab('u1', 's1').save('u1:w1', [record('a')]));
  });

  it('loads in the transaction that checks the session', async () => {
    const store = await signIn('u1', 's1');
    await store.save('u1:w1', [record('a')]);
    const other = plain();
    await other.listNamespaces();

    const [loaded] = await Promise.all([store.load('u1:w1'), other.clearAll()]);

    expect(loaded).toEqual([record('a')]);
    await expectRefused(store.load('u1:w1'));
  });

  it('leaves nothing behind when a write races the sign-out', async () => {
    const other = await signIn('u1', 's1');
    await other.load('u1:w1');

    await Promise.allSettled([
      other.save('u1:w1', [record('a')]),
      signOut(),
      other.save('u1:w1', [record('b')]),
    ]);

    expect(await plain().listNamespaces()).toEqual([]);
  });

  it('deletes what earlier people left when a session begins', async () => {
    await plain().save('u1:w1', [record('a')]);
    await plain().save('u2:w1', [record('b')]);

    const store = await signIn('u2', 's2');
    expect(await store.load('u2:w1')).toEqual([record('b')]);
    expect(await plain().listNamespaces()).toEqual(['u2:w1']);
  });

  it('changes nothing when a begin is refused or its check throws', async () => {
    const store = await signIn('u1', 's1');
    await store.save('u1:w1', [record('a')]);

    await expectRefused(begin('u2', 's2'));
    await expect(
      beginQueryCacheSession({
        id: 's2',
        keeps: () => {
          throw new Error('unreadable');
        },
        isCurrent: () => true,
        indexedDB: factory,
      })
    ).rejects.toThrow('unreadable');
    expect(await store.load('u1:w1')).toEqual([record('a')]);
  });

  it('refuses a namespace the session does not keep', async () => {
    const store = await signIn('u1', 's1');
    await plain().save('u2:w1', [record('b')]);

    await expectRefused(store.load('u2:w1'));
    await expectRefused(store.save('u2:w1', [record('a')]));
    await expectRefused(store.clear('u2:w1'));
    expect(await plain().load('u2:w1')).toEqual([record('b')]);
  });

  it('rejects with the cause when a value cannot be stored', async () => {
    const store = await signIn('u1', 's1');
    await expect(
      store.save('u1:w1', [{ ...record('a'), data: () => undefined }])
    ).rejects.toMatchObject({ name: 'DataCloneError' });
    await store.save('u1:w1', [record('b')]);
    expect(await store.load('u1:w1')).toEqual([record('b')]);
  });

  it('removes and clears like the plain store', async () => {
    const store = await signIn('u1', 's1');
    await store.save('u1:w1', [record('a'), record('b')]);
    await store.remove('u1:w1', ['a']);
    expect(await store.load('u1:w1')).toEqual([record('b')]);
    await store.clear('u1:w1');
    expect(await store.load('u1:w1')).toEqual([]);
  });

  it('ends the session through its own clearAll', async () => {
    const store = await signIn('u1', 's1');
    await store.save('u1:w1', [record('a')]);
    await store.clearAll();

    await expectRefused(store.load('u1:w1'));
    expect(await plain().listNamespaces()).toEqual([]);
  });
});
