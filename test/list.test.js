// The shopping list: adding, sorting by store, learning categories, Shopping done and history.
// Access pattern: anonymous -> 401 (see security.test.js), members can do everything here,
// admin-only endpoints are tested at the bottom and listed in security.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

let t, aCookie, bCookie, adminCookie, groceries, apteekki, prisma, smarket, cat;

before(async () => {
  t = await startTestServer();
  aCookie = await t.login(t.addMember('Anna'));
  bCookie = await t.login(t.addMember('Ben'));
  adminCookie = await t.login(t.addMember('Boss', 'admin'));
  const r = (await t.req('GET', '/api/lists', { cookie: aCookie })).json;
  groceries = r.lists.find((l) => l.name === 'Groceries');
  apteekki = r.lists.find((l) => l.name === 'Apteekki');
  prisma = r.stores.find((s) => s.name === 'Prisma');
  smarket = r.stores.find((s) => s.name === 'S-market');
  cat = (name) => r.categories.find((c) => c.name === name).id;
});
after(() => t.close());

const add = (cookie, text, listId = groceries.id) => t.req('POST', `/api/lists/${listId}/items`, { cookie, body: { text } });
const getList = (cookie = aCookie, listId = groceries.id) => t.req('GET', `/api/lists/${listId}`, { cookie }).then((r) => r.json);
const patch = (id, body, cookie = aCookie) => t.req('PATCH', `/api/items/${id}`, { cookie, body });
const texts = (sub) => sub.groups.flatMap((g) => g.items.map((i) => i.text));
const clearList = () => t.db.prepare('DELETE FROM list_items').run();

test('a new database has the tabs, stores and Prisma order', async () => {
  assert.equal(groceries.sorted, true);
  assert.equal(groceries.store_id, prisma.id);
  assert.equal(apteekki.sorted, false);
  const order = t.db.prepare('SELECT c.name FROM store_order o JOIN categories c ON c.id = o.category_id WHERE store_id = ? ORDER BY position')
    .all(prisma.id).map((r) => r.name);
  assert.deepEqual(order.slice(0, 4), ['Kukat', 'Kodintarvikkeet', 'Sipsit & popcorn', 'Virvoitusjuomat']);
  assert.equal(order.at(-1), 'Roskapussit');
  const smOrder = t.db.prepare('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position').all(smarket.id);
  assert.equal(smOrder.length, order.length, 'S-market starts as a copy');
});

test('items are sorted into categories in the store order, with quantity parsed', async () => {
  clearList();
  const r = await add(aCookie, '2 kevytmaito');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.item.text, 'kevytmaito');
  assert.equal(r.json.item.qty, '2');
  assert.equal(r.json.item.category_id, cat('Maidot'));
  await add(aCookie, 'brie juusto');
  await add(bCookie, 'Tulppaanit');
  await add(bCookie, 'xyzzy');
  const list = await getList(bCookie);
  assert.deepEqual(list.groups.map((g) => g.name), ['Muut', 'Kukat', 'Juustot', 'Maidot']);
  assert.equal(list.groups[2].items[0].created_by_name, 'Anna', 'both members see the same list');
});

test('switching store re-sorts the list', async () => {
  // Put Maidot first in S-market
  const order = t.db.prepare('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position').all(smarket.id).map((r) => r.category_id);
  const smOrder = [cat('Maidot'), ...order.filter((id) => id !== cat('Maidot'))];
  assert.equal((await t.req('PATCH', `/api/admin/stores/${smarket.id}`, { cookie: adminCookie, body: { order: smOrder } })).status, 200);
  assert.equal((await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: aCookie, body: { store_id: smarket.id } })).status, 200);
  assert.deepEqual((await getList()).groups.map((g) => g.name), ['Muut', 'Maidot', 'Kukat', 'Juustot']);
  assert.equal((await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: aCookie, body: { store_id: 999 } })).status, 400);
  assert.equal((await t.req('PATCH', `/api/lists/${apteekki.id}`, { cookie: aCookie, body: { store_id: prisma.id } })).status, 400);
  await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: aCookie, body: { store_id: prisma.id } });
});

