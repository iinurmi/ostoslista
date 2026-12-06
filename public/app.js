// Frontend: plain JS, no build step. All user data goes into the DOM via textContent (never innerHTML) to avoid XSS.
// Rules: no root-absolute URLs ("/..."), so the app works under a sub-path. Call the API with api().

const S = {
  me: null, settings: null, today: null, tab: 'home',
  lists: [], stores: [], categories: [], listId: null, data: null, dataJson: '', editing: null, openTrip: null, adminStore: null, openCat: null,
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
    onclick: () => { S.listId = l.id; S.editing = null; S.openTrip = null; localStorage.setItem('listId', l.id); onPick(); },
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

  const input = h('input', { type: 'text', placeholder: 'Add item, e.g. "2 maito"', maxlength: 120, required: true,
    autocomplete: 'off', autocapitalize: 'none', enterkeyhint: 'done', 'aria-label': 'New item' });
  const add = h('form', { class: 'addform', onsubmit: run(async () => {
    const text = input.value;
    if (!text.trim()) return;
    input.value = '';
    try {
      const r = await api('POST', `/api/lists/${S.listId}/items`, { text });
      S.flash = r.item.id;
    } catch (e) { input.value = text; throw e; }
    await fetchList();
    drawList();
  }) }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));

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

  return h('div', {}, listChips(render), stores, add, h('div', { id: 'listSlot' }, listBody()));
}

function drawList() {
  const slot = $('listSlot');
  if (slot) slot.replaceChildren(...listBody());
}

function listBody() {
  const { list, groups, checked } = S.data;
  const out = [];
  if (!groups.length && !checked.length) {
    out.push(h('p', { class: 'hint center', text: 'The list is empty. Add the first item above.' }));
  }
  // "Muut" gets its own highlighted box; the sorted groups share one box with small sub-headings.
  const sortedBox = h('div', { class: 'card groups' });
  for (const g of groups) {
    const unknown = g.categoryId === null && list.sorted;
    const section = h('section', { class: 'group' + (unknown ? ' card unknown' : '') },
      g.name ? h('h3', { class: 'grouphead', text: g.name }) : null,
      unknown ? h('p', { class: 'hint small', text: 'Not sorted yet. Tap an item to move it to the right place; it will be remembered.' }) : null,
      h('ul', { class: 'items' }, g.items.map((it) => itemRow(it))));
    if (unknown) out.push(section);
    else sortedBox.append(section);
  }
  if (sortedBox.childNodes.length) out.push(sortedBox);
  if (checked.length) {
    const place = list.sorted ? storeName(list.store_id) : null;
    out.push(h('section', { class: 'card groups cart' },
      h('section', { class: 'group' }, h('h3', { class: 'grouphead', text: `In the cart (${checked.length})` }),
        h('ul', { class: 'items' }, checked.map((it) => itemRow(it))))),
    h('div', { class: 'row donebar' },
      confirmButton(place ? `Shopping done at ${place}` : 'Shopping done', `Save ${checked.length} to history?`, 'btn primary wide', run(async () => {
        const r = await api('POST', `/api/lists/${S.listId}/done`);
        toast(`Saved: ${r.trip.count} items at ${r.trip.place} ✓`);
        await fetchList();
        drawList();
      }))));
  }
  S.flash = null;
  return out;
}

function itemRow(it) {
  const li = h('li', { class: 'item' + (it.checked ? ' done' : '') + (S.flash === it.id ? ' flash' : '') });
  const toggle = run(async () => {
    li.classList.toggle('done'); // feels instant in the shop; the server answer redraws it
    await api('PATCH', `/api/items/${it.id}`, { checked: !it.checked });
    await fetchList();
    drawList();
  });
  li.append(
    h('button', { class: 'check', 'aria-label': it.checked ? `Put ${it.text} back` : `Got ${it.text}`, onclick: toggle }, it.checked ? '✓' : ''),
    h('button', { class: 'text', onclick: () => openEditor(it, li), 'aria-label': `Edit ${it.text}` },
      h('span', { text: it.text }), it.qty ? h('span', { class: 'qty', text: it.qty }) : null),
  );
  if (it.suggestion && !it.checked) {
    li.append(h('div', { class: 'suggest' },
      h('span', { text: `Did you mean “${it.suggestion}”?` }),
      h('button', { class: 'btn small', onclick: run(async () => {
        await api('PATCH', `/api/items/${it.id}`, { text: it.suggestion });
        await fetchList();
        drawList();
      }) }, 'Fix')));
  }
  if (S.editing === it.id) setTimeout(() => openEditor(it, li, true), 0);
  return li;
}

