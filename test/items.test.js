// EXAMPLE FEATURE tests: the shared list. Replace together with the feature.
// Pattern to copy: anonymous -> 401, member -> allowed (or 403), admin -> allowed, plus validation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

let t, aCookie, bCookie;

before(async () => {
  t = await startTestServer();
  aCookie = await t.login(t.addMember('Anna'));
  bCookie = await t.login(t.addMember('Ben'));
});
after(() => t.close());

const add = (cookie, text) => t.req('POST', '/api/items', { cookie, body: { text } });

test('members share one list: add, see, tick and delete each other\'s items', async () => {
  const r = await add(aCookie, '  Oat   milk ');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.item.text, 'Oat milk');
  const list = await t.req('GET', '/api/items', { cookie: bCookie });
  const item = list.json.items.find((i) => i.id === r.json.item.id);
  assert.equal(item.created_by_name, 'Anna');
  assert.equal(item.done, false);
  const tick = await t.req('PATCH', `/api/items/${item.id}`, { cookie: bCookie, body: { done: true } });
  assert.equal(tick.status, 200);
  assert.equal(tick.json.item.done, 1);
  assert.equal((await t.req('DELETE', `/api/items/${item.id}`, { cookie: bCookie, body: {} })).status, 200);
  assert.equal((await t.req('DELETE', `/api/items/${item.id}`, { cookie: bCookie, body: {} })).status, 404);
});

test('done items are listed last and can be cleared in one go', async () => {
  const x = (await add(aCookie, 'Bread')).json.item;
  await add(aCookie, 'Eggs');
  await t.req('PATCH', `/api/items/${x.id}`, { cookie: aCookie, body: { done: true } });
  const items = (await t.req('GET', '/api/items', { cookie: aCookie })).json.items;
  assert.equal(items.at(-1).text, 'Bread');
  const r = await t.req('POST', '/api/items/clear-done', { cookie: aCookie, body: {} });
  assert.equal(r.json.removed, 1);
  assert.ok(!(await t.req('GET', '/api/items', { cookie: aCookie })).json.items.some((i) => i.text === 'Bread'));
});

test('input is validated', async () => {
  assert.equal((await add(aCookie, '')).status, 400);
  assert.equal((await add(aCookie, 'x'.repeat(121))).status, 400);
  assert.equal((await add(aCookie, 42)).status, 400);
  const id = (await add(aCookie, 'Tea')).json.item.id;
  const patch = (body) => t.req('PATCH', `/api/items/${id}`, { cookie: aCookie, body });
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ done: 'yes' })).status, 400);
  assert.equal((await patch({ text: ' ' })).status, 400);
  assert.equal((await patch({ text: 'Green tea' })).json.item.text, 'Green tea');
  assert.equal((await t.req('PATCH', '/api/items/99999', { cookie: aCookie, body: { done: true } })).status, 404);
});

test('text that looks like HTML is stored as plain text', async () => {
  const r = await add(aCookie, '<img src=x onerror=alert(1)>');
  assert.equal(r.json.item.text, '<img src=x onerror=alert(1)>'); // the frontend shows it with textContent
});