test('typos get a category and a suggestion; editing the text re-sorts', async () => {
  clearList();
  const it = (await add(aCookie, 'maitko')).json.item;
  assert.equal(it.category_id, cat('Maidot'));
  assert.equal(it.suggestion, 'maito');
  const fixed = (await patch(it.id, { text: 'maito' })).json.item;
  assert.equal(fixed.suggestion, null);
  const moved = (await patch(it.id, { text: 'kerma' })).json.item;
  assert.equal(moved.category_id, cat('Kermat'));
  assert.equal((await patch(it.id, { qty: '1 l' })).json.item.qty, '1 l');
  assert.equal((await patch(it.id, { qty: '' })).json.item.qty, null);
  // editing the whole typed line, like in a notes app
  const line = (await patch(it.id, { line: '3 brie' })).json.item;
  assert.deepEqual([line.text, line.qty, line.category_id], ['brie', '3', cat('Juustot')]);
  assert.equal((await patch(it.id, { line: 'brie' })).json.item.qty, null);
  assert.equal((await patch(it.id, { line: '' })).status, 400);
  assert.equal((await patch(it.id, { line: 'x', text: 'y' })).status, 400);
});

test('moving an item to a category teaches the word for next time', async () => {
  clearList();
  const a = (await add(aCookie, 'Pätkis')).json.item;
  const twin = (await add(bCookie, 'pätkis')).json.item;
  assert.equal(a.category_id, null, 'unknown -> Muut');
  const r = await patch(a.id, { category_id: cat('Sipsit & popcorn') }, bCookie);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.item.category_id, cat('Sipsit & popcorn'));
  const kw = t.db.prepare("SELECT category_id, learned FROM keywords WHERE word = 'pätkis'").get();
  assert.deepEqual({ ...kw }, { category_id: cat('Sipsit & popcorn'), learned: 1 });
  assert.equal(t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(twin.id).category_id, cat('Sipsit & popcorn'), 'same item follows');
  assert.equal((await add(aCookie, 'PÄTKIS')).json.item.category_id, cat('Sipsit & popcorn'));
  // back to Muut forgets the learned word
  await patch(a.id, { category_id: null });
  assert.equal(t.db.prepare("SELECT 1 FROM keywords WHERE word = 'pätkis'").get(), undefined);
  assert.equal((await patch(a.id, { category_id: 99999 })).status, 400);
  assert.equal((await patch(a.id, { category_id: 'x' })).status, 400);
});

test('a word mistaken for a typo can be added to the guessed category', async () => {
  clearList();
  const it = (await add(aCookie, 'maitko')).json.item;
  assert.equal(it.suggestion, 'maito');
  // "Add word" with the guessed category unchanged: saves the word and drops the suggestion
  const kept = (await patch(it.id, { category_id: it.category_id })).json.item;
  assert.deepEqual([kept.text, kept.category_id, kept.suggestion], ['maitko', cat('Maidot'), null]);
  const again = (await add(bCookie, 'Maitko')).json.item;
  assert.deepEqual([again.category_id, again.suggestion], [cat('Maidot'), null], 'no suggestion next time');
  t.db.prepare("DELETE FROM keywords WHERE word = 'maitko'").run();
});