/** Edit panel under an item: name, amount, category (moving teaches the word), delete. */
function openEditor(it, li, reopen = false) {
  const old = li.querySelector('.editor');
  if (old && !reopen) { old.remove(); S.editing = null; return; }
  if (old) return;
  document.querySelectorAll('.editor').forEach((e) => e.remove());
  S.editing = it.id;
  const list = S.data.list;
  const text = h('input', { type: 'text', value: it.text, maxlength: 120, required: true, autocomplete: 'off', 'aria-label': 'Name' });
  const qty = h('input', { type: 'text', value: it.qty || '', maxlength: 20, placeholder: 'e.g. 2 or 1 kg', autocomplete: 'off', 'aria-label': 'Amount' });
  let cat = null;
  if (list.sorted) {
    const order = storeOrderCategories();
    cat = h('select', { 'aria-label': 'Category' },
      h('option', { value: '' }, 'Muut (not sorted)'),
      order.map((c) => h('option', { value: c.id, selected: c.id === it.category_id }, c.name)));
  }
  const close = () => { S.editing = null; ed.remove(); };
  const ed = h('form', { class: 'editor', onsubmit: run(async () => {
    const body = {};
    if (text.value.trim() !== it.text) body.text = text.value;
    if ((qty.value.trim() || null) !== (it.qty || null)) body.qty = qty.value;
    const newCat = cat ? (cat.value ? Number(cat.value) : null) : undefined;
    if (cat && newCat !== it.category_id) body.category_id = newCat;
    if (Object.keys(body).length) {
      await api('PATCH', `/api/items/${it.id}`, body);
      if (body.category_id) toast(`Remembered: ${(body.text || it.text).trim()} → ${cat.selectedOptions[0].textContent} ✓`);
    }
    S.editing = null;
    await fetchList();
    drawList();
  }) },
    h('div', { class: 'grid2' }, h('div', {}, h('label', { text: 'Name' }), text), h('div', {}, h('label', { text: 'Amount' }), qty)),
    cat ? h('div', {}, h('label', { text: 'Category (moving it here is remembered)' }), cat) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'submit' }, 'Save'),
      h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'),
      h('span', { class: 'spacer' }),
      confirmButton('Delete', 'Delete?', 'btn danger', run(async () => {
        await api('DELETE', `/api/items/${it.id}`);
        S.editing = null;
        await fetchList();
        drawList();
      }))));
  li.append(ed);
}

/** Categories in the walking order of the list's current store (for the "move to" picker). */
function storeOrderCategories() {
  const order = S.data.order || [];
  if (!order.length) return S.categories;
  const byId = new Map(S.categories.map((c) => [c.id, c]));
  const out = order.map((id) => byId.get(id)).filter(Boolean);
  return [...out, ...S.categories.filter((c) => !order.includes(c.id))];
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

function catalogAdmin(cat) {
  const out = [];
  const byName = cat.categories;

  // 1. Words nobody has sorted yet
  if (cat.unknown.length) {
    out.push(h('h2', { text: `Unknown words (${cat.unknown.length})` }),
      h('p', { class: 'hint', text: 'These landed in "Muut". Pick a category to teach the app; if it is a typo, fix it on the list instead.' }),
      h('div', { class: 'card' }, cat.unknown.map((u) => {
        const sel = h('select', { 'aria-label': `Category for ${u.word}` }, catOptions(byName));
        return h('form', { class: 'adminrow', onsubmit: run(async () => {
          if (!sel.value) return toast('Choose a category first', true);
          await api('POST', '/api/admin/keywords', { word: u.word, category_id: Number(sel.value) });
          toast(`${u.word} → ${sel.selectedOptions[0].textContent} ✓`);
          render();
        }) }, h('span', { class: 'nm', text: u.word + (u.count > 1 ? ` (${u.count}×)` : '') }), sel,
        h('button', { class: 'btn small primary', type: 'submit' }, 'Save'));
      })));
  }

  // 2. Store order + categories
  if (!cat.stores.some((st) => st.id === S.adminStore)) S.adminStore = cat.stores[0]?.id ?? null;
  const store = cat.stores.find((st) => st.id === S.adminStore);
  out.push(h('h2', { text: 'Walking order' }),
    h('p', { class: 'hint', text: 'The order of the sub-headings on the list, per store. Tap a category to rename it or see its words.' }));
  if (cat.stores.length > 1) {
    out.push(h('div', { class: 'seg block' }, cat.stores.map((st) => h('button', {
      class: st.id === S.adminStore ? 'active' : '', onclick: () => { S.adminStore = st.id; render(); },
    }, st.name))));
  }
  if (store) {
    const catById = new Map(byName.map((c) => [c.id, c]));
    const order = [...store.order.filter((id) => catById.has(id)), ...byName.map((c) => c.id).filter((id) => !store.order.includes(id))];
    const move = (i, d) => run(async () => {
      const next = [...order];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      await api('PATCH', `/api/admin/stores/${store.id}`, { order: next });
      render();
    });
    const newCat = h('input', { type: 'text', placeholder: 'New category', maxlength: 40, required: true });
    out.push(h('div', { class: 'card' },
      h('ol', { class: 'order' }, order.map((id, i) => {
        const c = catById.get(id);
        const slot = h('div', { class: 'catslot' });
        if (S.openCat === id) setTimeout(() => categoryPanel(c, slot, byName), 0);
        return h('li', {},
          h('div', { class: 'orderrow' },
            h('span', { class: 'pos', text: String(i + 1) }),
            h('button', { class: 'catname', onclick: () => {
              if (S.openCat === id) { S.openCat = null; slot.replaceChildren(); return; }
              S.openCat = id; categoryPanel(c, slot, byName);
            } }, h('span', { text: c.name }), h('span', { class: 'muted', text: ` ${c.words}` })),
            h('button', { class: 'btn small', disabled: i === 0, 'aria-label': `Move ${c.name} up`, onclick: move(i, -1) }, '↑'),
            h('button', { class: 'btn small', disabled: i === order.length - 1, 'aria-label': `Move ${c.name} down`, onclick: move(i, 1) }, '↓')),
          slot);
      })),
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
