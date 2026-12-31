// Frontend: plain JS, no build step. All user data goes into the DOM via textContent (never innerHTML) to avoid XSS.
// Rules: no root-absolute URLs ("/..."), so the app works under a sub-path. Call the API with api().

const S = {
  me: null, settings: null, today: null, tab: 'home',
  lists: [], stores: [], categories: [], listId: null, data: null, dataJson: '', editing: null, openSubs: new Set(), openTrip: null, adminStore: null, openCat: null,
};
const POLL_MS = 4000;

// ---------- tiny helpers ----------
/** h('button', { class: 'btn', onclick: fn }, 'Text'): creates an element. Text always goes in as text, never HTML. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const $ = (id) => document.getElementById(id);
let toastTimer;
function toast(msg, err = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), err ? 3500 : 1400);
}
/** A message with an Undo button, shown longer. */
function undoToast(msg, undo) {
  toast(msg);
  const t = $('toast');
  t.classList.add('has-undo');
  const btn = h('button', { class: 'undo', onclick: run(async () => {
    btn.disabled = true; // a double tap must not send it twice
    await undo();
  }) }, 'Undo');
  t.replaceChildren(h('span', { text: msg }), btn);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 6000);
}
/** The same for a moved item. `undoId` comes from the server with every move. */
function moveToast(msg, undoId) {
  undoToast(msg, async () => {
    try {
      await api('POST', `/api/undo/${undoId}`);
      toast('Moved back ✓');
    } finally { await refresh(); }
  });
}
// API paths are written as "/api/..." but requested relative to the page, so the app also works
// under a sub-path like https://example.fi/ostoslista/.
const appUrl = (p) => new URL(p.replace(/^\//, ''), document.baseURI).href;
async function api(method, url, body) {
  const res = await fetch(appUrl(url), {
    method,
    credentials: 'same-origin',
    headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return data;
}
/** Wraps an async handler: stops form submits and shows errors as a toast. */
const run = (fn) => async (e) => { e?.preventDefault?.(); try { await fn(e); } catch (err) { toast(err.message, true); } };

// Two-tap confirmation instead of window.confirm() (which in-app browsers / home-screen apps often block).
function confirmButton(label, sureLabel, cls, action) {
  let armed = false;
  let timer;
  const b = h('button', { type: 'button', class: cls, onclick: (e) => {
    if (!armed) {
      armed = true;
      b.textContent = sureLabel;
      b.classList.add('armed');
      timer = setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('armed'); }, 4000);
      return;
    }
    clearTimeout(timer);
    armed = false;
    b.textContent = label;
    b.classList.remove('armed');
    action(e);
  } }, label);
  return b;
}

// ---------- boot ----------
async function boot() {
  try {
    const me = await api('GET', '/api/me');
    Object.assign(S, { me: me.member, settings: me.settings, today: me.today });
  } catch (e) {
    if (e.status === 401) return renderLogin();
    return renderError(e);
  }
  showName();
  showWho();
  $('tabs').hidden = false;
  $('logout').hidden = false;
  $('profileBtn').hidden = false;
  $('profileBtn').addEventListener('click', toggleProfile);
  $('logout').addEventListener('click', async () => {
    try { await api('POST', '/api/logout'); } catch {}
    location.replace(location.pathname);
  });
  $('adminTab').hidden = S.me.role !== 'admin';
  for (const b of $('tabs').querySelectorAll('button')) b.addEventListener('click', () => setTab(b.dataset.tab));
  const loginMsg = LOGIN_TITLES[new URLSearchParams(location.search).get('login')];
  history.replaceState(null, '', location.pathname);
  setTab('home');
  if (loginMsg) toast(loginMsg, true); // e.g. a logged-in member opened an old link
  // Keep the list fresh while the app is open, so both phones see the same thing.
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', poll);
}

function setTab(tab) {
  S.tab = tab;
  window.scrollTo(0, 0);
  for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === tab);
  render();
}

async function render() {
  const main = $('main');
  try {
    const view = S.tab === 'admin' ? adminView : S.tab === 'history' ? historyView : homeView;
    main.replaceChildren(await view());
  } catch (e) {
    renderError(e);
  }
}

function showName() {
  $('appName').textContent = S.settings.name;
  document.title = S.settings.name;
}
function showWho() {
  $('who').textContent = S.me.name + (S.me.role === 'admin' ? ' · admin' : '');
}

// ---------- login ----------
// Messages for ?login=... (the server sends the browser back with these after a link step).
const LOGIN_TITLES = {
  invalid: 'That link is not valid anymore',
};

function renderLogin() {
  const login = new URLSearchParams(location.search).get('login');
  // The admin password form is hidden from members; admins open the login page with "?admin" to see it.
  const showPassword = new URLSearchParams(location.search).has('admin');
  $('main').replaceChildren(
    h('div', { class: 'empty' },
      h('h1', { text: LOGIN_TITLES[login] || 'Open your personal link' }),
      h('p', { text: 'Everyone has a personal login link. Ask the admin for yours, open it on your phone, then "Add to Home Screen".' }),
      showPassword ? adminLoginForm() : null,
    ),
  );
}

// Admin password login (only works for admins who have set a password on the server).
function adminLoginForm() {
  const name = h('input', { type: 'text', autocomplete: 'username', maxlength: 64, required: true, 'aria-label': 'Admin name' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', maxlength: 200, required: true, 'aria-label': 'Password' });
  const msg = h('p', { class: 'hint' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Log in');
  const form = h('form', { class: 'card loginform', onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    msg.textContent = '';
    try {
      await api('POST', '/api/login', { name: name.value, password: pw.value });
      pw.value = '';
      location.replace(location.pathname);
    } catch (err) {
      msg.textContent = err.message;
      pw.value = '';
      pw.focus();
    } finally {
      btn.disabled = false;
    }
  } },
    h('label', { text: 'Admin name' }), name,
    h('label', { text: 'Password' }), pw,
    msg,
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), btn));
  return h('details', { class: 'adminlogin', open: true }, h('summary', { text: 'Admin login with password' }), form);
}

function renderError(e) {
  $('main').replaceChildren(h('div', { class: 'empty' }, h('h1', { text: 'Something went wrong' }), h('p', { text: e.message })));
}

// ---------- shopping list ----------
async function loadMeta() {
  const r = await api('GET', '/api/lists');
  Object.assign(S, { lists: r.lists, stores: r.stores, categories: r.categories });
  const saved = Number(localStorage.getItem('listId'));
  if (!S.lists.some((l) => l.id === S.listId)) S.listId = S.lists.some((l) => l.id === saved) ? saved : S.lists[0]?.id;
}
const currentList = () => S.lists.find((l) => l.id === S.listId);
const storeName = (id) => S.stores.find((s) => s.id === id)?.name;

function listChips(onPick) {
  if (S.lists.length < 2) return null;
  return h('div', { class: 'chips', role: 'tablist' }, S.lists.map((l) => h('button', {
    class: 'chip' + (l.id === S.listId ? ' active' : ''), role: 'tab', 'aria-selected': String(l.id === S.listId),
    onclick: () => { S.listId = l.id; S.editing = null; S.openTrip = null; S.openSubs.clear(); localStorage.setItem('listId', l.id); onPick(); },
  }, l.name)));
}

async function fetchList() {
  const data = await api('GET', `/api/lists/${S.listId}`);
  const json = JSON.stringify(data);
  const changed = json !== S.dataJson;
  S.data = data;
  S.dataJson = json;
  return changed;
}

/** Called every few seconds: redraws the list if the other phone changed something. */
let polling = false;
async function poll() {
  if (polling || S.tab !== 'home' || !S.listId || document.visibilityState !== 'visible' || S.editing) return;
  polling = true;
  try {
    if (await fetchList()) drawList();
  } catch { /* offline for a moment: try again next time */ }
  finally { polling = false; }
}

async function homeView() {
  await loadMeta();
  if (!S.listId) return h('p', { class: 'hint', text: 'No lists yet. An admin can add one in Admin.' });
  await fetchList();
  const list = currentList();

  const stores = list.sorted && S.stores.length ? h('div', { class: 'storebar' },
    h('span', { class: 'storelabel', text: 'Shopping at' }),
    h('div', { class: 'seg' }, S.stores.map((st) => h('button', {
      class: st.id === list.store_id ? 'active' : '', 'aria-pressed': String(st.id === list.store_id),
      onclick: run(async () => {
        await api('PATCH', `/api/lists/${S.listId}`, { store_id: st.id });
        list.store_id = st.id;
        render();
      }),
    }, st.name)))) : null;

  return h('div', {}, listChips(render), stores,
    h('div', { class: 'card listcard mainlist' + (list.sorted ? '' : ' plain') },
      h('div', { id: 'openSlot' }, groupsBody(S.data.groups)),
      newItemLine('newLine', 'New item')),
    h('div', { id: 'cartSlot' }, cartBody()),
    h('div', { id: 'subSlot' }, subBody()));
}

/** Adds the typed line to the main list, or to a named list (sublistId). */
async function addLine(input, keepFocus, sublistId = null) {
  const text = input.value;
  if (!text.trim()) return;
  input.value = '';
  try {
    const r = await api('POST', `/api/lists/${S.listId}/items`, { text, sublist_id: sublistId });
    S.flash = r.item.id;
    if (r.elsewhere) toast(`Note: ${r.item.text} is also on ${r.elsewhere}`);
  } catch (e) {
    if (!input.value) input.value = text;
    return toast(e.message, true);
  }
  await fetchList();
  drawList();
  const line = $(input.id); // named lists are redrawn whole, so this may be a new element
  if (keepFocus && line && document.activeElement !== line) line.focus({ preventScroll: true });
}

/** A "+ List item" line, like in a notes app: type, press Enter, type the next one. */
function newItemLine(id, label, sublistId = null) {
  const line = h('input', { type: 'text', class: 'line', id, placeholder: 'List item', maxlength: 120,
    autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: false, enterkeyhint: 'enter', 'aria-label': label });
  line.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addLine(line, true, sublistId); }
  });
  line.addEventListener('blur', () => addLine(line, false, sublistId));
  stayAboveKeyboard(line);
  return h('div', { class: 'item newrow', onclick: () => line.focus() }, h('span', { class: 'plus', 'aria-hidden': 'true' }, '+'), line);
}