test('undo puts a moved item, its twins and the word back', async () => {
  clearList();
  const undo = (id, cookie = aCookie) => t.req('POST', `/api/undo/${id}`, { cookie, body: {} });
  const word = (w) => { const k = t.db.prepare('SELECT category_id, learned FROM keywords WHERE word = ?').get(w); return k && { ...k }; };
  const original = word('maito');
  const a = (await add(aCookie, 'maito')).json.item;
  const twin = (await add(bCookie, 'Maito')).json.item;
  const place = (id) => t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(id).category_id;

  const moved = (await patch(a.id, { category_id: cat('Kermat') })).json;
  assert.ok(moved.undo);
  assert.equal(place(twin.id), cat('Kermat'));
  assert.equal((await undo(moved.undo, bCookie)).status, 404, 'only the member who moved it');
  const back = await undo(moved.undo);
  assert.equal(back.status, 200, back.text);
  assert.equal(back.json.item.category_id, cat('Maidot'));
  assert.equal(place(twin.id), cat('Maidot'));
  assert.deepEqual(word('maito'), original, 'the starter word is exactly as before');
  assert.equal((await undo(moved.undo)).status, 404, 'works once');

  // A new word is forgotten again, and the typo suggestion comes back
  const typo = (await add(aCookie, 'maitko')).json.item;
  const m2 = (await patch(typo.id, { category_id: cat('Kermat') })).json;
  assert.equal((await undo(m2.undo)).json.item.suggestion, 'maito');
  assert.equal(word('maitko'), undefined);

  // Moving to Muut forgets a learned word; undo brings it back
  await patch(typo.id, { category_id: cat('Kermat') });
  const m3 = (await patch(typo.id, { category_id: null })).json;
  assert.equal(word('maitko'), undefined);
  await undo(m3.undo);
  assert.deepEqual(word('maitko'), { category_id: cat('Kermat'), learned: 1 });
  t.db.prepare("DELETE FROM keywords WHERE word = 'maitko'").run();

  // Someone else moved it in between: their move wins
  const m4 = (await patch(a.id, { category_id: cat('Kermat') })).json;
  const m5 = (await patch(a.id, { category_id: cat('Juustot') }, bCookie)).json;
  assert.equal((await undo(m4.undo)).status, 409);
  assert.equal(place(a.id), cat('Juustot'));
  await undo(m5.undo, bCookie);
  await patch(a.id, { category_id: cat('Maidot') });

  // Named lists
  const sub = (await t.req('POST', `/api/lists/${groceries.id}/sublists`, { cookie: aCookie, body: { name: 'UndoList' } })).json.sublist;
  const m6 = (await patch(a.id, { sublist_id: sub.id })).json;
  assert.equal(m6.item.sublist_id, sub.id);
  assert.equal((await undo(m6.undo)).json.item.sublist_id, null);
  await t.req('DELETE', `/api/sublists/${sub.id}`, { cookie: aCookie, body: {} });
  assert.equal((await patch(a.id, { checked: true })).json.undo, undefined, 'only moves have undo');
});

test('Apteekki has no categories', async () => {
  const it = (await add(aCookie, 'maito', apteekki.id)).json.item;
  assert.equal(it.category_id, null);
  const list = await getList(aCookie, apteekki.id);
  assert.equal(list.groups.length, 1);
  assert.equal(list.groups[0].name, null);
  assert.equal((await patch(it.id, { category_id: cat('Maidot') })).status, 400);
});

test('checking, Shopping done, history and add again', async () => {
  clearList();
  const milk = (await add(aCookie, '2 maito')).json.item;
  const cheese = (await add(aCookie, 'juusto')).json.item;
  const bread = (await add(aCookie, 'ruisleipä')).json.item;
  assert.equal((await t.req('POST', `/api/lists/${groceries.id}/done`, { cookie: aCookie, body: {} })).status, 409, 'nothing checked');

  await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: bCookie, body: { store_id: smarket.id } });
  const c = (await patch(milk.id, { checked: true }, bCookie)).json.item;
  assert.equal(c.checked, true);
  assert.equal(c.checked_by_name, 'Ben');
  await patch(cheese.id, { checked: true });
  await patch(cheese.id, { checked: false });
  await patch(cheese.id, { checked: true });
  assert.equal((await patch(bread.id, { checked: 'yes' })).status, 400);
  const before = await getList();
  assert.deepEqual(before.checked.map((i) => i.text), ['maito', 'juusto'], 'cart in the order things were taken');
  assert.deepEqual(before.groups.flatMap((g) => g.items).map((i) => i.text), ['ruisleipä']);

  const done = await t.req('POST', `/api/lists/${groceries.id}/done`, { cookie: bCookie, body: {} });
  assert.equal(done.status, 200, done.text);
  assert.deepEqual({ place: done.json.trip.place, count: done.json.trip.count }, { place: 'S-market', count: 2 });
  const after = await getList();
  assert.deepEqual(after.checked, []);
  assert.deepEqual(after.groups.flatMap((g) => g.items).map((i) => i.text), ['ruisleipä'], 'unchecked items stay');

  const trips = (await t.req('GET', `/api/lists/${groceries.id}/trips`, { cookie: aCookie })).json.trips;
  assert.equal(trips[0].place, 'S-market');
  assert.equal(trips[0].count, 2);
  assert.equal(trips[0].finished_by_name, 'Ben');
  const trip = (await t.req('GET', `/api/trips/${trips[0].id}`, { cookie: aCookie })).json;
  assert.deepEqual(trip.items.map((i) => [i.text, i.qty]), [['maito', '2'], ['juusto', null]]);

  // add again: one item, then all (skipping what is already on the list)
  const one = await t.req('POST', `/api/trips/${trip.trip.id}/readd`, { cookie: aCookie, body: { item_ids: [trip.items[1].id] } });
  assert.equal(one.json.added, 1);
  const all = await t.req('POST', `/api/trips/${trip.trip.id}/readd`, { cookie: aCookie, body: {} });
  assert.equal(all.json.added, 1, 'juusto was already there');
  const names = (await getList()).groups.flatMap((g) => g.items).map((i) => [i.text, i.qty]);
  assert.deepEqual(names.sort(), [['juusto', null], ['maito', '2'], ['ruisleipä', null]]);
  assert.equal((await t.req('POST', `/api/trips/${trip.trip.id}/readd`, { cookie: aCookie, body: { item_ids: 'all' } })).status, 400);
  assert.equal((await t.req('GET', '/api/trips/99999', { cookie: aCookie })).status, 404);
  await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: bCookie, body: { store_id: prisma.id } });
});

