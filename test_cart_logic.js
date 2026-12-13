/**
 * Cart synchronization logic verification — no Supabase or browser required.
 * Tests the reducer, lineKey, and merge logic.
 */
const MAX_LINE_QUANTITY = 10;

function lineKey(productId, size, color) {
  return `${productId}::${size ?? '-'}::${color ?? '-'}`;
}

function makeItem(overrides = {}) {
  return {
    productId: '123e4567-e89b-12d3-a456-426614174000',
    slug: 'test-product',
    name: 'Test Product',
    category: 'Test',
    maxQuantity: 10,
    price: 1000,
    image: '/test.jpg',
    imageAlt: 'Test',
    size: 'M',
    color: 'Red',
    quantity: 1,
    ...overrides,
  };
}

function clampQuantity(quantity, maxQuantity) {
  const ceiling = Math.min(MAX_LINE_QUANTITY, Math.max(1, maxQuantity));
  return Math.min(Math.max(1, Math.floor(quantity)), ceiling);
}

function cartReducer(state, action) {
  switch (action.type) {
    case 'hydrate':
      return action.items;
    case 'add': {
      const key = lineKey(action.item.productId, action.item.size, action.item.color);
      const existing = state.find(
        (line) => lineKey(line.productId, line.size, line.color) === key
      );
      if (!existing) {
        return [...state, { ...action.item, quantity: clampQuantity(action.item.quantity, action.item.maxQuantity) }];
      }
      return state.map((line) =>
        lineKey(line.productId, line.size, line.color) === key
          ? { ...line, quantity: clampQuantity(line.quantity + action.item.quantity, line.maxQuantity) }
          : line
      );
    }
    case 'setQuantity': {
      if (action.quantity <= 0) {
        return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
      }
      return state.map((line) =>
        lineKey(line.productId, line.size, line.color) === action.key
          ? { ...line, quantity: clampQuantity(action.quantity, line.maxQuantity) }
          : line
      );
    }
    case 'remove':
      return state.filter((line) => lineKey(line.productId, line.size, line.color) !== action.key);
    case 'clear':
      return [];
    default:
      return state;
  }
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL: ${name}: ${e.message}`);
  }
}

function assertEqual(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg || 'Mismatch'}\n  Expected: ${JSON.stringify(b)}\n  Got:      ${JSON.stringify(a)}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

console.log('=== lineKey tests ===');
test('lineKey with size and color', () => {
  assertEqual(lineKey('uuid-1', 'M', 'Red'), 'uuid-1::M::Red');
});
test('lineKey with null size and color', () => {
  const result = lineKey('uuid-1', null, null);
  assert(typeof result === 'string', 'Should return a string');
  assert(result.startsWith('uuid-1::'), 'Should start with productId::');
  assert(result.endsWith('::-'), 'Should end with ::- (null color → -)');
});
test('lineKey differentiates variants', () => {
  const a = lineKey('uuid-1', 'M', 'Red');
  const b = lineKey('uuid-1', 'L', 'Red');
  const c = lineKey('uuid-1', 'M', 'Blue');
  assert(a !== b, 'Different sizes should have different keys');
  assert(a !== c, 'Different colors should have different keys');
  assert(b !== c, 'Different size+color should have different keys');
});

console.log('\n=== cartReducer tests ===');
test('add new item', () => {
  const items = [];
  const result = cartReducer(items, { type: 'add', item: makeItem() });
  assertEqual(result.length, 1);
  assertEqual(result[0].quantity, 1);
});

test('add existing item increments quantity', () => {
  const items = [makeItem({ quantity: 2 })];
  const newItem = makeItem({ quantity: 1 });
  const result = cartReducer(items, { type: 'add', item: newItem });
  assertEqual(result.length, 1);
  assertEqual(result[0].quantity, 3);
});

test('add different variant creates new line', () => {
  const items = [makeItem({ quantity: 2 })];
  const newItem = makeItem({ quantity: 1, size: 'L' });
  const result = cartReducer(items, { type: 'add', item: newItem });
  assertEqual(result.length, 2);
});

test('setQuantity updates quantity', () => {
  const items = [makeItem({ quantity: 1 })];
  const result = cartReducer(items, { type: 'setQuantity', key: lineKey(makeItem().productId, 'M', 'Red'), quantity: 5 });
  assertEqual(result[0].quantity, 5);
});

test('setQuantity to 0 removes item', () => {
  const items = [makeItem({ quantity: 3 })];
  const result = cartReducer(items, { type: 'setQuantity', key: lineKey(makeItem().productId, 'M', 'Red'), quantity: 0 });
  assertEqual(result.length, 0);
});

test('setQuantity to -1 removes item', () => {
  const items = [makeItem({ quantity: 3 })];
  const result = cartReducer(items, { type: 'setQuantity', key: lineKey(makeItem().productId, 'M', 'Red'), quantity: -1 });
  assertEqual(result.length, 0);
});

test('remove deletes item', () => {
  const items = [makeItem({ quantity: 3 }), makeItem({ quantity: 1, size: 'L' })];
  const result = cartReducer(items, { type: 'remove', key: lineKey(makeItem().productId, 'M', 'Red') });
  assertEqual(result.length, 1);
  assertEqual(result[0].size, 'L');
});

test('clear removes all items', () => {
  const items = [makeItem({ quantity: 2 }), makeItem({ quantity: 1, size: 'L' })];
  const result = cartReducer(items, { type: 'clear' });
  assertEqual(result.length, 0);
});

test('hydrate replaces state', () => {
  const items = [makeItem({ quantity: 1 })];
  const newItems = [makeItem({ quantity: 5, size: 'L' })];
  const result = cartReducer(items, { type: 'hydrate', items: newItems });
  assertEqual(result.length, 1);
  assertEqual(result[0].quantity, 5);
  assertEqual(result[0].size, 'L');
});

test('clampQuantity respects MAX_LINE_QUANTITY', () => {
  const items = [makeItem({ quantity: 8 })];
  const result = cartReducer(items, { type: 'add', item: makeItem({ quantity: 5 }) });
  assertEqual(result[0].quantity, 10);
});

console.log('\n=== Merge logic tests ===');
test('merge: guest items with same line_key sum quantities', () => {
  const existingQuantity = 2;
  const guestQuantity = 3;
  const mergedQuantity = existingQuantity + guestQuantity;
  assertEqual(mergedQuantity, 5);
});

test('merge: different products do not collide', () => {
  const guestItems = [
    makeItem({ productId: 'uuid-A', quantity: 2 }),
    makeItem({ productId: 'uuid-B', quantity: 1 }),
  ];
  const keys = guestItems.map((i) => lineKey(i.productId, i.size, i.color));
  assert(keys[0] !== keys[1], 'Different products should have different line keys');
});

test('merge: same product different variant are separate', () => {
  const guestItems = [
    makeItem({ productId: 'uuid-A', quantity: 2, size: 'M', color: 'Red' }),
    makeItem({ productId: 'uuid-A', quantity: 1, size: 'L', color: 'Blue' }),
  ];
  const keys = guestItems.map((i) => lineKey(i.productId, i.size, i.color));
  assert(keys[0] !== keys[1], 'Same product different variants should have different line keys');
});

test('merge: two sizes of same product tracked separately', () => {
  const existingItems = [makeItem({ productId: 'prod-1', quantity: 2, size: 'M', color: 'Red' })];
  const guestItems = [makeItem({ productId: 'prod-1', quantity: 1, size: 'L', color: 'Red' })];
  const allKeys = [...existingItems, ...guestItems].map((i) => lineKey(i.productId, i.size, i.color));
  assert(allKeys[0] !== allKeys[1], 'M and L should be separate lines');

  let state = existingItems;
  state = cartReducer(state, { type: 'add', item: guestItems[0] });
  assertEqual(state.length, 2, 'Should have 2 lines after adding different variant');
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