/**
 * Redraws the lists. While you are typing on a "+ List item" line, the line stays exactly where it
 * was on the screen (new items appear above it), and never hides behind the phone keyboard.
 */
function drawList() {
  const old = document.activeElement?.dataset?.keepUp ? document.activeElement : null;
  const before = old ? old.getBoundingClientRect().top : 0;
  const typed = old?.value;
  if (old && old.id !== 'newLine') old.value = ''; // about to be replaced: its blur must not add the half-typed text
  $('openSlot')?.replaceChildren(...groupsBody(S.data.groups));
  $('cartSlot')?.replaceChildren(...cartBody());
  $('subSlot')?.replaceChildren(...subBody());
  S.flash = null;
  const line = old && $(old.id);
  if (!line) return;
  if (line !== old) { line.value = typed; line.focus({ preventScroll: true }); }
  window.scrollBy(0, line.getBoundingClientRect().top - before);
  keepLineVisible(line);
}

/**
 * While `input` has the focus, keeps it above the phone keyboard. On iPhone the keyboard covers the
 * page instead of shrinking it, so near the end of the list the page could not scroll far enough:
 * we add empty room at the bottom (about the keyboard's height) while typing, and check again
 * whenever the keyboard opens or changes height.
 */
function stayAboveKeyboard(input) {
  const vv = window.visualViewport;
  const check = () => {
    if (document.activeElement !== input) return;
    const keyboard = vv ? Math.max(0, window.innerHeight - vv.height) : 0;
    // Before the keyboard has opened its height is unknown: reserve half the screen meanwhile.
    document.body.style.paddingBottom = `${Math.max(keyboard, window.innerHeight / 2) + 80}px`;
    keepLineVisible(input);
  };
  input.dataset.keepUp = '1';
  input.addEventListener('focus', () => {
    vv?.addEventListener('resize', check);
    check();
    setTimeout(check, 350); // phones open the keyboard just after the focus
  });
  input.addEventListener('blur', () => {
    vv?.removeEventListener('resize', check);
    // Another line may have the focus by now (Enter jumps to the next one): leave its room alone.
    setTimeout(() => { if (!document.activeElement?.dataset?.keepUp) document.body.style.paddingBottom = ''; }, 0);
  });
}

function keepLineVisible(line) {
  const vv = window.visualViewport;
  const r = line.getBoundingClientRect();
  // With the keyboard open, only the visual viewport is visible. Without it, the bottom tab bar covers ~70px.
  const keyboardOpen = vv && vv.height < window.innerHeight - 100;
  const bottom = keyboardOpen ? vv.offsetTop + vv.height - 12 : window.innerHeight - 80;
  const top = (vv ? vv.offsetTop : 0) + 70; // below the sticky header
  if (r.bottom > bottom) window.scrollBy(0, r.bottom - bottom);
  else if (r.top < top) window.scrollBy(0, r.top - top);
}