test('input is validated', async () => {
  assert.equal((await add(aCookie, '')).status, 400);
  assert.equal((await add(aCookie, 'x'.repeat(121))).status, 400);
  assert.equal((await add(aCookie, 42)).status, 400);
  assert.equal((await add(aCookie, 'maito', 99999)).status, 404);
  const id = (await add(aCookie, 'Tea')).json.item.id;
  assert.equal((await patch(id, {})).status, 400);
  assert.equal((await patch(id, { text: ' ' })).status, 400);
  assert.equal((await patch(id, { qty: 'x'.repeat(21) })).status, 400);
  assert.equal((await t.req('PATCH', '/api/items/99999', { cookie: aCookie, body: { checked: true } })).status, 404);
  assert.equal((await t.req('DELETE', `/api/items/${id}`, { cookie: aCookie, body: {} })).status, 200);
  assert.equal((await t.req('DELETE', `/api/items/${id}`, { cookie: aCookie, body: {} })).status, 404);
});

test('text that looks like HTML is stored as plain text', async () => {
  const r = await add(aCookie, '<img src=x onerror=alert(1)>');
  assert.equal(r.json.item.text, '<img src=x onerror=alert(1)>'); // the frontend shows it with textContent
});

// ---------- admin ----------
const admin = (m, p, body) => t.req(m, p, { cookie: adminCookie, body });

test('admin: categories can be added, renamed and deleted (items go to Muut)', async () => {
  clearList();
  const c = await admin('POST', '/api/admin/categories', { name: 'Lemmikit' });
  assert.equal(c.status, 200, c.text);
  const id = c.json.category.id;
  assert.equal((await admin('POST', '/api/admin/categories', { name: 'lemmikit' })).status, 409);
  const last = t.db.prepare('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position DESC').get(prisma.id);
  assert.equal(last.category_id, id, 'new category goes to the end of each store');
  assert.equal((await admin('POST', '/api/admin/keywords', { word: 'Kissanruoka', category_id: id })).status, 200);
  const it = (await add(aCookie, 'kissanruoka')).json.item;
  assert.equal(it.category_id, id);
  assert.equal((await admin('PATCH', `/api/admin/categories/${id}`, { name: 'Lemmikkiruoat' })).json.category.name, 'Lemmikkiruoat');
  assert.equal((await admin('DELETE', `/api/admin/categories/${id}`, {})).status, 200);
  assert.equal(t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(it.id).category_id, null);
  assert.equal(t.db.prepare("SELECT 1 FROM keywords WHERE word = 'kissanruoka'").get(), undefined);
  assert.equal((await admin('DELETE', `/api/admin/categories/${id}`, {})).status, 404);
});

