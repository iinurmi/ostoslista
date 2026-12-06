// Frontend: plain JS, no build step. All user data goes into the DOM via textContent (never innerHTML) to avoid XSS.
// Rules: no root-absolute URLs ("/..."), so the app works under a sub-path. Call the API with api().

const S = { me: null, settings: null, today: null, tab: 'home', items: [] };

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
    main.replaceChildren(S.tab === 'admin' ? await adminView() : await homeView());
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

// ---------- EXAMPLE FEATURE: shared list (replace with your app) ----------
async function homeView() {
  S.items = (await api('GET', '/api/items')).items;
  const input = h('input', { type: 'text', placeholder: 'Add an item…', maxlength: 120, required: true, autocomplete: 'off', 'aria-label': 'New item' });
  const add = h('form', { class: 'addform', onsubmit: run(async () => {
    await api('POST', '/api/items', { text: input.value });
    input.value = '';
    await render();
    $('main').querySelector('.addform input')?.focus();
  }) }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));

  const doneCount = S.items.filter((i) => i.done).length;
  const list = S.items.length
    ? h('ul', { class: 'items' }, S.items.map((it) => h('li', { class: 'item' + (it.done ? ' done' : '') },
      h('button', { class: 'check', 'aria-label': it.done ? `Mark ${it.text} not done` : `Mark ${it.text} done`,
        onclick: run(async () => { await api('PATCH', `/api/items/${it.id}`, { done: !it.done }); render(); }) }, it.done ? '✓' : ''),
      h('span', { class: 'text', text: it.text }),
      confirmButton('Delete', 'Sure?', 'btn small', run(async () => { await api('DELETE', `/api/items/${it.id}`); render(); })))))
    : h('p', { class: 'hint', text: 'Nothing here yet. Add the first item above.' });

  return h('div', {}, add, h('div', { class: 'card' }, list),
    doneCount ? h('div', { class: 'row' }, h('span', { class: 'spacer' }),
      confirmButton(`Remove ${doneCount} done`, 'Remove them?', 'btn', run(async () => {
        const r = await api('POST', '/api/items/clear-done');
        toast(`Removed ${r.removed} ✓`);
        render();
      }))) : null);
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

// ---------- Admin ----------
async function adminView() {
  const { members } = await api('GET', '/api/admin/members');
  const wrap = h('div');

  // Settings
  const sName = h('input', { type: 'text', value: S.settings.name, maxlength: 32 });
  const sTz = h('input', { type: 'text', value: S.settings.timezone });
  wrap.append(h('h2', { text: 'Settings' }), h('form', { class: 'card', onsubmit: run(async () => {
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