/** Open items of the main list or a named list, grouped under small headings ("Muut" first). */
function groupsBody(groups, isMain = true) {
  const { list, checked } = S.data;
  if (!groups.length) {
    if (!isMain) return [];
    return [h('p', { class: 'hint empty-list', text: checked.length ? 'Everything is in the cart.' : 'Empty list. Type below and press Enter.' })];
  }
  const canSortHeadings = list.sorted && S.me.role === 'admin' && list.store_id;
  return groups.map((g) => {
    const unknown = g.categoryId === null && list.sorted;
    const section = h('section', { class: 'group' + (unknown ? ' unknown' : ''), 'data-cat': g.categoryId ?? '' });
    if (g.name) {
      const head = h('h3', { class: 'grouphead' }, h('span', { text: g.name }));
      if (canSortHeadings && !unknown) {
        const grip = h('button', { class: 'handle small', 'aria-label': `Move heading ${g.name}`, title: 'Drag to change the walking order' }, '⠿');
        head.append(grip);
        dragFrom(grip, section, { kind: 'heading', categoryId: g.categoryId });
      }
      section.append(head);
    }
    if (unknown) section.append(h('p', { class: 'hint small', text: 'Drag ⠿ to the right heading, or tap ⠿ to choose. It will be remembered.' }));
    section.append(h('ul', { class: 'items' }, g.items.map((it) => itemRow(it))));
    return section;
  });
}

function cartBody() {
  const { list, checked } = S.data;
  if (!checked.length) return [];
  const place = list.sorted ? storeName(list.store_id) : null;
  return [
    h('section', { class: 'card listcard cart' },
      h('h3', { class: 'grouphead', text: `In the cart (${checked.length})` }),
      h('ul', { class: 'items' }, checked.map((it) => itemRow(it)))),
    h('div', { class: 'row donebar' },
      confirmButton(place ? `Shopping done at ${place}` : 'Shopping done', `Save ${checked.length} to history?`, 'btn primary wide', run(async () => {
        const r = await api('POST', `/api/lists/${S.listId}/done`);
        toast(`Saved: ${r.trip.count} items at ${r.trip.place} ✓`);
        await fetchList();
        drawList();
      }))),
  ];
}

const lineOf = (it) => (it.qty ? `${it.qty} ${it.text}` : it.text);
async function refresh() { await fetchList(); drawList(); }

/** One row: drag handle, checkbox, and the item as an editable line (like a notes app). */
function itemRow(it) {
  const li = h('li', { class: 'item' + (it.checked ? ' done' : '') + (S.flash === it.id ? ' flash' : ''), 'data-id': it.id });
  const sorted = S.data.list.sorted;
  if (!it.checked && (sorted || S.data.sublists.length)) {
    const grip = h('button', { class: 'handle', 'aria-label': `Move ${it.text}`, title: 'Drag to another heading or list, or tap to choose' }, '⠿');
    li.append(grip);
    dragFrom(grip, li, { kind: 'item', item: it });
  }
  // Ticking happens on the main list only (decision 0012). On a named list, ↑ takes the item there.
  if (it.sublist_id !== null) {
    li.append(h('button', { class: 'btn small up', 'aria-label': `Move ${it.text} to the main list`, title: 'Move to the main list',
      onclick: run(() => moveToList(it, null)) }, '↑'));
  } else li.append(h('button', { class: 'check', 'aria-label': it.checked ? `Put ${it.text} back` : `Got ${it.text}`, onclick: run(async () => {
    li.classList.toggle('done'); // feels instant in the shop; the server answer redraws it
    await api('PATCH', `/api/items/${it.id}`, { checked: !it.checked });
    await refresh();
  }) }, it.checked ? '✓' : ''));

  if (it.checked) {
    li.append(h('span', { class: 'line static', text: lineOf(it) }));
    return li;
  }
  const original = lineOf(it);
  const input = h('input', { type: 'text', class: 'line', value: original, maxlength: 120, autocomplete: 'off', autocapitalize: 'none',
    autocorrect: 'off', spellcheck: false, enterkeyhint: 'done', 'aria-label': `Item ${it.text}` });
  let deleting = false;
  const del = h('button', { class: 'del', 'aria-label': `Delete ${it.text}`, tabindex: '-1' }, '×');
  del.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the focus, so blur doesn't save first
  del.addEventListener('click', run(async () => { deleting = true; await api('DELETE', `/api/items/${it.id}`); S.editing = null; await refresh(); }));
  input.addEventListener('focus', () => { S.editing = it.id; li.classList.add('editing'); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); $(it.sublist_id === null ? 'newLine' : `subLine${it.sublist_id}`)?.focus(); }
    if (e.key === 'Escape') { input.value = original; input.blur(); }
  });
  input.addEventListener('blur', run(async () => {
    li.classList.remove('editing');
    S.editing = null;
    if (deleting) return;
    const value = input.value.trim();
    if (value === original) return;
    if (!value) await api('DELETE', `/api/items/${it.id}`); // emptying a line removes it, like in a notes app
    else await api('PATCH', `/api/items/${it.id}`, { line: value });
    await refresh();
  }));
  li.append(input, del);
  if (it.suggestion) {
    li.append(h('div', { class: 'suggest' },
      h('span', { text: `Did you mean “${it.suggestion}”?` }),
      h('button', { class: 'btn small', onclick: run(async () => {
        S.editing = null;
        await api('PATCH', `/api/items/${it.id}`, { text: it.suggestion });
        await refresh();
      }) }, 'Fix'),
      h('button', { class: 'btn small', 'aria-label': `Add word ${it.text}`, onclick: () => openAddWord(it, li) }, 'Add word')));
  }
  return li;
}

/** Categories in the walking order of the list's current store. */
function storeOrderCategories() {
  const order = S.data.order || [];
  const byId = new Map(S.categories.map((c) => [c.id, c]));
  const out = order.map((id) => byId.get(id)).filter(Boolean);
  return [...out, ...S.categories.filter((c) => !order.includes(c.id))];
}

