import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  WishlistSyncEngine,
  isDuplicateWishlistError,
  type WishlistDbError,
  type WishlistEngineOptions,
  type WishlistLock,
  type WishlistStorage,
  type WishlistStore,
} from '../../src/lib/wishlist-sync.ts';

function memoryStorage(initial: string[] = []): WishlistStorage & { snapshot: () => string[] } {
  let value = [...initial];
  let revision = 1;
  return {
    get: () => [...value],
    set: (ids) => {
      revision += 1;
      value = [...ids];
    },
    clear: () => {
      revision += 1;
      value = [];
    },
    getRevision: () => revision,
    snapshot: () => [...value],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function memoryLock(): WishlistLock {
  let tail = Promise.resolve();
  return {
    request<T>(callback: () => Promise<T>): Promise<T> {
      const run = tail.then(callback, callback);
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

function createStore(initial: Record<string, string[]> = {}) {
  const data = new Map<string, Set<string>>();
  const calls: string[] = [];

  for (const [userId, ids] of Object.entries(initial)) {
    data.set(userId, new Set(ids));
  }

  return {
    data,
    calls,
    async list(userId: string): Promise<string[]> {
      calls.push(`list:${userId}`);
      return [...(data.get(userId) ?? [])];
    },
    async insert(userId: string, productId: string): Promise<{ error: WishlistDbError | null }> {
      calls.push(`insert:${userId}:${productId}`);
      const ids = data.get(userId) ?? new Set<string>();
      ids.add(productId);
      data.set(userId, ids);
      return { error: null };
    },
    async remove(userId: string, productId: string): Promise<{ error: WishlistDbError | null }> {
      calls.push(`remove:${userId}:${productId}`);
      data.get(userId)?.delete(productId);
      return { error: null };
    },
    async clear(userId: string): Promise<{ error: WishlistDbError | null }> {
      calls.push(`clear:${userId}`);
      data.set(userId, new Set());
      return { error: null };
    },
  };
}

function makeEngine(
  store: WishlistStore,
  storage: WishlistStorage,
  overrides: Partial<WishlistEngineOptions> = {},
) {
  const state = { ids: [] as string[], hydrated: false };
  const engine = new WishlistSyncEngine({
    store,
    storage,
    lock: memoryLock(),
    onIdsChange: (ids) => {
      state.ids = [...ids];
    },
    onHydratedChange: (hydrated) => {
      state.hydrated = hydrated;
    },
    wait: async () => {},
    schedule: (callback) => {
      setImmediate(callback);
      return 0;
    },
    cancel: () => {},
    baseDelayMs: 0,
    ...overrides,
  });
  return { engine, state };
}

async function flush(rounds = 30): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.fail('condition was not met');
}

test('recognises only the wishlist unique constraint', () => {
  assert.equal(
    isDuplicateWishlistError({
      code: '23505',
      message: 'duplicate key value violates unique constraint "wishlist_user_id_product_id_key"',
    }),
    true,
  );
  assert.equal(
    isDuplicateWishlistError({ code: '23505', constraint: 'wishlist_user_id_product_id_key' }),
    true,
  );
  assert.equal(
    isDuplicateWishlistError({
      code: '23505',
      details: 'Key (user_id, product_id)=(...) already exists.',
      message: 'duplicate key value violates unique constraint "wishlist_user_id_product_id_key"',
    }),
    true,
  );
});

test('rejects unrelated duplicate-key errors', () => {
  assert.equal(isDuplicateWishlistError({ code: '23505' }), false);
  assert.equal(isDuplicateWishlistError({ code: '23505', message: 'duplicate key' }), false);
  assert.equal(
    isDuplicateWishlistError({ code: '23505', message: 'duplicate key value violates unique constraint "wishlist_user_id_product_id_key_extra"' }),
    false,
  );
  assert.equal(
    isDuplicateWishlistError({
      code: '23505',
      message: 'duplicate key value violates unique constraint "cart_items_user_id_product_id_size_id_color_id_key"',
    }),
    false,
  );
  assert.equal(
    isDuplicateWishlistError({
      code: '23505',
      details: 'Key (user_id, product_id)=(...) already exists.',
    }),
    false,
  );
});

test('serializes simultaneous cross-tab guest add and remove', async () => {
  const store = createStore();
  const storage = memoryStorage(['a']);
  const lock = memoryLock();
  const first = makeEngine(store, storage, { lock });
  const second = makeEngine(store, storage, { lock });

  first.engine.initialize(null);
  second.engine.initialize(null);
  await flush();

  await Promise.all([first.engine.toggle('a'), second.engine.toggle('i')]);
  first.engine.handleStorageChange();
  second.engine.handleStorageChange();
  await flush();

  assert.deepEqual(storage.snapshot(), ['i']);
  assert.deepEqual(first.state.ids, ['i']);
  assert.deepEqual(second.state.ids, ['i']);
});

test('serializes a cross-tab guest remove and re-add', async () => {
  const store = createStore();
  const storage = memoryStorage(['a', 'b']);
  const lock = memoryLock();
  const first = makeEngine(store, storage, { lock });
  const second = makeEngine(store, storage, { lock });

  first.engine.initialize(null);
  second.engine.initialize(null);
  await flush();

  await Promise.all([first.engine.toggle('a'), second.engine.toggle('a')]);
  first.engine.handleStorageChange();
  second.engine.handleStorageChange();
  await flush();

  assert.deepEqual(storage.snapshot(), ['b', 'a']);
  assert.deepEqual(first.state.ids, ['b', 'a']);
  assert.deepEqual(second.state.ids, ['b', 'a']);
});

test('serializes a cross-tab guest clear and toggle', async () => {
  const store = createStore();
  const storage = memoryStorage(['a', 'b']);
  const lock = memoryLock();
  const first = makeEngine(store, storage, { lock });
  const second = makeEngine(store, storage, { lock });

  first.engine.initialize(null);
  second.engine.initialize(null);
  await flush();

  await Promise.all([first.engine.clear(), second.engine.toggle('a')]);
  first.engine.handleStorageChange();
  second.engine.handleStorageChange();
  await flush();

  assert.deepEqual(storage.snapshot(), ['a']);
  assert.deepEqual(first.state.ids, ['a']);
  assert.deepEqual(second.state.ids, ['a']);
});

test('fails safely when the guest mutation lock is unavailable', async () => {
  const store = createStore();
  const storage = memoryStorage(['a']);
  const lock: WishlistLock = {
    request: async () => {
      throw new Error('lock unavailable');
    },
  };
  const { engine, state } = makeEngine(store, storage, { lock });

  engine.initialize(null);
  await flush();

  await assert.rejects(engine.toggle('i'), /lock unavailable/);
  assert.deepEqual(storage.snapshot(), ['a']);
  assert.deepEqual(state.ids, ['a']);
});

test('serializes concurrent toggles for the same product', async () => {
  const store = createStore();
  const { engine, state } = makeEngine(store, memoryStorage());

  engine.initialize('u1');
  await flush();

  await Promise.all([engine.toggle('p1'), engine.toggle('p1')]);
  await flush();

  assert.deepEqual(state.ids, []);
  assert.deepEqual(
    store.calls.filter((call) => call.startsWith('insert:') || call.startsWith('remove:')),
    ['insert:u1:p1', 'remove:u1:p1'],
  );
});

test('allows concurrent toggles for different products', async () => {
  const store = createStore();
  const { engine, state } = makeEngine(store, memoryStorage());

  engine.initialize('u1');
  await flush();

  await Promise.all([engine.toggle('p1'), engine.toggle('p2')]);
  await flush();

  assert.deepEqual(state.ids, ['p1', 'p2']);
  assert.deepEqual([...store.data.get('u1')!], ['p1', 'p2']);
});

test('serializes a toggle and remove for the same wishlist', async () => {
  const store = createStore({ u1: ['p1'] });
  const pending = deferred<{ error: WishlistDbError | null }>();
  let removeCalls = 0;

  store.remove = async (userId, productId) => {
    removeCalls += 1;
    store.calls.push(`remove:${userId}:${productId}`);
    if (removeCalls === 1) return pending.promise;
    return { error: null };
  };

  const { engine, state } = makeEngine(store, memoryStorage());
  engine.initialize('u1');
  await flush();

  const toggle = engine.toggle('p1');
  const remove = engine.remove('p1');

  await waitFor(() => removeCalls === 1);
  assert.equal(removeCalls, 1);

  pending.resolve({ error: null });
  await Promise.all([toggle, remove]);
  await flush();

  assert.equal(removeCalls, 2);
  assert.deepEqual(state.ids, []);
});

test('serializes a toggle and clear for the same wishlist', async () => {
  const store = createStore({ u1: ['p1', 'p2'] });
  const pending = deferred<{ error: WishlistDbError | null }>();
  let removeCalls = 0;
  let clearCalls = 0;

  store.remove = async (userId, productId) => {
    removeCalls += 1;
    store.calls.push(`remove:${userId}:${productId}`);
    if (removeCalls === 1) return pending.promise;
    return { error: null };
  };

  store.clear = async (userId) => {
    clearCalls += 1;
    store.calls.push(`clear:${userId}`);
    return { error: null };
  };

  const { engine, state } = makeEngine(store, memoryStorage());
  engine.initialize('u1');
  await flush();

  const toggle = engine.toggle('p1');
  const clear = engine.clear();

  await waitFor(() => removeCalls === 1);
  assert.equal(clearCalls, 0);

  pending.resolve({ error: null });
  await Promise.all([toggle, clear]);
  await flush();

  assert.equal(removeCalls, 1);
  assert.equal(clearCalls, 1);
  assert.deepEqual(state.ids, []);
  assert.deepEqual(store.calls.filter((call) => call.startsWith('remove:') || call.startsWith('clear:')), [
    'remove:u1:p1',
    'clear:u1',
  ]);
});

test('keeps two users isolated', async () => {
  const store = createStore({ u1: ['a'], u2: ['b'] });
  const storage = memoryStorage();
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await flush();
  assert.deepEqual(state.ids, ['a']);

  await engine.toggle('c');
  await flush();
  assert.deepEqual([...store.data.get('u1')!], ['a', 'c']);

  engine.handleIdentityChange('u2');
  await flush();
  assert.deepEqual(state.ids, ['b']);

  await engine.toggle('d');
  await flush();

  assert.deepEqual(state.ids, ['b', 'd']);
  assert.deepEqual([...store.data.get('u1')!], ['a', 'c']);
  assert.deepEqual([...store.data.get('u2')!], ['b', 'd']);
});

test('synchronizes guest wishlist entries to an account', async () => {
  const store = createStore();
  const storage = memoryStorage(['a', 'b']);
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await flush();

  assert.deepEqual([...store.data.get('u1')!], ['a', 'b']);
  assert.deepEqual(storage.snapshot(), []);
  assert.deepEqual(state.ids, ['a', 'b']);
});

test('retries a partial guest synchronization failure', async () => {
  const store = createStore();
  let failB = true;
  const originalInsert = store.insert.bind(store);

  store.insert = async (userId, productId) => {
    if (userId === 'u1' && productId === 'b' && failB) {
      store.calls.push(`insert:${userId}:${productId}`);
      failB = false;
      return { error: { code: '40001', message: 'serialization failure' } };
    }
    return originalInsert(userId, productId);
  };

  const storage = memoryStorage(['a', 'b']);
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await flush();

  assert.deepEqual([...store.data.get('u1')!], ['a', 'b']);
  assert.deepEqual(storage.snapshot(), []);
  assert.deepEqual(state.ids, ['a', 'b']);
  assert.deepEqual(
    store.calls.filter((call) => call.startsWith('insert:')),
    ['insert:u1:a', 'insert:u1:b', 'insert:u1:b'],
  );
});

test('treats a lost insert response as already synchronized', async () => {
  const store = createStore({ u1: ['a'] });
  const originalInsert = store.insert.bind(store);

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    if (userId === 'u1' && productId === 'a') {
      return {
        error: {
          code: '23505',
          message: 'duplicate key value violates unique constraint "wishlist_user_id_product_id_key"',
        },
      };
    }
    return originalInsert(userId, productId);
  };

  const storage = memoryStorage(['a']);
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await flush();

  assert.deepEqual(storage.snapshot(), []);
  assert.deepEqual(state.ids, ['a']);
  assert.deepEqual([...store.data.get('u1')!], ['a']);
});

test('syncs guest additions made during synchronization without losing them', async () => {
  const store = createStore();
  const pending = deferred<{ error: WishlistDbError | null }>();
  let insertCalls = 0;

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    const ids = store.data.get(userId) ?? new Set<string>();
    ids.add(productId);
    store.data.set(userId, ids);
    insertCalls += 1;
    if (insertCalls === 1) return pending.promise;
    return { error: null };
  };

  const storage = memoryStorage(['a']);
  const { engine } = makeEngine(store, storage);

  engine.initialize('u1');
  await waitFor(() => store.calls.includes('insert:u1:a'));

  storage.set(['a', 'c']);
  pending.resolve({ error: null });
  await flush();

  assert.deepEqual(storage.snapshot(), []);
  assert.deepEqual([...store.data.get('u1')!], ['a', 'c']);
});

test('does not discard an item removed and re-added during synchronization', async () => {
  const store = createStore();
  const pending = deferred<{ error: WishlistDbError | null }>();
  let insertCalls = 0;

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    insertCalls += 1;
    if (insertCalls === 1) {
      const ids = store.data.get(userId) ?? new Set<string>();
      ids.add(productId);
      store.data.set(userId, ids);
      return pending.promise;
    }
    return { error: { code: '42501', message: 'permission denied' } };
  };

  const storage = memoryStorage(['a']);
  const { engine } = makeEngine(store, storage);

  engine.initialize('u1');
  await waitFor(() => store.calls.includes('insert:u1:a'));

  storage.set([]);
  storage.set(['a']);
  pending.resolve({ error: null });
  await flush();

  assert.equal(insertCalls, 2);
  assert.deepEqual(storage.snapshot(), ['a']);
  assert.deepEqual([...store.data.get('u1')!], ['a']);
});

test('does not discard a concurrent guest addition when retry synchronization fails', async () => {
  const store = createStore();
  const pending = deferred<{ error: WishlistDbError | null }>();
  let insertCalls = 0;

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    insertCalls += 1;
    if (insertCalls === 1) {
      const ids = store.data.get(userId) ?? new Set<string>();
      ids.add(productId);
      store.data.set(userId, ids);
      return pending.promise;
    }
    return { error: { code: '42501', message: 'permission denied' } };
  };

  const storage = memoryStorage(['a']);
  const { engine } = makeEngine(store, storage);

  engine.initialize('u1');
  await waitFor(() => store.calls.includes('insert:u1:a'));

  storage.set(['a', 'c']);
  pending.resolve({ error: null });
  await flush();

  assert.equal(insertCalls, 2);
  assert.deepEqual(storage.snapshot(), ['a', 'c']);
  assert.deepEqual([...store.data.get('u1')!], ['a']);
});