test('admin: unknown words are listed, and teaching one sorts the waiting items', async () => {
  clearList();
  const it = (await add(aCookie, 'Oliivit')).json.item;
  const cat1 = (await admin('GET', '/api/admin/catalog')).json;
  assert.ok(cat1.unknown.some((u) => u.word === 'oliivit'));
  assert.ok(cat1.categories.find((c) => c.name === 'Juustot').words > 10);
  assert.equal((await admin('POST', '/api/admin/keywords', { word: 'oliivit', category_id: cat('Mausteet') })).status, 200);
  assert.equal(t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(it.id).category_id, cat('Mausteet'));
  assert.ok(!(await admin('GET', '/api/admin/catalog')).json.unknown.some((u) => u.word === 'oliivit'));
  const words = (await admin('GET', `/api/admin/keywords?category_id=${cat('Mausteet')}`)).json.keywords;
  assert.ok(words.some((k) => k.word === 'oliivit' && k.learned));
  assert.equal((await admin('DELETE', '/api/admin/keywords/oliivit', {})).status, 200);
  assert.equal(t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(it.id).category_id, null, 'back to Muut');
  assert.equal((await admin('DELETE', '/api/admin/keywords/oliivit', {})).status, 404);
  assert.equal((await admin('POST', '/api/admin/keywords', { word: '!!!', category_id: cat('Mausteet') })).status, 400);
  assert.equal((await admin('POST', '/api/admin/keywords', { word: 'x', category_id: 99999 })).status, 404);
});

test('admin: unknown words can be cleared without saving, and brought back', async () => {
  clearList();
  const hide = (words, hidden = true) => admin('POST', '/api/admin/hidden-words', { words, hidden });
  const catalog = async () => (await admin('GET', '/api/admin/catalog')).json;
  const has = (list, w) => list.some((u) => (u.word ?? u) === w);
  const it = (await add(aCookie, 'Qwxyz!')).json.item;
  await add(aCookie, 'zzyzx');
  assert.equal((await hide(['Qwxyz!', 'zzyzx'])).status, 200);
  let c = await catalog();
  assert.ok(!has(c.unknown, 'qwxyz') && !has(c.unknown, 'zzyzx'));
  assert.ok(has(c.hidden, 'qwxyz') && has(c.hidden, 'zzyzx'));
  assert.equal((await getList()).groups[0].name, 'Muut', 'the items stay on the list');
  assert.equal(t.db.prepare("SELECT 1 FROM keywords WHERE word = 'qwxyz'").get(), undefined, 'nothing is learned');
  await add(aCookie, 'qwxyz');
  assert.ok(!has((await catalog()).unknown, 'qwxyz'), 'stays cleared when added again');
  await hide(['zzyzx'], false);
  assert.ok(has((await catalog()).unknown, 'zzyzx'));
  // Sorting it on the list later still works, and forgets that it was cleared
  await patch(it.id, { category_id: cat('Mausteet') });
  await patch(it.id, { category_id: null });
  assert.ok(has((await catalog()).unknown, 'qwxyz'));
  for (const body of [{}, { words: [], hidden: true }, { words: 'x', hidden: true }, { words: ['!!!'], hidden: true }, { words: [1], hidden: true }, { words: ['x'] }]) {
    assert.equal((await admin('POST', '/api/admin/hidden-words', body)).status, 400);
  }
});