async function moveItem(it, categoryId, label) {
  const from = S.categories.find((c) => c.id === it.category_id)?.name || 'Muut';
  const { undo } = await api('PATCH', `/api/items/${it.id}`, { category_id: categoryId });
  const to = categoryId === null ? 'Muut' : label;
  moveToast(from === to ? `Remembered: ${it.text} → ${to}` : `${it.text}: ${from} → ${to}`, undo);
  await refresh();
}

/** Tapping the handle: choose a heading from all categories (also ones not on the list now). */
function openPicker(it, li) {
  document.querySelectorAll('.picker').forEach((p) => p.remove());
  const close = () => { S.editing = null; box.remove(); };
  const box = h('div', { class: 'picker' });
  let sel = null;
  if (S.data.list.sorted) {
    sel = h('select', { 'aria-label': `Heading for ${it.text}` },
      h('option', { value: '', selected: it.category_id === null }, 'Muut (not sorted)'),
      storeOrderCategories().map((c) => h('option', { value: c.id, selected: c.id === it.category_id }, c.name)));
    sel.addEventListener('change', run(async () => {
      S.editing = null;
      await moveItem(it, sel.value ? Number(sel.value) : null, sel.selectedOptions[0].textContent);
    }));
    box.append(h('label', { text: `Move “${it.text}” to heading` }), sel);
  }
  const others = [{ id: null, name: 'Main list' }, ...S.data.sublists].filter((s) => s.id !== it.sublist_id);
  if (others.length) {
    box.append(h('label', { text: `${it.sublist_id === null ? 'Not this time? ' : ''}Move “${it.text}” to list` }),
      h('div', { class: 'row' }, others.map((s) => h('button', { class: 'btn small', onclick: run(async () => {
        S.editing = null;
        await moveToList(it, s.id);
      }) }, s.name))));
  }
  box.append(h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn small', onclick: close }, 'Cancel')));
  S.editing = it.id; // pause the auto-refresh while choosing
  li.append(box);
  (sel || box.querySelector('button'))?.focus();
}

/** "Add word" next to "Did you mean …?": the word is right, so save it under a heading (the guessed one is preselected). */
function openAddWord(it, li) {
  document.querySelectorAll('.picker').forEach((p) => p.remove());
  const sel = h('select', { 'aria-label': `Heading for ${it.text}` },
    storeOrderCategories().map((c) => h('option', { value: c.id, selected: c.id === it.category_id }, c.name)));
  const box = h('div', { class: 'picker' },
    h('label', { text: `Add “${it.text}” to heading` }), sel,
    h('div', { class: 'row' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => { S.editing = null; box.remove(); } }, 'Cancel'),
      h('button', { class: 'btn small primary', onclick: run(async () => {
        S.editing = null;
        await moveItem(it, Number(sel.value), sel.selectedOptions[0].textContent);
      }) }, 'Add')));
  S.editing = it.id; // pause the auto-refresh while choosing
  li.append(box);
  sel.focus();
}

/** Moves an item to a named list, or to the main list (null). It keeps its heading. */
async function moveToList(it, sublistId) {
  const { undo } = await api('PATCH', `/api/items/${it.id}`, { sublist_id: sublistId });
  const name = sublistId === null ? 'main list' : S.data.sublists.find((s) => s.id === sublistId)?.name;
  moveToast(`${it.text} → ${name}`, undo);
  await refresh();
}

/**
 * The tab's named lists ("Later", "Joulu") under the main list. Each is folded until tapped.
 * They work like the main list, but items are not ticked here: move them back one by one (↑) or all at once.
 */
function subBody() {
  const { sublists } = S.data;
  const out = sublists.map((s) => {
    const open = S.openSubs.has(s.id);
    const count = s.groups.reduce((n, g) => n + g.items.length, 0);
    const card = h('section', { class: 'card sublist' + (open ? ' open' : ''), 'data-sub': s.id });
    card.append(h('button', { class: 'subhead', 'aria-expanded': String(open), onclick: () => {
      if (open) S.openSubs.delete(s.id); else S.openSubs.add(s.id);
      drawList();
    } },
      h('span', { class: 'subname', text: s.name }),
      h('span', { class: 'badge', text: String(count) }),
      h('span', { class: 'spacer' }),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, open ? '▾' : '▸')));
    if (!open) return card;

    card.append(h('div', { class: 'subbody listcard' + (S.data.list.sorted ? '' : ' plain') },
      groupsBody(s.groups, false), newItemLine(`subLine${s.id}`, `New item on ${s.name}`, s.id)));

    const name = h('input', { type: 'text', value: s.name, maxlength: 32, required: true, 'aria-label': 'List name' });
    const actions = h('div', { class: 'row subactions' },
      count ? h('button', { class: 'btn small primary', onclick: run(async () => {
        const r = await api('POST', `/api/sublists/${s.id}/activate`);
        S.openSubs.delete(s.id);
        toast(`${r.moved} moved to the main list ✓`);
        await refresh();
      }) }, 'Add all to main list') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => {
        const form = h('form', { class: 'row subrename', onsubmit: run(async () => {
          await api('PATCH', `/api/sublists/${s.id}`, { name: name.value });
          toast('Renamed ✓');
          await refresh();
        }) }, h('div', { class: 'spacer' }, name), h('button', { class: 'btn small primary', type: 'submit' }, 'Save'));
        actions.replaceWith(form);
        name.focus();
      } }, 'Rename'),
      confirmButton('Delete', count ? `Delete list + ${count} items?` : 'Delete list?', 'btn small danger', run(async () => {
        await api('DELETE', `/api/sublists/${s.id}`);
        S.openSubs.delete(s.id);
        await refresh();
      })));
    card.append(actions);
    return card;
  });

  // "+ New list": a small button that opens a name field.
  const slot = h('div', { class: 'row newsub' });
  const showForm = () => {
    const name = h('input', { type: 'text', placeholder: 'List name, e.g. Later', maxlength: 32, required: true, 'aria-label': 'New list name' });
    name.addEventListener('focus', () => { S.editing = S.editing ?? 'sub'; });
    name.addEventListener('blur', () => { if (S.editing === 'sub') S.editing = null; });
    slot.replaceChildren(h('form', { class: 'row', onsubmit: run(async () => {
      const r = await api('POST', `/api/lists/${S.listId}/sublists`, { name: name.value });
      S.editing = null;
      S.openSubs.add(r.sublist.id);
      toast(`List ${r.sublist.name} added ✓`);
      await refresh();
    }) }, h('div', { class: 'spacer' }, name), h('button', { class: 'btn small primary', type: 'submit' }, 'Add'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { S.editing = null; slot.replaceChildren(newBtn); } }, 'Cancel')));
    name.focus();
  };
  const newBtn = h('button', { class: 'btn small', onclick: showForm }, '+ New list');
  slot.append(newBtn);
  if (!sublists.length) out.push(h('p', { class: 'hint small sublisthint', text: 'Not buying something this time? Make a list like “Later” and move it there.' }));
  out.push(slot);
  return out;
}