test('does not let a logout-during-sync operation clear guest data', async () => {
  const store = createStore();
  const pending = deferred<{ error: WishlistDbError | null }>();

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    return pending.promise;
  };

  const storage = memoryStorage(['a']);
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await waitFor(() => store.calls.includes('insert:u1:a'));

  engine.handleIdentityChange(null);
  pending.resolve({ error: null });
  await flush();

  assert.deepEqual(storage.snapshot(), ['a']);
  assert.deepEqual(state.ids, ['a']);
  assert.equal(state.hydrated, true);
});

test('does not overwrite a toggle that races with initialization', async () => {
  const store = createStore();
  const firstList = deferred<string[]>();
  let listCalls = 0;

  store.list = async (userId) => {
    listCalls += 1;
    store.calls.push(`list:${userId}`);
    if (listCalls === 1) return firstList.promise;
    return [...(store.data.get(userId) ?? [])];
  };

  const { engine, state } = makeEngine(store, memoryStorage());

  engine.initialize('u1');
  await waitFor(() => listCalls === 1);

  await engine.toggle('p1');
  firstList.resolve([]);
  await flush();

  assert.deepEqual(state.ids, ['p1']);
  assert.ok(listCalls >= 2);
});

test('retries reconciliation after a transient load failure', async () => {
  const store = createStore({ u1: ['a'] });
  let listCalls = 0;

  store.list = async (userId) => {
    listCalls += 1;
    store.calls.push(`list:${userId}`);
    if (listCalls === 1) throw Object.assign(new Error('network unavailable'), { code: 'network' });
    return [...(store.data.get(userId) ?? [])];
  };

  const { engine, state } = makeEngine(store, memoryStorage());

  engine.initialize('u1');
  await flush();

  assert.deepEqual(state.ids, ['a']);
  assert.ok(listCalls >= 2);
});

test('stops stale work after unmount', async () => {
  const store = createStore();
  const pending = deferred<string[]>();

  store.list = async (userId) => {
    store.calls.push(`list:${userId}`);
    return pending.promise;
  };

  const { engine, state } = makeEngine(store, memoryStorage());

  engine.initialize('u1');
  await waitFor(() => store.calls.includes('list:u1'));

  engine.destroy();
  pending.resolve(['a']);
  await flush();

  assert.deepEqual(state.ids, []);
  assert.equal(state.hydrated, false);
});

test('preserves guest data when synchronization fails permanently', async () => {
  const store = createStore();

  store.insert = async (userId, productId) => {
    store.calls.push(`insert:${userId}:${productId}`);
    return { error: { code: '42501', message: 'permission denied' } };
  };

  const storage = memoryStorage(['a']);
  const { engine, state } = makeEngine(store, storage);

  engine.initialize('u1');
  await flush();

  assert.deepEqual(storage.snapshot(), ['a']);
  assert.deepEqual(state.ids, ['a']);
  assert.equal(state.hydrated, true);
});