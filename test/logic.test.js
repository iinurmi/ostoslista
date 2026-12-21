import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  categorize, cleanName, cleanQty, cleanText, editDistance, groupItems, isValidTimezone, formatEvent, normalizeText, parseItemInput, todayIn, truncateIp,
  validateOrder,
} from '../src/logic.js';
import { SEED_CATEGORIES, seedKeywords } from '../src/seed.js';

test('cleanText trims, collapses spaces and removes control characters', () => {
  assert.equal(cleanText('  a \n\t b  '), 'a b');
  assert.equal(cleanText('a\u0000b'), 'a b');
  assert.throws(() => cleanText('   '), /1-200/);
  assert.throws(() => cleanText(null), /required/);
  assert.throws(() => cleanText('x'.repeat(201)));
  assert.equal(cleanText('x'.repeat(200)).length, 200);
});

test('names are 1-32 characters', () => {
  assert.equal(cleanName(' Anna '), 'Anna');
  assert.throws(() => cleanName('x'.repeat(33)), (e) => e.status === 400);
});

test('todayIn uses the given time zone', () => {
  const lateUtc = new Date('2026-06-30T22:30:00Z'); // already 1 July in Helsinki (UTC+3)
  assert.equal(todayIn('Europe/Helsinki', lateUtc), '2026-07-01');
  assert.equal(todayIn('UTC', lateUtc), '2026-06-30');
  assert.ok(isValidTimezone('Europe/Helsinki'));
  assert.ok(!isValidTimezone('Nowhere/City'));
});

// ---------- shopping list ----------
const kw = () => {
  const ids = new Map(Object.keys(SEED_CATEGORIES).map((n, i) => [n, i + 1]));
  return { map: new Map(seedKeywords().map(([w, c]) => [w, ids.get(c)])), id: (n) => ids.get(n) };
};

test('the starter word list has no word in two categories', () => {
  const seen = new Map();
  for (const [w, c] of seedKeywords()) {
    assert.ok(!seen.has(w), `"${w}" is in both ${seen.get(w)} and ${c}`);
    seen.set(w, c);
    assert.equal(w, normalizeText(w));
  }
  assert.ok(seen.size > 300);
});

test('normalizeText lower-cases and strips punctuation', () => {
  assert.equal(normalizeText('  Brie-Juusto!  '), 'brie-juusto');
  assert.equal(normalizeText('MAITO,  1l'), 'maito 1l');
  assert.equal(normalizeText('Äidinmaidonkorvike'), 'äidinmaidonkorvike');
});

test('parseItemInput splits quantity from the name', () => {
  const p = (s) => parseItemInput(s);
  assert.deepEqual(p('maito'), { text: 'maito', qty: null });
  assert.deepEqual(p('2 maito'), { text: 'maito', qty: '2' });
  assert.deepEqual(p('2x maito'), { text: 'maito', qty: '2' });
  assert.deepEqual(p('1,5 kg perunat'), { text: 'perunat', qty: '1,5 kg' });
  assert.deepEqual(p('maito 1l'), { text: 'maito', qty: '1 l' });
  assert.deepEqual(p('Pepsi max 1,5L'), { text: 'Pepsi max', qty: '1,5 l' });
  assert.deepEqual(p('banaanit x3'), { text: 'banaanit', qty: '3' });
  assert.deepEqual(p('kananmunat 10 kpl'), { text: 'kananmunat', qty: '10 kpl' });
  assert.deepEqual(p('7up'), { text: '7up', qty: null });
  assert.deepEqual(p('2'), { text: '2', qty: null });
  assert.throws(() => p('  '), (e) => e.status === 400);
});

test('cleanQty allows empty and limits length', () => {
  assert.equal(cleanQty(''), null);
  assert.equal(cleanQty(null), null);
  assert.equal(cleanQty(' 2  kpl '), '2 kpl');
  assert.throws(() => cleanQty('x'.repeat(21)), (e) => e.status === 400);
  assert.throws(() => cleanQty(5), (e) => e.status === 400);
});

test('categorize finds the category for common ways of writing things', () => {
  const { map, id } = kw();
  const cat = (s) => categorize(s, map);
  assert.equal(cat('juusto').categoryId, id('Juustot'));
  assert.equal(cat('Juusto').via, 'exact');
  assert.equal(cat('brie').categoryId, id('Juustot'));
  assert.equal(cat('bri juusto').categoryId, id('Juustot'));
  assert.equal(cat('brie juusto').categoryId, id('Juustot'));
  assert.equal(cat('briejuusto').categoryId, id('Juustot'), 'compound word');
  assert.equal(cat('juustoviipaleet').categoryId, id('Juustot'), 'start of a compound word');
  assert.equal(cat('luomu kevytmaito').categoryId, id('Maidot'));
  assert.equal(cat('maitoa').categoryId, id('Maidot'), 'partitive ending');
  assert.equal(cat('jauhelihaa').categoryId, id('Liha'));
  assert.equal(cat('banaaneja').categoryId, id('Hedelmät'), 'plural partitive');
  assert.equal(cat('omenoita').categoryId, id('Hedelmät'));
  assert.equal(cat('tomaatteja').categoryId, id('Vihannekset'));
  assert.equal(cat('vihreä tee').categoryId, id('Kahvit & teet'));
  assert.equal(cat('maitorahka').categoryId, id('Rahkat'), 'longest ending wins over a shorter start');
  assert.equal(cat('pinaattiletut').categoryId, id('Valmisruuat'));
  assert.equal(cat('pakastepizza').categoryId, id('Pakasteet'), 'exact word beats the compound "pizza"');
});