/**
 * Drag with a handle (mouse or finger). Items can be dropped on another heading of the
 * same list, or anywhere on another list (the item then keeps its heading);
 * headings (admins) can be dropped before/after another heading. A tap without moving opens the picker.
 * On a touch screen the handle must be held for a moment first, so a quick swipe over it moves nothing.
 * kind 'order' is the admin walking order: rows (li[data-cat]) inside what.list, saved with what.save(order).
 */
const HOLD_MS = 200;
/** Which list a card shows: a named list's id, or null for the main list. */
const listOf = (card) => (card.dataset.sub ? Number(card.dataset.sub) : null);
function dragFrom(handle, source, what) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const rect = source.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    let ghost = null;
    let target = null;
    let after = false;
    let lastY = e.clientY;
    let scrollTimer = null;
    S.editing = S.editing ?? 'drag';
    let ready = e.pointerType !== 'touch';
    const holdTimer = ready ? null : setTimeout(() => { ready = true; source.classList.add('lifted'); }, HOLD_MS);

    const clearMark = () => document.querySelectorAll('.drop-into, .drop-before, .drop-after').forEach((el) => el.classList.remove('drop-into', 'drop-before', 'drop-after'));
    const findTarget = (x, y) => {
      clearMark();
      const at = document.elementFromPoint(x, y);
      target = null;
      if (!at) return;
      if (what.kind === 'item') {
        const card = at.closest('.mainlist, .sublist');
        if (!card) return;
        if (listOf(card) !== what.item.sublist_id) target = card;
        else {
          const group = at.closest('.group');
          // plain tabs have no headings to move to
          if (group && group !== source.closest('.group') && S.data.list.sorted) target = group;
        }
        target?.classList.add('drop-into');
        return;
      }
      const el = at.closest(what.kind === 'order' ? 'li[data-cat]' : '.group');
      if (!el || el === source || el.dataset.cat === '' || el.dataset.cat === String(what.categoryId)) return;
      if (what.kind === 'order' && !what.list.contains(el)) return;
      const r = el.getBoundingClientRect();
      after = y > r.top + r.height / 2;
      target = el;
      el.classList.add(after ? 'drop-after' : 'drop-before');
    };
    const move = (ev) => {
      lastY = ev.clientY;
      if (!ghost) {
        if (Math.abs(ev.clientY - e.clientY) < 6 && Math.abs(ev.clientX - e.clientX) < 6) return;
        if (!ready) return stop(); // moved before the hold was over: a swipe, not a drag
        source.classList.remove('lifted');
        ghost = source.cloneNode(true);
        ghost.classList.add('ghost');
        ghost.style.width = `${rect.width}px`;
        ghost.style.left = `${rect.left}px`;
        document.body.append(ghost);
        source.classList.add('dragging');
        document.body.classList.add('is-dragging');
        // Scroll the page when dragging near the top or bottom edge.
        scrollTimer = setInterval(() => {
          const edge = 90;
          if (lastY < edge) window.scrollBy(0, -12);
          else if (lastY > window.innerHeight - edge - 60) window.scrollBy(0, 12);
        }, 16);
      }
      ghost.style.top = `${ev.clientY - offsetY}px`;
      findTarget(ev.clientX, ev.clientY);
    };
    const stop = () => {
      clearTimeout(holdTimer);
      source.classList.remove('lifted');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      clearInterval(scrollTimer);
      clearMark();
      if (S.editing === 'drag') S.editing = null;
    };
    const end = run(async (ev) => {
      stop();
      if (!ghost) { // a tap
        if (what.kind === 'item' && ev.type === 'pointerup') openPicker(what.item, source);
        return;
      }
      ghost.remove();
      source.classList.remove('dragging');
      document.body.classList.remove('is-dragging');
      if (!target || ev.type === 'pointercancel') return; // interrupted by the phone: not a drop
      if (target.matches('.mainlist, .sublist')) return moveToList(what.item, listOf(target));
      const cat = target.dataset.cat === '' ? null : Number(target.dataset.cat);
      if (what.kind === 'item') {
        await moveItem(what.item, cat, target.querySelector('.grouphead span')?.textContent || 'Muut');
      } else if (what.kind === 'order') {
        const order = what.order.filter((id) => id !== what.categoryId);
        order.splice(order.indexOf(cat) + (after ? 1 : 0), 0, what.categoryId);
        await what.save(order);
      } else {
        const order = storeOrderCategories().map((c) => c.id).filter((id) => id !== what.categoryId);
        const i = order.indexOf(cat);
        order.splice(after ? i + 1 : i, 0, what.categoryId);
        await api('PATCH', `/api/admin/stores/${S.data.list.store_id}`, { order });
        toast(`Walking order saved for ${storeName(S.data.list.store_id)} ✓`);
        await refresh();
      }
    });
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
}

// ---------- history ----------
function fmtWhen(sqlUtc) {
  const d = new Date(sqlUtc.replace(' ', 'T') + 'Z');
  const tz = S.settings?.timezone;
  const wd = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: tz }).format(d);
  const date = new Intl.DateTimeFormat('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: tz }).format(d);
  const time = new Intl.DateTimeFormat('fi-FI', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d);
  return `${wd} ${date} ${time}`;
}

async function historyView() {
  await loadMeta();
  if (!S.listId) return h('p', { class: 'hint', text: 'No lists yet.' });
  const { trips } = await api('GET', `/api/lists/${S.listId}/trips`);
  const wrap = h('div', {}, listChips(render));
  if (!trips.length) {
    wrap.append(h('p', { class: 'hint center', text: 'No shopping trips yet. Tick items in the shop, then press "Shopping done".' }));
    return wrap;
  }
  for (const tr of trips) {
    const slot = h('div');
    const card = h('section', { class: 'card trip' },
      h('button', { class: 'triphead', 'aria-expanded': String(S.openTrip === tr.id), onclick: run(async () => {
        if (S.openTrip === tr.id) { S.openTrip = null; slot.replaceChildren(); return; }
        S.openTrip = tr.id;
        await showTrip(tr.id, slot);
      }) },
        h('span', { class: 'tripplace', text: tr.place }),
        h('span', { class: 'tripmeta', text: `${fmtWhen(tr.finished_at)} · ${tr.count} item${tr.count === 1 ? '' : 's'}${tr.finished_by_name ? ' · ' + tr.finished_by_name : ''}` })),
      slot);
    if (S.openTrip === tr.id) showTrip(tr.id, slot);
    wrap.append(card);
  }
  return wrap;
}