test('admin: stores can be added (copying an order), renamed, reordered and deleted', async () => {
  const r = await admin('POST', '/api/admin/stores', { name: 'Lidl', copy_from: smarket.id });
  assert.equal(r.status, 200, r.text);
  const lidl = r.json.store.id;
  const smOrder = t.db.prepare('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position').all(smarket.id).map((x) => x.category_id);
  const lidlOrder = t.db.prepare('SELECT category_id FROM store_order WHERE store_id = ? ORDER BY position').all(lidl).map((x) => x.category_id);
  assert.deepEqual(lidlOrder, smOrder);
  assert.equal((await admin('PATCH', `/api/admin/stores/${lidl}`, { order: [smOrder[0], smOrder[0]] })).status, 400);
  assert.equal((await admin('PATCH', `/api/admin/stores/${lidl}`, { order: [99999] })).status, 400);
  assert.equal((await admin('PATCH', `/api/admin/stores/${lidl}`, { name: 'prisma' })).status, 409);
  assert.equal((await admin('PATCH', `/api/admin/stores/${lidl}`, { name: 'Lidl Kamppi' })).json.store.name, 'Lidl Kamppi');
  await t.req('PATCH', `/api/lists/${groceries.id}`, { cookie: aCookie, body: { store_id: lidl } });
  assert.equal((await admin('DELETE', `/api/admin/stores/${lidl}`, {})).status, 200);
  assert.equal(t.db.prepare('SELECT store_id FROM lists WHERE id = ?').get(groceries.id).store_id, prisma.id, 'list falls back to the first store');
});

test('admin: tabs can be added, renamed, switched to sorted and deleted', async () => {
  const r = await admin('POST', '/api/admin/lists', { name: 'Rautakauppa' });
  assert.equal(r.status, 200, r.text);
  const id = r.json.list.id;
  assert.equal(r.json.list.sorted, 0);
  assert.equal((await admin('POST', '/api/admin/lists', { name: 'groceries' })).status, 409);
  const it = (await add(aCookie, 'maito', id)).json.item;
  assert.equal(it.category_id, null);
  assert.equal((await admin('PATCH', `/api/admin/lists/${id}`, { sorted: true })).status, 200);
  assert.equal(t.db.prepare('SELECT category_id FROM list_items WHERE id = ?').get(it.id).category_id, cat('Maidot'));
  assert.equal((await admin('PATCH', `/api/admin/lists/${id}`, { sorted: 'yes' })).status, 400);
  assert.equal((await admin('PATCH', `/api/admin/lists/${id}`, { name: 'Tokmanni', position: 5 })).json.list.name, 'Tokmanni');
  assert.equal((await admin('DELETE', `/api/admin/lists/${id}`, {})).status, 200);
  assert.equal(t.db.prepare('SELECT 1 FROM list_items WHERE id = ?').get(it.id), undefined);
});