test('categorize suggests a fix for typos and gives up on unknown words', () => {
  const { map, id } = kw();
  const t = categorize('maitko', map);
  assert.equal(t.categoryId, id('Maidot'));
  assert.equal(t.via, 'typo');
  assert.equal(t.suggestion, 'maito');
  assert.equal(categorize('luomu jugurtti', map).suggestion, 'luomu jogurtti');
  const u = categorize('xyzzy', map);
  assert.deepEqual(u, { categoryId: null, via: null, suggestion: null });
  assert.equal(categorize('', map).categoryId, null);
});

test('learned words win over the built-in rules', () => {
  const { map, id } = kw();
  map.set('maitosuklaa', id('Sipsit & popcorn'));
  assert.equal(categorize('Maitosuklaa', map).categoryId, id('Sipsit & popcorn'));
});

test('editDistance counts typos, swapped letters as one', () => {
  assert.equal(editDistance('maito', 'maito'), 0);
  assert.equal(editDistance('maitko', 'maito'), 1);
  assert.equal(editDistance('miato', 'maito'), 1);
  assert.equal(editDistance('kissa', 'koira'), 3);
});

test('groupItems: Muut first, then the store order, items by name', () => {
  const cats = new Map([[1, 'Kukat'], [2, 'Juustot'], [3, 'Uusi']]);
  const items = [
    { id: 1, text: 'gouda', category_id: 2 },
    { id: 2, text: 'brie', category_id: 2 },
    { id: 3, text: 'xyzzy', category_id: null },
    { id: 4, text: 'ruusut', category_id: 1 },
    { id: 5, text: 'outo', category_id: 3 },
    { id: 6, text: 'poistettu', category_id: 99 },
  ];
  const g = groupItems(items, [2, 1], cats);
  assert.deepEqual(g.map((x) => x.name), ['Muut', 'Juustot', 'Kukat', 'Uusi']);
  assert.deepEqual(g[0].items.map((i) => i.id), [6, 3], 'unknown or deleted category -> Muut');
  assert.deepEqual(g[1].items.map((i) => i.text), ['brie', 'gouda']);
  assert.deepEqual(groupItems([], [1], cats), []);
});

test('validateOrder accepts each known id once', () => {
  assert.deepEqual(validateOrder([2, 1], [1, 2, 3]), [2, 1]);
  assert.throws(() => validateOrder([1, 1], [1, 2]), (e) => e.status === 400);
  assert.throws(() => validateOrder([4], [1, 2]), (e) => e.status === 400);
  assert.throws(() => validateOrder('1,2', [1, 2]), (e) => e.status === 400);
});

test('truncateIp keeps only the network part of an address', () => {
  assert.equal(truncateIp('203.0.113.77'), '203.0.113.0');
  assert.equal(truncateIp('::ffff:203.0.113.77'), '203.0.113.0');
  assert.equal(truncateIp('2001:db8:85a3:8d3:1319:8a2e:370:7348'), '2001:db8:85a3::');
  assert.equal(truncateIp('2001:db8::1'), '2001:db8:0::');
  assert.equal(truncateIp('::1'), '0:0:0::');
  for (const bad of ['unknown', '', 'fe80::1%eth0', '1.2.3', 'not:an:ip', '1::2::3', undefined]) assert.equal(truncateIp(bad), null, String(bad));
});

test('formatEvent writes one readable line per security event', () => {
  const at = Date.UTC(2026, 11, 21, 7, 24); // 09:24 in Helsinki
  const ok = formatEvent({ at, type: 'link.new', actor_id: 1, actor_name: 'Boss', target_id: 2, target_name: null, ip: '127.0.0.0', detail: 'logged_out_everywhere' }, 'Europe/Helsinki');
  assert.match(ok, /^  2026-12-21 09:24  Made a new login link\s+Boss → #2\s+127\.0\.0\.0\s+logged_out_everywhere$/);
  const fail = formatEvent({ at, type: 'login.link.fail', actor_id: null, target_id: null, ip: null, detail: null }, 'Europe/Helsinki');
  assert.match(fail, /^! 2026-12-21 09:24  Wrong or old login link\s+-$/);
  assert.match(formatEvent({ at, type: 'something.new' }, 'UTC'), /something\.new/, 'unknown types still show');
});