async function showTrip(id, slot) {
  const { items } = await api('GET', `/api/trips/${id}`);
  const readd = (body, label) => run(async () => {
    const r = await api('POST', `/api/trips/${id}/readd`, body);
    toast(r.added ? `${label}: ${r.added} added to the list ✓` : 'Already on the list');
  });
  slot.replaceChildren(
    h('ul', { class: 'items' }, items.map((it) => h('li', { class: 'item' },
      h('span', { class: 'text static' }, h('span', { text: it.text }), it.qty ? h('span', { class: 'qty', text: it.qty }) : null),
      h('button', { class: 'btn small', 'aria-label': `Add ${it.text} again`, onclick: readd({ item_ids: [it.id] }, it.text) }, '+ Add')))),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: readd({}, 'All') }, 'Add all again')));
}

// ---------- links and profile ----------
// Shows a login link with Copy / Share / Hide inside `slot`.
function linkBox(name, link, slot, hint) {
  const field = h('input', { type: 'text', readonly: true, value: link, class: 'linkfield', 'aria-label': `Login link for ${name}`, onfocus: (e) => e.target.select() });
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Copied ✓'); }
    catch { field.focus(); field.select(); toast('Selected, now copy it (⌘C / long-press)'); }
  };
  const share = navigator.share
    ? h('button', { class: 'btn small', onclick: () => navigator.share({ title: S.settings?.name || 'Login link', text: `Your personal login link (${name}). Keep it private.`, url: link }).catch(() => {}) }, 'Share…')
    : null;
  const box = h('div', { class: 'linkbox' },
    h('div', { class: 'linkhint', text: hint || `Login link for ${name}. Send it privately, it works like a password.` }), field,
    h('div', { class: 'row' }, h('button', { class: 'btn small primary', onclick: copy }, 'Copy'), share,
      h('button', { class: 'btn small', onclick: () => slot.replaceChildren() }, 'Hide')));
  slot.replaceChildren(box);
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Form for someone's name. Calls `save({ name })`; shows the error and keeps the form open if it fails. */
function nameForm(member, save, onClose) {
  const name = h('input', { type: 'text', value: member.name, maxlength: 32, required: true, autocomplete: 'off', spellcheck: false });
  return h('form', { class: 'linkbox namebox', onsubmit: async (e) => {
    e.preventDefault();
    try { await save({ name: name.value }); } catch (err) { toast(err.message, true); }
  } },
    h('label', { text: 'Name' }), name,
    h('div', { class: 'row' }, h('button', { class: 'btn small primary', type: 'submit' }, 'Save'),
      onClose && h('button', { class: 'btn small', type: 'button', onclick: onClose }, 'Close')));
}

// The signed-in member's own name and login link (opens under the header).
function toggleProfile() {
  const slot = $('profile');
  if (slot.childNodes.length) return slot.replaceChildren();
  const linkSlot = h('div');
  slot.replaceChildren(nameForm(S.me, async (change) => {
    const r = await api('PATCH', '/api/me', change);
    Object.assign(S.me, r.member);
    showWho(); toast('Saved ✓');
    slot.replaceChildren(); render();
  }, () => slot.replaceChildren()), linkSlot);
  showMyLink(linkSlot);
}

async function showMyLink(slot) {
  try {
    const { link } = await api('GET', '/api/me/link');
    if (link) return linkBox(S.me.name, link, slot, 'Your personal login link. Use it to open the app on another device. Keep it private, it works like a password.');
    slot.replaceChildren(h('div', { class: 'linkbox' },
      h('div', { class: 'linkhint', text: 'Your link can’t be shown. Create a new one: your old link stops working, but devices where you are logged in stay logged in.' }),
      h('div', { class: 'row' },
        confirmButton('Create new link', 'Old link stops working. Sure?', 'btn small primary', run(async () => {
          const r = await api('POST', '/api/me/link');
          linkBox(S.me.name, r.link, slot, 'Your new personal login link. Keep it private, it works like a password.');
        })),
        h('button', { class: 'btn small', onclick: () => slot.replaceChildren() }, 'Hide'))));
  } catch (e) {
    toast(e.message, true);
  }
}

// ---------- Admin: sorting (categories, words, stores, tabs) ----------
const catOptions = (cats, selected) => [h('option', { value: '' }, 'Choose category…'),
  ...cats.map((c) => h('option', { value: c.id, selected: c.id === selected }, c.name))];

/** Clears words from the "Unknown words" list without saving them to a category. */
async function hideWords(words) {
  const send = (hidden) => api('POST', '/api/admin/hidden-words', { words, hidden });
  await send(true);
  render();
  undoToast(words.length === 1 ? `${words[0]} cleared` : `${words.length} words cleared`, async () => {
    await send(false);
    toast('Brought back ✓');
    render();
  });
}