test('named lists: park items for later, then add them back to the main list', async () => {
  clearList();
  t.db.prepare('DELETE FROM sublists').run();
  const anon = await t.req('POST', `/api/lists/${groceries.id}/sublists`, { body: { name: 'Later' } });
  assert.equal(anon.status, 401);
  // any member can make a named list (no admin needed)
  const r = await t.req('POST', `/api/lists/${groceries.id}/sublists`, { cookie: aCookie, body: { name: 'Later' } });
  assert.equal(r.status, 200, r.text);
  const later = r.json.sublist;
  assert.equal((await t.req('POST', `/api/lists/${groceries.id}/sublists`, { cookie: bCookie, body: { name: 'later' } })).status, 409);
  assert.equal((await t.req('POST', `/api/lists/${groceries.id}/sublists`, { cookie: bCookie, body: { name: '' } })).status, 400);
  const joulu = (await t.req('POST', `/api/lists/${groceries.id}/sublists`, { cookie: bCookie, body: { name: 'Joulu' } })).json.sublist;
  // the same name is fine on another tab
  const aptLater = (await t.req('POST', `/api/lists/${apteekki.id}/sublists`, { cookie: aCookie, body: { name: 'Later' } })).json.sublist;
  assert.ok(aptLater.id);

  const maito = (await add(aCookie, 'maito')).json.item;
  const peruna = (await add(aCookie, '2 kg peruna')).json.item;
  await patch(peruna.id, { checked: true }); // even an item in the cart can be parked
  const moved = await patch(peruna.id, { sublist_id: later.id });
  assert.equal(moved.status, 200, moved.text);
  assert.equal(moved.json.item.sublist_id, later.id);
  assert.equal(moved.json.item.checked, false, 'parking takes it out of the cart');
  assert.equal((await patch(peruna.id, { checked: true })).status, 400, 'parked items cannot be ticked');
  assert.equal((await patch(peruna.id, { sublist_id: 99999 })).status, 400);
  assert.equal((await patch(maito.id, { sublist_id: aptLater.id })).status, 400, 'not a list of this tab');
  assert.equal((await patch(maito.id, { sublist_id: 'later' })).status, 400);

  // add straight to a named list; adding a double says where the other one is
  const kinkku = (await t.req('POST', `/api/lists/${groceries.id}/items`, { cookie: bCookie, body: { text: 'kinkku', sublist_id: joulu.id } })).json;
  assert.equal(kinkku.item.sublist_id, joulu.id);
  assert.equal(kinkku.elsewhere, null);
  assert.equal((await add(aCookie, 'peruna')).json.elsewhere, 'Later');
  assert.equal((await t.req('POST', `/api/lists/${groceries.id}/items`, { cookie: aCookie, body: { text: 'x', sublist_id: aptLater.id } })).status, 400);

  // the active list shows only active items; named lists come separately
  let list = await getList(bCookie);
  const activeTexts = list.groups.flatMap((g) => g.items.map((i) => i.text)).sort();
  assert.deepEqual(activeTexts, ['maito', 'peruna']);
  assert.deepEqual(list.sublists.map((s) => [s.name, texts(s)]), [['Later', ['peruna']], ['Joulu', ['kinkku']]]);
  assert.equal(list.sublists[0].groups[0].items[0].qty, '2 kg');

  // Named lists have the same headings as the main list, and moving an item there teaches the word too
  assert.equal(list.sublists[1].groups[0].name, 'Leikkeleet');
  const headed = await patch(kinkku.item.id, { category_id: cat('Juustot') });
  assert.equal(headed.json.item.sublist_id, joulu.id, 'stays on its list');
  assert.equal((await getList()).sublists[1].groups[0].name, 'Juustot');
  await t.req('POST', `/api/undo/${headed.json.undo}`, { cookie: aCookie, body: {} });
  assert.equal((await patch(kinkku.item.id, { checked: true })).status, 400, 'ticking is for the main list');

  // Shopping done leaves named lists alone
  await patch(maito.id, { checked: true });
  assert.equal((await t.req('POST', `/api/lists/${groceries.id}/done`, { cookie: aCookie, body: {} })).status, 200);
  list = await getList();
  assert.equal(texts(list.sublists[0]).length, 1);

  // "Add all to main list": peruna is already active, so it is not doubled
  const act = await t.req('POST', `/api/sublists/${later.id}/activate`, { cookie: bCookie, body: {} });
  assert.equal(act.status, 200, act.text);
  assert.equal(act.json.moved, 0);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM list_items WHERE text = 'peruna'").get().n, 1);
  assert.equal((await t.req('POST', `/api/sublists/${joulu.id}/activate`, { cookie: aCookie, body: {} })).json.moved, 1);
  list = await getList();
  assert.ok(list.groups.flatMap((g) => g.items).some((i) => i.text === 'kinkku'));
  assert.deepEqual(list.sublists.map((s) => texts(s).length), [0, 0]);

  // moving one back by hand
  await patch(kinkku.item.id, { sublist_id: joulu.id });
  assert.equal((await patch(kinkku.item.id, { sublist_id: null })).json.item.sublist_id, null);

  // rename and delete (deleting also deletes its items)
  assert.equal((await t.req('PATCH', `/api/sublists/${joulu.id}`, { cookie: aCookie, body: { name: 'later' } })).status, 409);
  assert.equal((await t.req('PATCH', `/api/sublists/${joulu.id}`, { cookie: aCookie, body: { name: 'Christmas' } })).json.sublist.name, 'Christmas');
  await patch(kinkku.item.id, { sublist_id: joulu.id });
  assert.equal((await t.req('DELETE', `/api/sublists/${joulu.id}`, { cookie: bCookie, body: {} })).status, 200);
  assert.equal(t.db.prepare('SELECT 1 FROM list_items WHERE id = ?').get(kinkku.item.id), undefined);
  assert.equal((await t.req('DELETE', `/api/sublists/${joulu.id}`, { cookie: bCookie, body: {} })).status, 404);
  assert.equal((await t.req('POST', `/api/sublists/${joulu.id}/activate`, { cookie: bCookie, body: {} })).status, 404);
});