function catalogAdmin(cat) {
  const out = [];
  const byName = cat.categories;

  // 1. Words nobody has sorted yet
  if (cat.unknown.length) {
    out.push(h('h2', { text: `Unknown words (${cat.unknown.length})` }),
      h('p', { class: 'hint', text: 'These landed in "Muut". Pick a category to teach the app, or tap × to clear a word without saving it. Clearing does not remove anything from the lists or the history.' }),
      h('div', { class: 'card' }, cat.unknown.map((u) => {
        const sel = h('select', { 'aria-label': `Category for ${u.word}` }, catOptions(byName));
        return h('form', { class: 'adminrow', onsubmit: run(async () => {
          if (!sel.value) return toast('Choose a category first', true);
          await api('POST', '/api/admin/keywords', { word: u.word, category_id: Number(sel.value) });
          toast(`${u.word} → ${sel.selectedOptions[0].textContent} ✓`);
          render();
        }) }, h('span', { class: 'nm', text: u.word + (u.count > 1 ? ` (${u.count}×)` : '') }), sel,
        h('button', { class: 'btn small primary', type: 'submit' }, 'Save'),
        h('button', { class: 'clear', type: 'button', 'aria-label': `Clear ${u.word}`, title: 'Clear without saving', onclick: run(() => hideWords([u.word])) }, '×'));
      }), cat.unknown.length > 1 ? h('div', { class: 'row' }, h('span', { class: 'spacer' }),
        confirmButton('Clear all', `Clear ${cat.unknown.length} words without saving?`, 'btn small', run(() => hideWords(cat.unknown.map((u) => u.word))))) : null));
  }
  if (cat.hidden.length) {
    out.push(h('details', { class: 'hiddenwords' }, h('summary', { text: `Cleared words (${cat.hidden.length})` }),
      h('p', { class: 'hint', text: 'Tap a word to bring it back to the unknown words.' }),
      h('div', { class: 'words' }, cat.hidden.map((w) => h('button', { class: 'btn small', onclick: run(async () => {
        await api('POST', '/api/admin/hidden-words', { words: [w], hidden: false });
        render();
      }) }, w)))));
  }

  // 2. Store order + categories
  if (!cat.stores.some((st) => st.id === S.adminStore)) S.adminStore = cat.stores[0]?.id ?? null;
  const store = cat.stores.find((st) => st.id === S.adminStore);
  out.push(h('h2', { text: 'Walking order' }),
    h('p', { class: 'hint', text: 'The order of the sub-headings on the list, per store. Drag ⠿ to change the order. Tap a category to rename it or see its words.' }));
  if (cat.stores.length > 1) {
    out.push(h('div', { class: 'seg block' }, cat.stores.map((st) => h('button', {
      class: st.id === S.adminStore ? 'active' : '', onclick: () => { S.adminStore = st.id; render(); },
    }, st.name))));
  }
  if (store) {
    const catById = new Map(byName.map((c) => [c.id, c]));
    const order = [...store.order.filter((id) => catById.has(id)), ...byName.map((c) => c.id).filter((id) => !store.order.includes(id))];
    const save = async (next) => {
      await api('PATCH', `/api/admin/stores/${store.id}`, { order: next });
      toast(`Walking order saved for ${store.name} ✓`);
      render();
    };
    const orderList = h('ol', { class: 'order' });
    orderList.append(...order.map((id, i) => {
        const c = catById.get(id);
        const slot = h('div', { class: 'catslot' });
        if (S.openCat === id) setTimeout(() => categoryPanel(c, slot, byName), 0);
        const li = h('li', { 'data-cat': id });
        const grip = h('button', { class: 'handle', 'aria-label': `Move ${c.name}`, title: 'Drag to change the walking order' }, '⠿');
        dragFrom(grip, li, { kind: 'order', categoryId: id, order, list: orderList, save });
        li.append(
          h('div', { class: 'orderrow' },
            grip,
            h('span', { class: 'pos', text: String(i + 1) }),
            h('button', { class: 'catname', onclick: () => {
              if (S.openCat === id) { S.openCat = null; slot.replaceChildren(); return; }
              S.openCat = id; categoryPanel(c, slot, byName);
            } }, h('span', { text: c.name }), h('span', { class: 'muted', text: ` ${c.words}` }))),
          slot);
        return li;
      }));
    const newCat = h('input', { type: 'text', placeholder: 'New category', maxlength: 40, required: true });
    out.push(h('div', { class: 'card' },
      orderList,
      h('form', { class: 'row', onsubmit: run(async () => {
        await api('POST', '/api/admin/categories', { name: newCat.value });
        toast('Category added at the end ✓');
        render();
      }) }, h('div', { class: 'spacer' }, newCat), h('button', { class: 'btn primary', type: 'submit' }, 'Add'))));
  }

  // 3. Stores
  const newStore = h('input', { type: 'text', placeholder: 'New store, e.g. Lidl', maxlength: 40, required: true });
  out.push(h('h2', { text: 'Stores' }), h('div', { class: 'card' },
    cat.stores.map((st) => renameRow(st.name, async (name) => api('PATCH', `/api/admin/stores/${st.id}`, { name }),
      cat.stores.length > 1 ? confirmButton('Delete', 'Delete store?', 'btn small danger', run(async () => {
        await api('DELETE', `/api/admin/stores/${st.id}`); render();
      })) : null)),
    h('form', { class: 'row', onsubmit: run(async () => {
      await api('POST', '/api/admin/stores', { name: newStore.value, ...(store ? { copy_from: store.id } : {}) });
      toast(`Added; its order is a copy of ${store?.name || 'the first store'} ✓`);
      render();
    }) }, h('div', { class: 'spacer' }, newStore), h('button', { class: 'btn primary', type: 'submit' }, 'Add'))));

  // 4. Tabs
  const newList = h('input', { type: 'text', placeholder: 'New tab', maxlength: 32, required: true });
  out.push(h('h2', { text: 'Tabs' }),
    h('p', { class: 'hint', text: '"Sorted" tabs are grouped by category in the store order. Deleting a tab also deletes its history.' }),
    h('div', { class: 'card' },
      cat.lists.map((l) => renameRow(l.name, async (name) => api('PATCH', `/api/admin/lists/${l.id}`, { name }),
        h('button', { class: 'btn small' + (l.sorted ? ' on' : ''), 'aria-pressed': String(l.sorted), onclick: run(async () => {
          await api('PATCH', `/api/admin/lists/${l.id}`, { sorted: !l.sorted }); render();
        }) }, l.sorted ? 'Sorted ✓' : 'Not sorted'),
        cat.lists.length > 1 ? confirmButton('Delete', 'Delete tab + history?', 'btn small danger', run(async () => {
          await api('DELETE', `/api/admin/lists/${l.id}`); render();
        })) : null)),
      h('form', { class: 'row', onsubmit: run(async () => {
        await api('POST', '/api/admin/lists', { name: newList.value });
        render();
      }) }, h('div', { class: 'spacer' }, newList), h('button', { class: 'btn primary', type: 'submit' }, 'Add'))));
  return out;
}

/** A name with an inline rename form, plus extra buttons. */
function renameRow(name, save, ...extra) {
  const input = h('input', { type: 'text', value: name, maxlength: 40, required: true, 'aria-label': 'Name' });
  return h('form', { class: 'adminrow', onsubmit: run(async () => {
    if (input.value.trim() === name) return;
    await save(input.value);
    toast('Saved ✓');
    render();
  }) }, input, h('button', { class: 'btn small', type: 'submit' }, 'Rename'), ...extra);
}

/** Opens under a category in the walking order: rename, its words, add a word, delete. */
async function categoryPanel(c, slot, cats) {
  const { keywords } = await api('GET', `/api/admin/keywords?category_id=${c.id}`);
  const word = h('input', { type: 'text', placeholder: 'Add a word, e.g. brie', maxlength: 60, required: true, autocapitalize: 'none' });
  slot.replaceChildren(h('div', { class: 'catpanel' },
    renameRow(c.name, async (name) => api('PATCH', `/api/admin/categories/${c.id}`, { name })),
    h('label', { text: `Words (${keywords.length}). Items containing these words are sorted here. Tap × to remove.` }),
    h('div', { class: 'words' }, keywords.map((k) => h('span', { class: 'word' + (k.learned ? ' learned' : '') },
      h('span', { text: k.word }),
      h('button', { class: 'x', 'aria-label': `Remove ${k.word}`, onclick: run(async () => {
        await api('DELETE', `/api/admin/keywords/${encodeURIComponent(k.word)}`);
        categoryPanel(c, slot, cats);
      }) }, '×')))),
    h('form', { class: 'row', onsubmit: run(async () => {
      await api('POST', '/api/admin/keywords', { word: word.value, category_id: c.id });
      toast('Word added ✓');
      categoryPanel(c, slot, cats);
    }) }, h('div', { class: 'spacer' }, word), h('button', { class: 'btn small primary', type: 'submit' }, 'Add word')),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }),
      confirmButton('Delete category', 'Its items go to Muut. Sure?', 'btn small danger', run(async () => {
        await api('DELETE', `/api/admin/categories/${c.id}`);
        S.openCat = null;
        render();
      })))));
}

// ---------- Admin ----------
async function adminView() {
  const [{ members }, catalog] = await Promise.all([api('GET', '/api/admin/members'), api('GET', '/api/admin/catalog')]);
  const wrap = h('div');
  wrap.append(...catalogAdmin(catalog));

  // Settings
  const sName = h('input', { type: 'text', value: S.settings.name, maxlength: 32 });
  const sTz = h('input', { type: 'text', value: S.settings.timezone });
  wrap.append(h('h2', { text: 'App settings' }), h('form', { class: 'card', onsubmit: run(async () => {
    const r = await api('PATCH', '/api/admin/settings', { name: sName.value, timezone: sTz.value });
    S.settings = r.settings; showName(); toast('Saved ✓');
  }) },
    h('div', { class: 'grid2' },
      h('div', {}, h('label', { text: 'App name' }), sName),
      h('div', {}, h('label', { text: 'Time zone' }), sTz)),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', type: 'submit' }, 'Save')),
  ));

  // Members
  const newName = h('input', { type: 'text', placeholder: 'Name', maxlength: 32, required: true });
  const newRole = h('select', { 'aria-label': 'Role' }, h('option', { value: 'member' }, 'Member'), h('option', { value: 'admin' }, 'Admin'));
  const pending = S.pendingLink;
  S.pendingLink = null;
  const afterRender = [];
  const memberCard = h('div', { class: 'card' },
    members.map((m) => {
      const slot = h('div', { class: 'linkslot' });
      if (pending && pending.id === m.id) afterRender.push(() => linkBox(m.name, pending.link, slot));
      return h('div', { class: 'member' + (m.active ? '' : ' inactive') },
        h('span', { class: 'nm', text: m.name + (m.role === 'admin' ? ' ★' : '') + (m.has_password ? ' 🔑' : '') }),
        m.has_password ? confirmButton('Password off', 'Turn off password?', 'btn small', run(async () => {
          await api('PATCH', `/api/admin/members/${m.id}`, { password_off: true }); render();
        })) : null,
        h('button', { class: 'btn small', onclick: () => {
          if (slot.firstChild?.classList?.contains('namebox')) return slot.replaceChildren();
          slot.replaceChildren(nameForm(m, async (change) => {
            const r = await api('PATCH', `/api/admin/members/${m.id}`, change);
            if (m.id === S.me.id) { Object.assign(S.me, r.member); showWho(); }
            toast('Saved ✓'); render();
          }, () => slot.replaceChildren()));
        } }, 'Edit name'),
        m.active && h('button', { class: 'btn small', onclick: run(async () => {
          if (slot.firstChild && !slot.firstChild.classList?.contains('namebox')) return slot.replaceChildren();
          const r = await api('GET', `/api/admin/members/${m.id}/link`);
          if (r.link) linkBox(m.name, r.link, slot);
          else slot.replaceChildren(h('div', { class: 'linkbox' }, h('div', { class: 'linkhint', text: `${m.name}'s link can't be shown. Use "New link" to make one (this logs them out everywhere).` })));
        }) }, 'Show link'),
        m.active && confirmButton('New link', 'Old link stops working. Sure?', 'btn small', run(async () => {
          const r = await api('POST', `/api/admin/members/${m.id}/link`); linkBox(m.name, r.link, slot);
        })),
        m.role === 'admin'
          // Taking away admin rights also removes their admin password, so ask first.
          ? confirmButton('Make member', m.id === S.me.id ? 'Remove YOUR admin?' : 'Remove admin?', 'btn small', run(async () => {
            await api('PATCH', `/api/admin/members/${m.id}`, { role: 'member' });
            if (m.id === S.me.id) return location.replace(location.pathname); // you are no longer an admin
            render();
          }))
          : h('button', { class: 'btn small', onclick: run(async () => { await api('PATCH', `/api/admin/members/${m.id}`, { role: 'admin' }); render(); }) }, 'Make admin'),
        h('button', { class: 'btn small', onclick: run(async () => { await api('PATCH', `/api/admin/members/${m.id}`, { active: !m.active }); render(); }) }, m.active ? 'Deactivate' : 'Activate'),
        !m.active && confirmButton('Delete', 'Delete forever?', 'btn small danger', run(async () => {
          await api('DELETE', `/api/admin/members/${m.id}`); render();
        })),
        slot,
      );
    }),
    h('form', { class: 'row', onsubmit: run(async () => {
      const r = await api('POST', '/api/admin/members', { name: newName.value, role: newRole.value });
      S.pendingLink = { id: r.member.id, link: r.link };
      await render();
    }) }, h('div', { class: 'spacer' }, newName), newRole, h('button', { class: 'btn primary', type: 'submit' }, 'Add')),
  );
  wrap.append(h('h2', { text: 'Members' }),
    h('p', { class: 'hint', text: 'Adding someone shows their personal login link. Send it privately. Deactivated members cannot log in.' }),
    memberCard);
  setTimeout(() => afterRender.forEach((f) => f()), 0);
  return wrap;
}

boot();
