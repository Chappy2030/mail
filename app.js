'use strict';
// ChappyMail web app. Talks to the local server's /api.

const $ = (s) => document.querySelector(s);
const S = {
  accounts: [],
  view: { acct: 'all', folder: '@inbox', title: 'All inboxes' },
  items: [], page: 0, more: false, q: '',
  selected: new Set(), current: null, showImages: false,
  folders: {}, open: {}, mode: 'mail',
};

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = (m) => m.acct + '|' + m.folder + '|' + m.uid;
const acctById = (id) => S.accounts.find((a) => a.id === id);
const color = (id) => (acctById(id) || {}).color || '#888';
const myEmails = () => new Set(S.accounts.map((a) => a.email.toLowerCase()));

// Same Supabase project and publishable key as Money Thing (money.chappy.fish).
const sb = supabase.createClient('https://ylmqvrefuphrbldrslvi.supabase.co', 'sb_publishable_1vrWWfnBt5fKZrKxgurGUQ_jmiFSnhI');

// Calls the "mail" edge function. path is "op" or "op?a=1&b=2"; body adds more fields.
async function api(path, body) {
  const [op, qs] = path.split('?');
  const payload = Object.assign({ op: op === 'accounts' && body ? 'accounts/save' : op }, Object.fromEntries(new URLSearchParams(qs || '')), body || {});
  const { data, error } = await sb.functions.invoke('mail', { body: payload });
  if (!error) return data;
  let msg = error.message, status = 0;
  try { status = error.context.status; const j = await error.context.json(); msg = j.error || msg; } catch (_) { /* no json */ }
  if (status === 401 || msg === 'mfa_required') { showLogin(); throw new Error('Please sign in again'); }
  if (/Failed to send|fetch/i.test(msg) && !status) msg = "Couldn't reach the mail service. Check your connection.";
  throw new Error(msg);
}

let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), bad ? 6000 : 3000);
}
const fail = (e) => toast(e.message || String(e), true);

function fmtDate(iso, long) {
  const d = new Date(iso);
  if (isNaN(d) || d.getFullYear() < 1980) return '';
  if (long) return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: '2-digit', month: 'numeric', day: 'numeric' });
}
const who = (a) => (a ? a.name || a.email : '(unknown)');
function initials(a) {
  const n = (a && (a.name || a.email)) || '?';
  const p = n.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/);
  return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
function hue(s) { let x = 0; for (const c of s || '') x = (x * 31 + c.charCodeAt(0)) | 0; return Math.abs(x) % 360; }

// ---------- login ----------
let loginStep = 'pw';
function showLogin(step, msg) {
  loginStep = step || 'pw';
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#pwStep').hidden = loginStep !== 'pw';
  $('#codeStep').hidden = loginStep !== 'code';
  $('#loginOut').hidden = loginStep === 'pw';
  $('#forgotLink').hidden = loginStep !== 'pw';
  $('#loginBtn').textContent = loginStep === 'code' ? 'Verify' : 'Sign in';
  $('#loginBtn').disabled = false;
  $('#loginBtn').hidden = loginStep === 'out';
  $('#loginErr').textContent = msg || '';
  (loginStep === 'code' ? $('#loginCode') : $('#loginEmail').value ? $('#loginPw') : $('#loginEmail')).focus();
}
function friendly(e) {
  const c = (e && (e.code || e.message)) || '';
  if (/invalid_credentials|Invalid login/i.test(c)) return 'Wrong email or password.';
  if (/email_not_confirmed/i.test(c)) return 'Confirm your email first (check your inbox).';
  if (/mfa|totp|invalid_code|code/i.test(c)) return 'That code did not work. Use the newest code and check your device clock.';
  if (/rate|too many/i.test(c)) return 'Too many tries. Wait a minute and try again.';
  return (e && e.message) || 'Something went wrong.';
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  $('#loginBtn').disabled = true;
  try {
    if (loginStep === 'pw') {
      const { error } = await sb.auth.signInWithPassword({ email: $('#loginEmail').value.trim(), password: $('#loginPw').value });
      if (error) throw error;
      $('#loginPw').value = '';
    } else {
      const code = $('#loginCode').value.trim();
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6 digits from your app.');
      const { data: f } = await sb.auth.mfa.listFactors();
      const fac = f && f.totp && f.totp[0];
      if (!fac) throw new Error('No authenticator is set up on this account.');
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: fac.id, code });
      if (error) throw error;
      $('#loginCode').value = '';
    }
    await start();
  } catch (err) { $('#loginErr').textContent = friendly(err); $('#loginBtn').disabled = false; }
});
$('#loginOut').onclick = async () => { await sb.auth.signOut(); showLogin('pw'); };

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin('pw');
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') return showLogin('code');
  try { S.accounts = await api('accounts'); }
  catch (e) { return showLogin(/allowed/.test(e.message) ? 'out' : 'pw', e.message); }
  S.me = session.user.email;
  $('#login').hidden = true;
  $('#app').hidden = false;
  // Back from "Sign in with Google/Microsoft": the provider sent us ?code=…&state=….
  const q = new URLSearchParams(location.search);
  let oauthErr = '';
  if (q.has('state') || q.has('error')) {
    history.replaceState(null, '', location.pathname);
    if (q.get('error')) oauthErr = q.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in failed: ' + (q.get('error_description') || q.get('error'));
    else {
      toast('Adding your account…');
      try {
        const r = await api('oauth/finish', { code: q.get('code') || '', state: q.get('state') });
        S.accounts = await api('accounts');
        S.folders = {};
        toast(r.email + ' added ✓');
      } catch (e) { oauthErr = e.message; }
    }
  }
  renderNav();
  if (oauthErr || !S.accounts.length) { showSettings(!S.accounts.length); if (oauthErr) toast(oauthErr, true); }
  else openView({ acct: 'all', folder: '@inbox', title: 'All inboxes' });
}

// Sends the browser to Google/Microsoft; they send it back to start() above.
async function oauthGo(provider, burner, btn) {
  if (btn) btn.disabled = true;
  try { const r = await api('oauth/start', { provider, burner: !!burner }); location.href = r.url; }
  catch (e) { fail(e); if (btn) btn.disabled = false; }
}
const OAUTH_NAMES = { google: 'Google', microsoft: 'Microsoft' };

// ---------- sidebar ----------
const UNIFIED = [['@inbox', '📥', 'Inbox'], ['@sent', '📤', 'Sent'], ['@junk', '⚠️', 'Spam'], ['@trash', '🗑️', 'Trash']];
const ICONS = { inbox: '📥', sent: '📤', junk: '⚠️', trash: '🗑️', drafts: '📝', archive: '🗄️', all: '🗂️', flagged: '⭐' };

// Email providers, worked out from each account's server or address.
const PROVIDERS = [
  { id: 'gmail', label: 'Gmail', color: '#ea4335', re: /gmail|googlemail|google/ },
  { id: 'outlook', label: 'Outlook', color: '#0078d4', re: /outlook|office365|hotmail|live\.|msn\./ },
  { id: 'icloud', label: 'iCloud', color: '#8e8e93', re: /icloud|me\.com|mac\.com|mail\.me\./ },
  { id: 'yahoo', label: 'Yahoo', color: '#6001d2', re: /yahoo|ymail|rocketmail/ },
  { id: 'aol', label: 'AOL', color: '#ff0b00', re: /aol\./ },
  { id: 'zoho', label: 'Zoho', color: '#e42527', re: /zoho/ },
];
const OTHER = { id: 'other', label: 'Other', color: '#6b7385' };
function provider(a) {
  if (!a) return OTHER;
  const s = ((a.imapHost || '') + ' ' + (a.email || '')).toLowerCase();
  return PROVIDERS.find((p) => p.re.test(s)) || OTHER;
}
// Burner accounts (addresses used only for sign-ups) get their own group instead of their provider's.
const BURNER = { id: 'burner', label: '🔥 Burners', color: '#f76b15' };
const group = (a) => (a && a.burner ? BURNER : provider(a));
const provOf = (acctId) => group(acctById(acctId));
// Groups that have at least one account, in a fixed order (burners last).
const usedProviders = () => [...PROVIDERS, OTHER, BURNER].filter((p) => S.accounts.some((a) => group(a).id === p.id));
const isBurner = (acctId) => !!(acctById(acctId) || {}).burner;
// Messages shown after the tab filter. "All" leaves burner mail out so it doesn't clutter the main inbox.
const visible = () => {
  if (S.view.acct !== 'all') return S.items;
  const tab = S.prov || 'all';
  if (tab === 'all') return S.accounts.every((a) => a.burner) ? S.items : S.items.filter((m) => !isBurner(m.acct));
  return S.items.filter((m) => provOf(m.acct).id === tab);
};

function navItem(icon, label, on, click, dotColor) {
  return h('button', { class: 'item' + (on ? ' on' : ''), onclick: () => { document.body.classList.remove('show-side'); click(); } },
    dotColor ? h('span', { class: 'ic' }, h('span', { class: 'dot', style: 'background:' + dotColor })) : h('span', { class: 'ic' }, icon),
    h('span', { class: 'lbl' }, label));
}

function renderNav() {
  const nav = $('#nav');
  nav.replaceChildren();
  const v = S.view, mail = S.mode === 'mail';
  if (S.accounts.length) {
    nav.append(h('div', { class: 'sec' }, S.accounts.length > 1 ? 'All accounts' : 'Mail'));
    for (const [f, ic, label] of UNIFIED) {
      nav.append(navItem(ic, label, mail && v.acct === 'all' && v.folder === f,
        () => openView({ acct: 'all', folder: f, title: S.accounts.length > 1 ? 'All ' + label.toLowerCase() : label })));
    }
    for (const p of usedProviders()) for (const a of S.accounts.filter((x) => group(x).id === p.id)) {
      if (a === S.accounts.find((x) => group(x).id === p.id)) nav.append(h('div', { class: 'sec' }, h('span', { class: 'pbadge', style: 'background:' + p.color }, p.label)));
      nav.append(h('div', { class: 'sec acct', title: a.email, onclick: () => toggleAcct(a) },
        h('span', { class: 'dot', style: 'background:' + a.color }), h('span', { class: 'lbl' }, a.email), h('span', { class: 'muted' }, S.open[a.id] ? '▾' : '▸')));
      if (S.open[a.id]) {
        const sub = h('div', { class: 'sub' });
        const fl = S.folders[a.id];
        if (!fl) sub.append(h('div', { class: 'muted small', style: 'padding:4px 10px' }, h('span', { class: 'spin' }), ' Loading folders'));
        else for (const f of fl) {
          sub.append(navItem(ICONS[f.special] || '📁', f.name, mail && v.acct === a.id && v.folder === f.raw,
            () => openView({ acct: a.id, folder: f.raw, title: f.name + ' · ' + a.email })));
        }
        nav.append(sub);
      }
    }
  }
  nav.append(h('div', { class: 'sec' }, 'Tools'));
  nav.append(navItem('🧹', 'Clean up', S.mode === 'cleanup', showCleanup));
  nav.append(navItem('⚙️', 'Settings', S.mode === 'settings', () => showSettings(false)));
}

async function toggleAcct(a) {
  S.open[a.id] = !S.open[a.id];
  renderNav();
  if (S.open[a.id] && !S.folders[a.id]) {
    try { S.folders[a.id] = await api('folders?acct=' + a.id); } catch (e) { S.open[a.id] = false; fail(e); }
    renderNav();
  }
}

$('#menuBtn').onclick = () => document.body.classList.add('show-side');
$('#scrim').onclick = () => document.body.classList.remove('show-side');

// ---------- message list ----------
function setMode(mode) {
  S.mode = mode;
  const wide = mode !== 'mail';
  $('#app').classList.toggle('wide-mode', wide);
  $('#wide').hidden = !wide;
  $('#listPane').hidden = wide;
  $('#readPane').hidden = wide;
  renderNav();
}

function openView(v) {
  S.view = v;
  S.q = '';
  $('#search').value = '';
  setMode('mail');
  $('#listTitle').textContent = v.title;
  closeReader();
  load(false);
}

let loadSeq = 0;
async function load(append, quiet) {
  const seq = ++loadSeq;
  if (!append) { S.page = 0; S.selected.clear(); renderBulk(); }
  const list = $('#list');
  if (!append && !quiet) list.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spin' }), ' Loading…'));
  const v = S.view;
  try {
    const d = await api('messages?acct=' + encodeURIComponent(v.acct) + '&folder=' + encodeURIComponent(v.folder) +
      '&page=' + S.page + (S.q ? '&q=' + encodeURIComponent(S.q) : ''));
    if (seq !== loadSeq) return;
    S.items = append ? S.items.concat(d.items) : d.items;
    S.more = d.more;
    $('#errors').replaceChildren(...(d.errors || []).map((x) => h('div', { class: 'banner' }, x.email + ': ' + x.error)));
    renderList();
  } catch (e) {
    if (seq !== loadSeq) return;
    if (!append) list.replaceChildren(h('div', { class: 'empty' }, e.message));
    else fail(e);
  }
}

// Tabs above the combined inbox: All / Gmail / Outlook / …, each with its unread count.
function renderTabs() {
  const provs = usedProviders();
  const tabs = $('#provTabs');
  if (S.prov && S.prov !== 'all' && !provs.some((p) => p.id === S.prov)) S.prov = 'all';
  if (S.view.acct !== 'all' || provs.length < 2) { tabs.hidden = true; return; }
  tabs.hidden = false;
  const unread = (id) => S.items.filter((m) => !m.seen && (id === 'all' ? !isBurner(m.acct) : provOf(m.acct).id === id)).length;
  const tab = (id, label, color) => {
    const n = unread(id);
    return h('button', { class: 'ptab' + ((S.prov || 'all') === id ? ' on' : ''), role: 'tab', 'aria-selected': (S.prov || 'all') === id ? 'true' : 'false',
      onclick: () => { S.prov = id; S.selected.clear(); renderBulk(); renderList(); } },
      color ? h('span', { class: 'dot', style: 'background:' + color }) : null, label, n ? h('span', { class: 'count' }, n) : null);
  };
  const hasBurners = provs.includes(BURNER);
  tabs.replaceChildren(tab('all', hasBurners ? 'Main' : 'All'), ...provs.map((p) => tab(p.id, p.label, p.id === 'burner' ? null : p.color)));
  const on = tabs.querySelector('.ptab.on');
  if (on) tabs.scrollLeft = Math.max(0, on.offsetLeft - tabs.offsetLeft - 12);
}

function renderList() {
  const list = $('#list');
  renderTabs();
  const items = visible();
  if (!items.length) {
    const which = S.prov && S.prov !== 'all' && S.view.acct === 'all' ? ' in ' + ([...PROVIDERS, OTHER, BURNER].find((p) => p.id === S.prov) || OTHER).label : '';
    list.replaceChildren(h('div', { class: 'empty' }, S.q ? 'Nothing matches that search.' : 'Nothing here' + which + '. 🎉'),
      S.more ? h('button', { class: 'more', onclick: (e) => { e.target.disabled = true; S.page++; load(true); } }, 'Load more') : null);
    return;
  }
  const multi = S.accounts.length > 1;
  const showProv = multi && usedProviders().length > 1 && (S.prov || 'all') === 'all';
  const rows = items.map((m) => {
    const k = key(m);
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Select', checked: S.selected.has(k), onclick: (e) => {
      e.stopPropagation();
      if (e.target.checked) S.selected.add(k); else S.selected.delete(k);
      renderBulk();
    } });
    const fromName = S.view.folder === '@sent' || /sent/i.test(S.view.folder) ? 'To: ' + ((m.to || []).map(who).join(', ') || '—') : who(m.from);
    return h('div', { class: 'row' + (m.seen ? '' : ' unread') + (S.current && key(S.current) === k ? ' on' : ''), role: 'listitem', 'data-k': k, onclick: () => openMessage(m) },
      cb,
      h('div', { class: 'from' }, multi ? h('span', { class: 'dot', style: 'background:' + color(m.acct), title: (acctById(m.acct) || {}).email }) : null,
        h('span', { class: 'who' }, fromName),
        showProv ? h('span', { class: 'pbadge', style: 'background:' + provOf(m.acct).color }, provOf(m.acct).label) : null),
      h('div', { class: 'date' }, h('span', { class: 'flags' }, m.flagged ? '★ ' : ''), m.attach ? '📎 ' : '', fmtDate(m.date)),
      h('div', { class: 'subj' }, m.subject || '(no subject)'));
  });
  if (S.more) rows.push(h('button', { class: 'more', onclick: (e) => { e.target.disabled = true; S.page++; load(true); } }, 'Load more'));
  list.replaceChildren(...rows);
}

function renderBulk() {
  const n = S.selected.size;
  $('#bulk').hidden = n === 0;
  $('#bulkCount').textContent = n + ' selected';
}
$('#bulk').addEventListener('click', async (e) => {
  const act = e.target.dataset && e.target.dataset.bulk;
  if (!act) return;
  if (act === 'clear') { S.selected.clear(); renderBulk(); renderList(); return; }
  const items = S.items.filter((m) => S.selected.has(key(m)));
  await act_(items, act);
  S.selected.clear();
  renderBulk();
});

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  S.q = $('#search').value.trim();
  closeReader();
  load(false);
});
$('#search').addEventListener('search', () => { if (!$('#search').value && S.q) { S.q = ''; load(false); } });
$('#refreshBtn').onclick = () => load(false);

// Apply an action to a list of messages, updating the screen right away.
async function act_(items, action) {
  if (!items.length) return;
  const inTrash = (m) => S.view.folder === '@trash' || ((S.folders[m.acct] || []).find((f) => f.raw === m.folder) || {}).special === 'trash';
  if (action === 'delete' && items.some(inTrash) && !confirm('Delete ' + items.length + ' email(s) forever? This can\'t be undone.')) return;
  const removes = ['archive', 'delete', 'spam', 'inbox'].includes(action);
  const keys = new Set(items.map(key));
  const before = S.items;
  if (removes) {
    S.items = S.items.filter((m) => !keys.has(key(m)));
    if (S.current && keys.has(key(S.current))) closeReader();
  } else {
    for (const m of items) {
      if (action === 'read') m.seen = true;
      if (action === 'unread') m.seen = false;
      if (action === 'star') m.flagged = true;
      if (action === 'unstar') m.flagged = false;
    }
  }
  renderList();
  try {
    await api('action', { action, items: items.map((m) => ({ acct: m.acct, folder: m.folder, uid: m.uid })) });
    const words = { archive: 'Archived', delete: 'Deleted', spam: 'Marked as spam', inbox: 'Moved to inbox', read: 'Marked read', unread: 'Marked unread', star: 'Starred', unstar: 'Unstarred' };
    toast(words[action] + (items.length > 1 ? ' (' + items.length + ')' : ''));
  } catch (e) {
    S.items = before;
    renderList();
    fail(e);
  }
}

// ---------- reading ----------
function closeReader() {
  S.current = null;
  $('#reader').hidden = true;
  $('#readEmpty').hidden = false;
  $('#rFrame').srcdoc = '';
  document.body.classList.remove('show-read');
  document.querySelectorAll('.row.on').forEach((r) => r.classList.remove('on'));
}
$('#backBtn').onclick = closeReader;

let openSeq = 0;
async function openMessage(item) {
  const seq = ++openSeq;
  S.current = item;
  S.showImages = false;
  document.querySelectorAll('.row').forEach((r) => r.classList.toggle('on', r.dataset.k === key(item)));
  document.body.classList.add('show-read');
  $('#readEmpty').hidden = true;
  $('#reader').hidden = false;
  $('#rSubject').textContent = item.subject || '(no subject)';
  $('#rFromName').textContent = who(item.from);
  $('#rFromEmail').textContent = item.from && item.from.name ? '<' + item.from.email + '>' : '';
  $('#rTo').textContent = '';
  $('#rDate').textContent = fmtDate(item.date, true);
  setAvatar(item.from);
  $('#readActions').replaceChildren();
  $('#rAtts').replaceChildren();
  $('#imgBar').hidden = true;
  $('#rFrame').srcdoc = '<p style="font:14px system-ui;color:#888;padding:16px">Loading…</p>';
  try {
    const m = await api('message?acct=' + item.acct + '&folder=' + encodeURIComponent(item.folder) + '&uid=' + item.uid);
    if (seq !== openSeq) return;
    m.listItem = item;
    m.date = item.date;
    S.current = Object.assign(item, { seen: true });
    S.msg = m;
    renderList();
    renderMessage(m);
  } catch (e) {
    if (seq !== openSeq) return;
    $('#rFrame').srcdoc = '<p style="font:14px system-ui;color:#c00;padding:16px">' + esc(e.message) + '</p>';
  }
}

function setAvatar(a) {
  const av = $('#rAvatar');
  av.textContent = initials(a);
  av.style.background = 'hsl(' + hue(a && a.email) + ' 55% 45%)';
}

const hasRemote = (html) => /(src|background)\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html);

function frameDoc(m) {
  const img = S.showImages ? ' https: http:' : '';
  const csp = "default-src 'none'; style-src 'unsafe-inline'" + (S.showImages ? ' https:' : '') + '; img-src data:' + img + '; font-src data:' + img;
  const head = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="referrer" content="no-referrer"><base target="_blank">' +
    '<style>html{background:#fff;color:#1b1e25}body{margin:16px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}' +
    'img{max-width:100%;height:auto}pre.cm{white-space:pre-wrap;font:inherit;margin:0}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #ccc;color:#555}</style></head><body>';
  if (m.html) return head + m.html;
  const text = esc(m.text || '(This email has no text.)').replace(/\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g, (u) => '<a href="' + u + '">' + u + '</a>');
  return head + '<pre class="cm">' + text + '</pre>';
}

function renderMessage(m) {
  const list = (xs) => (xs || []).map(who).join(', ');
  $('#rTo').textContent = 'To ' + (list(m.to) || '—') + (m.cc && m.cc.length ? ' · Cc ' + list(m.cc) : '') + ' · via ' + ((acctById(m.acct) || {}).email || '');
  $('#rFromName').textContent = who(m.from);
  $('#rFromEmail').textContent = m.from && m.from.name ? '<' + m.from.email + '>' : '';
  setAvatar(m.from);
  $('#imgBar').hidden = !(m.html && hasRemote(m.html)) || S.showImages;
  $('#rFrame').srcdoc = frameDoc(m);

  const item = m.listItem;
  const f = (S.view.acct === 'all' ? S.view.folder : (S.folders[m.acct] || []).find((x) => x.raw === m.folder)?.special) || '';
  const special = f.replace('@', '');
  const A = (label, fn, cls) => h('button', { class: cls || '', onclick: fn }, label);
  const acts = [
    A('↩ Reply', () => compose('reply', m)),
    A('↩↩ All', () => compose('all', m)),
    A('↪ Forward', () => compose('forward', m)),
  ];
  if (special === 'trash' || special === 'junk') acts.push(A('📥 Move to inbox', () => act_([item], 'inbox')));
  if (special !== 'archive' && special !== 'all' && special !== 'trash') acts.push(A('🗄 Archive', () => act_([item], 'archive')));
  acts.push(A(special === 'trash' ? '🗑 Delete forever' : '🗑 Delete', () => act_([item], 'delete'), 'danger'));
  if (special !== 'junk' && special !== 'trash') acts.push(A('⚠ Spam', () => act_([item], 'spam')));
  acts.push(A('Unread', () => { act_([item], 'unread'); closeReader(); }));
  acts.push(A(item.flagged ? '★ Unstar' : '☆ Star', () => { act_([item], item.flagged ? 'unstar' : 'star').then(() => renderMessage(m)); }));
  if (m.unsub) acts.push(A('🚫 Unsubscribe', () => unsubscribe(m.acct, m.folder, m.uid, m.unsub, who(m.from))));
  $('#readActions').replaceChildren(...acts);

  $('#rAtts').replaceChildren(...(m.attachments || []).map((a) =>
    h('a', { href: '#', onclick: (e) => { e.preventDefault(); download(m, a, e.currentTarget); } },
      '📎 ', a.name, h('span', { class: 'muted small' }, ' ' + size(a.size)))));
}

async function download(m, a, link) {
  link.style.opacity = '.5';
  try {
    const d = await api('attachment', { acct: m.acct, folder: m.folder, uid: m.uid, i: a.i });
    const bin = atob(d.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const t = h('a', { href: url, download: d.name || a.name });
    document.body.append(t); t.click(); t.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { fail(e); }
  link.style.opacity = '';
}
// Links in emails open in a new tab with no way back to this page.
$('#rFrame').addEventListener('load', () => {
  try {
    for (const a of $('#rFrame').contentDocument.querySelectorAll('a[href]')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      if (/^\s*(javascript|data|vbscript):/i.test(a.getAttribute('href'))) a.removeAttribute('href');
    }
  } catch (_) { /* frame not ready */ }
});
$('#loadImgBtn').onclick =() => { S.showImages = true; if (S.msg) renderMessage(S.msg); };

function size(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

// ---------- compose ----------
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(
    html.replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)\b[^>]*>/gi, '$&\n'), 'text/html');
  doc.querySelectorAll('style,script,head,title').forEach((x) => x.remove());
  return (doc.body ? doc.body.textContent : '').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}
const fmtAddr = (a) => (a.name ? '"' + a.name.replace(/"/g, '') + '" <' + a.email + '>' : a.email);

function compose(kind, m) {
  if (!S.accounts.length) { toast('Add an email account first (Settings).', true); return; }
  let acct = (m && m.acct) || (S.view.acct !== 'all' ? S.view.acct : S.accounts[0].id);
  let to = '', cc = '', subject = '', body = '', inReplyTo = '', refs = '';
  if (m) {
    const original = (m.text || (m.html ? htmlToText(m.html) : '')).trim();
    const mine = myEmails();
    if (kind === 'forward') {
      subject = /^fwd?:/i.test(m.subject) ? m.subject : 'Fwd: ' + m.subject;
      body = '\n\n---------- Forwarded message ----------\nFrom: ' + fmtAddr(m.from || { email: '' }) + '\nDate: ' + fmtDate(m.date, true) +
        '\nSubject: ' + m.subject + '\nTo: ' + (m.to || []).map(fmtAddr).join(', ') + '\n\n' + original;
    } else {
      const replyTo = (m.replyTo && m.replyTo.length ? m.replyTo : [m.from]).filter(Boolean);
      let toList = replyTo;
      let ccList = [];
      if (kind === 'all') {
        toList = replyTo.concat((m.to || []).filter((a) => !mine.has(a.email.toLowerCase())));
        ccList = (m.cc || []).filter((a) => !mine.has(a.email.toLowerCase()));
      }
      // If I sent the original, reply to its recipients instead.
      if (m.from && mine.has(m.from.email.toLowerCase()) && m.to && m.to.length) toList = m.to;
      const seen = new Set();
      const uniq = (xs) => xs.filter((a) => { const k = a.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      to = uniq(toList).map(fmtAddr).join(', ');
      cc = uniq(ccList).map(fmtAddr).join(', ');
      subject = /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject;
      body = '\n\nOn ' + fmtDate(m.date, true) + ', ' + who(m.from) + ' wrote:\n' + original.split('\n').map((l) => '> ' + l).join('\n');
      inReplyTo = m.messageId;
      refs = ((m.references || '') + ' ' + (m.messageId || '')).trim();
    }
  }
  const from = h('select', {}, S.accounts.map((a) => h('option', { value: a.id, selected: a.id === acct }, (a.name ? a.name + ' <' + a.email + '>' : a.email))));
  const toI = h('input', { value: to, autocomplete: 'email', placeholder: 'name@example.com, …' });
  const ccI = h('input', { value: cc });
  const bccI = h('input', {});
  const ccWrap = h('div', { hidden: !cc }, h('label', {}, 'Cc', ccI), h('label', {}, 'Bcc', bccI));
  const subjI = h('input', { value: subject });
  const bodyI = h('textarea', {}, body);
  const err = h('p', { class: 'err' });
  const sendBtn = h('button', { class: 'primary', onclick: send }, 'Send');
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'New email' },
    h('header', {}, h('span', {}, kind === 'forward' ? 'Forward' : kind ? 'Reply' : 'New email'), h('button', { class: 'icon', onclick: close, 'aria-label': 'Close' }, '✕')),
    h('div', { class: 'body' },
      h('label', {}, 'From', from),
      h('label', {}, 'To', toI),
      ccWrap.hidden ? h('button', { class: 'ghost small', style: 'padding:2px 0;color:var(--accent)', onclick: (e) => { ccWrap.hidden = false; e.target.remove(); } }, 'Add Cc / Bcc') : null,
      ccWrap,
      h('label', {}, 'Subject', subjI),
      h('label', {}, 'Message', bodyI)),
    h('footer', {}, err, h('button', { onclick: close }, 'Discard'), sendBtn));
  const modal = $('#modal');
  modal.replaceChildren(sheet);
  modal.hidden = false;
  (to ? bodyI : toI).focus();
  if (to) bodyI.setSelectionRange(0, 0);
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); if (e.key === 'Escape') close(); });

  function close() {
    if (bodyI.value.trim() && bodyI.value !== body && !confirm('Throw away this email?')) return;
    modal.hidden = true; modal.replaceChildren();
  }
  async function send() {
    err.textContent = '';
    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending…';
    try {
      await api('send', { acct: from.value, to: toI.value, cc: ccI.value, bcc: bccI.value, subject: subjI.value, text: bodyI.value,
        inReplyTo, references: refs, replyUid: m && kind !== 'forward' ? m.uid : '', replyFolder: m ? m.folder : '' });
      modal.hidden = true; modal.replaceChildren();
      toast('Sent ✓');
    } catch (e) {
      err.textContent = e.message;
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send';
    }
  }
}
$('#composeBtn').onclick = () => { document.body.classList.remove('show-side'); compose(null, null); };

// ---------- unsubscribe ----------
async function unsubscribe(acct, folder, uid, info, name) {
  if (info.kind === 'link') {
    if (!confirm(name + ' unsubscribes through their website. Open it in a new tab?\n\n' + info.url)) return false;
    window.open(info.url, '_blank', 'noopener,noreferrer');
    return true;
  }
  if (info.kind === 'oneclick') {
    if (!confirm('Unsubscribe from ' + name + '?')) return false;
    try { await api('unsubscribe', { acct, folder, uid }); toast('Unsubscribed from ' + name); return true; } catch (e) { fail(e); return false; }
  }
  try {
    const d = await api('unsubscribe', { acct, folder, uid });
    if (!confirm('To unsubscribe, ChappyMail will send an email to ' + d.to + ' from ' + (acctById(acct) || {}).email + '. Send it?')) return false;
    await api('unsubscribe', { acct, folder, uid, confirm: '1' });
    toast('Unsubscribe email sent to ' + name);
    return true;
  } catch (e) { fail(e); return false; }
}

// ---------- clean up ----------
const CU = { acct: 'all', scan: 1000, data: null, filter: '', sort: 'count', done: {} };

function showCleanup() {
  setMode('cleanup');
  closeReader();
  renderCleanup();
}

function renderCleanup() {
  const w = $('#wide');
  const acctSel = h('select', { onchange: (e) => (CU.acct = e.target.value) },
    h('option', { value: 'all' }, 'All accounts'), S.accounts.map((a) => h('option', { value: a.id, selected: CU.acct === a.id }, a.email + (a.burner ? ' (burner)' : ''))));
  const scanSel = h('select', { onchange: (e) => (CU.scan = +e.target.value) },
    [500, 1000, 2000, 5000].map((n) => h('option', { value: n, selected: CU.scan === n }, 'Newest ' + n)));
  const btn = h('button', { class: 'primary', onclick: scan }, CU.data ? 'Scan again' : 'Scan my inbox');
  const filter = h('input', { type: 'search', placeholder: 'Filter senders', value: CU.filter, style: 'max-width:240px', oninput: (e) => { CU.filter = e.target.value; drawTable(); } });
  const tableWrap = h('div', {});
  w.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'bar', style: 'padding:0;border:none;min-height:0' }, h('button', { class: 'icon only-narrow', onclick: () => document.body.classList.add('show-side') }, '☰'), h('h2', {}, '🧹 Clean up your inbox')),
    h('p', { class: 'muted' }, 'Finds who fills your inbox the most. Unsubscribe, or clear out everything from a sender in one go. Archive keeps a copy; Delete moves it to Trash.'),
    h('div', { class: 'card' },
      h('div', { class: 'tools' }, h('label', {}, 'Account', acctSel), h('label', {}, 'Look at', scanSel), btn, h('span', { style: 'flex:1' }), filter),
      tableWrap)));

  function drawTable() {
    if (!CU.data) { tableWrap.replaceChildren(h('div', { class: 'empty' }, 'Press “Scan my inbox” to start.')); return; }
    const errs = (CU.data.errors || []).map((x) => h('div', { class: 'banner' }, x.email + ': ' + x.error));
    const f = CU.filter.toLowerCase();
    let rows = CU.data.senders.filter((s) => !f || s.email.includes(f) || (s.name || '').toLowerCase().includes(f));
    const sorters = { count: (a, b) => b.count - a.count, unread: (a, b) => b.unread - a.unread, last: (a, b) => b.last - a.last, name: (a, b) => (a.name || a.email).localeCompare(b.name || b.email) };
    rows = rows.slice().sort(sorters[CU.sort]);
    if (!rows.length) { tableWrap.replaceChildren(...errs, h('div', { class: 'empty' }, 'No senders found.')); return; }
    const th = (label, k, cls) => h('th', { class: cls, onclick: () => { CU.sort = k; drawTable(); } }, label + (CU.sort === k ? ' ▾' : ''));
    const multi = S.accounts.length > 1;
    tableWrap.replaceChildren(...errs, h('table', {},
      h('thead', {}, h('tr', {}, th('Sender', 'name'), th('Emails', 'count', 'num'), th('Unread', 'unread', 'num hide-narrow'), th('Latest', 'last', 'hide-narrow'), h('th', {}))),
      h('tbody', {}, rows.map((s) => {
        const k = s.acct + '|' + s.email;
        const done = CU.done[k];
        const b = (label, fn, cls) => h('button', { class: cls || '', onclick: fn, disabled: !!done }, label);
        return h('tr', { style: done ? 'opacity:.5' : '' },
          h('td', {}, h('div', { class: 'sender-name' }, multi ? h('span', { class: 'dot', style: 'background:' + color(s.acct) + ';margin-right:6px' }) : null, s.name || s.email),
            h('div', { class: 'muted small' }, s.email, done ? h('span', { class: 'pill ok', style: 'margin-left:6px' }, done) : null)),
          h('td', { class: 'num' }, s.count),
          h('td', { class: 'num hide-narrow' }, s.unread || ''),
          h('td', { class: 'muted small hide-narrow' }, fmtDate(new Date(s.last).toISOString())),
          h('td', {}, h('div', { class: 'btns' },
            s.unsub ? h('button', { disabled: !!s.unsubbed, onclick: async () => { if (await unsubscribe(s.acct, 'INBOX', s.unsub.uid, s.unsub, s.name || s.email)) { s.unsubbed = true; drawTable(); } } }, s.unsubbed ? '✓ Unsubscribed' : 'Unsubscribe') : null,
            s.unread ? b('Mark read', () => senderAct(s, 'read')) : null,
            b('Archive all', () => senderAct(s, 'archive')),
            b('Delete all', () => senderAct(s, 'delete'), 'danger'))));
      }))));
  }

  async function scan() {
    btn.disabled = true;
    btn.replaceChildren(h('span', { class: 'spin' }), ' Scanning…');
    tableWrap.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spin' }), ' Reading your inbox — this can take a little while…'));
    try {
      CU.data = await api('senders?acct=' + CU.acct + '&scan=' + CU.scan);
      CU.done = {};
    } catch (e) { fail(e); }
    btn.disabled = false;
    btn.textContent = 'Scan again';
    drawTable();
  }

  async function senderAct(s, action) {
    const name = s.name || s.email;
    const words = { archive: 'Archive', delete: 'Move to Trash', read: 'Mark as read', spam: 'Mark as spam' };
    if (action !== 'read' && !confirm(words[action] + ' every email from ' + name + ' <' + s.email + '> in your inbox?')) return;
    try {
      const d = await api('sender-action', { acct: s.acct, email: s.email, action });
      if (action === 'read') { s.unread = 0; toast('Marked ' + d.count + ' as read'); }
      else { CU.done[s.acct + '|' + s.email] = (action === 'archive' ? 'Archived ' : 'Deleted ') + d.count; toast((action === 'archive' ? 'Archived ' : 'Deleted ') + d.count + ' emails from ' + name); }
      drawTable();
    } catch (e) { fail(e); }
  }
  drawTable();
}

// ---------- settings ----------
const PRESETS = [
  { re: /^(gmail|googlemail)\.com$/, imap: 'imap.gmail.com', smtp: 'smtp.gmail.com', smtpPort: 465,
    oauth: 'google', help: 'Turn on 2-Step Verification, then make an app password at <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">myaccount.google.com/apppasswords</a> and paste it below.' },
  { re: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, imap: 'outlook.office365.com', smtp: 'smtp-mail.outlook.com', smtpPort: 587,
    oauth: 'microsoft', help: 'Make an app password under Microsoft account → Security → Advanced security options. Microsoft has been switching off password sign-in for mail apps, so this may be refused. Outlook can be read and cleaned up here, but not sent from.' },
  { re: /^(icloud|me|mac)\.com$/, imap: 'imap.mail.me.com', smtp: 'smtp.mail.me.com', smtpPort: 587,
    help: 'iCloud: make an app-specific password at <a href="https://account.apple.com" target="_blank" rel="noopener noreferrer">account.apple.com</a> → Sign-In and Security. iCloud can be read and cleaned up here, but not sent from.' },
  { re: /^(yahoo|ymail|rocketmail)\.[a-z.]+$/, imap: 'imap.mail.yahoo.com', smtp: 'smtp.mail.yahoo.com', smtpPort: 465,
    help: 'Yahoo: Account info → Account security → Generate app password.' },
  { re: /^aol\.com$/, imap: 'imap.aol.com', smtp: 'smtp.aol.com', smtpPort: 465, help: 'AOL: Account security → Generate app password.' },
  { re: /^zoho(mail)?\.[a-z.]+$/, imap: 'imap.zoho.com', smtp: 'smtp.zoho.com', smtpPort: 465, help: 'Zoho: make an app password in Zoho Accounts → Security.' },
];

function showSettings(firstTime) {
  setMode('settings');
  closeReader();
  const w = $('#wide');
  const acctList = h('div', {});
  const burnerI = h('input', { type: 'checkbox' });
  async function setBurner(a, box) {
    box.disabled = true;
    try {
      await api('accounts/burner', { id: a.id, burner: box.checked });
      a.burner = box.checked;
      renderNav();
      toast(a.email + (a.burner ? ' is now a burner' : ' is back in your main inbox'));
    } catch (x) { box.checked = !box.checked; fail(x); }
    box.disabled = false;
  }
  const drawAccts = () => acctList.replaceChildren(...(S.accounts.length ? S.accounts.map((a) => h('div', { class: 'acct-row' },
    h('span', { class: 'dot', style: 'background:' + a.color }),
    h('div', { class: 'grow' }, h('div', {}, h('strong', {}, a.email), a.name ? h('span', { class: 'muted' }, ' · ' + a.name) : null),
      h('div', { class: 'muted small' }, OAUTH_NAMES[a.auth] ? 'Signed in with ' + OAUTH_NAMES[a.auth] : a.imapHost + ' · ' + a.smtpHost)),
    h('label', { class: 'burner-toggle', title: 'Bulk email accounts get their own Burners tab and stay out of your main inbox' },
      h('input', { type: 'checkbox', checked: !!a.burner, onchange: (e) => setBurner(a, e.target) }), '🔥 Burner'),
    OAUTH_NAMES[a.auth] ? h('button', { onclick: (e) => oauthGo(a.auth, a.burner, e.target), title: 'Use this if the account stops loading' }, 'Sign in again')
      : h('button', { onclick: () => fillForm(a) }, 'Edit'),
    h('button', { class: 'danger', onclick: () => removeAcct(a) }, 'Remove'))) : [h('p', { class: 'muted' }, 'No accounts yet.')]));
  drawAccts();

  // one-click sign-in (only shows providers whose app is set up in the function)
  const quickBurner = h('input', { type: 'checkbox' });
  const quickBtns = h('div', { class: 'quick-btns' });
  const quick = h('div', { class: 'card', hidden: true }, h('h3', { style: 'margin-top:0' }, 'Add an account the easy way'),
    h('p', { class: 'muted' }, 'Sign in with your provider. No app password needed.'), quickBtns,
    h('label', { class: 'burner-toggle', style: 'margin-top:12px' }, quickBurner, '🔥 Add it as a burner account'));
  let ready = [];
  api('oauth/providers').then((list) => {
    if (Array.isArray(list)) ready = list;
    if (!Array.isArray(list) || !list.length) return;
    quickBtns.replaceChildren(...list.map((p) => h('button', { class: 'oauth-btn oauth-' + p, onclick: (e) => oauthGo(p, quickBurner.checked, e.currentTarget) },
      h('span', { class: 'oauth-logo' }, p === 'google' ? 'G' : '⊞'), 'Sign in with ' + OAUTH_NAMES[p])));
    quick.hidden = false;
  }).catch(() => {});

  // add / edit account form
  const F = {};
  const inp = (k, attrs) => (F[k] = h('input', attrs || {}));
  const help = h('div', { class: 'help', hidden: true });
  const err = h('p', { class: 'err' });
  const title = h('h3', {}, 'Add an account with an app password');
  let editing = null;
  const form = h('form', { class: 'card', onsubmit: save },
    title,
    h('div', { class: 'grid2' },
      h('label', {}, 'Email address', inp('email', { type: 'email', required: true, autocomplete: 'off', oninput: guess })),
      h('label', {}, 'Your name (shown when you send)', inp('name', { autocomplete: 'off' }))),
    help,
    h('label', {}, 'App password', inp('password', { type: 'password', autocomplete: 'new-password', required: true })),
    h('label', { class: 'burner-toggle', style: 'margin-top:12px' }, burnerI,
      '🔥 Burner account — a bulk email account. Its mail goes in the Burners tab, not my main inbox.'),
    h('details', { id: 'adv' }, h('summary', {}, 'Server settings'),
      h('div', { class: 'grid2' },
        h('label', {}, 'Incoming (IMAP) server', inp('imapHost')), h('label', {}, 'IMAP port', inp('imapPort', { inputmode: 'numeric', value: '993' })),
        h('label', {}, 'Outgoing (SMTP) server', inp('smtpHost')), h('label', {}, 'SMTP port (465 to send; 587 = read only)', inp('smtpPort', { inputmode: 'numeric', value: '465' })),
        h('label', {}, 'Username (usually your email)', inp('user', { autocomplete: 'off' })))),
    h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:16px' },
      h('button', { class: 'primary', type: 'submit', id: 'saveAcct' }, 'Check and save'),
      h('button', { type: 'button', onclick: resetForm }, 'Clear'), err));

  function guess() {
    const dom = (F.email.value.split('@')[1] || '').toLowerCase();
    const p = PRESETS.find((x) => x.re.test(dom));
    if (p) {
      F.imapHost.value = p.imap; F.imapPort.value = 993; F.smtpHost.value = p.smtp; F.smtpPort.value = p.smtpPort;
      help.innerHTML = (ready.includes(p.oauth) ? 'Easiest: use <strong>Sign in with ' + OAUTH_NAMES[p.oauth] + '</strong> above. Or: ' : '') + p.help; help.hidden = false;
    } else if (dom.includes('.')) {
      F.imapHost.value = 'imap.' + dom; F.imapPort.value = 993; F.smtpHost.value = 'smtp.' + dom; F.smtpPort.value = 465;
      help.textContent = 'Not a provider ChappyMail knows. It guessed the servers below; check your provider\'s IMAP settings if it fails.';
      help.hidden = false;
      $('#adv').open = true;
    } else help.hidden = true;
  }
  function fillForm(a) {
    editing = a.id;
    title.textContent = 'Edit ' + a.email;
    for (const k of ['email', 'name', 'imapHost', 'imapPort', 'smtpHost', 'smtpPort', 'user']) F[k].value = a[k] || '';
    burnerI.checked = !!a.burner;
    F.password.value = '';
    F.password.placeholder = 'Enter the app password again to save';
    $('#adv').open = true;
    form.scrollIntoView({ behavior: 'smooth' });
  }
  function resetForm() {
    editing = null; title.textContent = 'Add an account with an app password'; form.reset(); help.hidden = true; err.textContent = ''; F.password.placeholder = '';
  }
  async function save(e) {
    e.preventDefault();
    err.textContent = '';
    const b = $('#saveAcct');
    b.disabled = true; b.replaceChildren(h('span', { class: 'spin' }), ' Checking…');
    const body = { id: editing || '' };
    for (const k of Object.keys(F)) body[k] = F[k].value;
    body.burner = burnerI.checked;
    if (!body.user) body.user = body.email;
    try {
      await api('accounts', body);
      S.accounts = await api('accounts');
      S.folders = {};
      toast('Account saved ✓');
      resetForm();
      drawAccts();
      renderNav();
    } catch (x) { err.textContent = x.message; }
    b.disabled = false; b.textContent = 'Check and save';
  }
  async function removeAcct(a) {
    if (!confirm('Remove ' + a.email + ' from ChappyMail? (Your emails stay on the mail server.)')) return;
    try { await api('accounts/delete', { id: a.id }); S.accounts = await api('accounts'); drawAccts(); renderNav(); toast('Removed'); } catch (x) { fail(x); }
  }

  const pform = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Your sign-in'),
    h('p', {}, 'Signed in as ', h('strong', {}, S.me || ''), '. ChappyMail uses your Money Thing account, so change your password or 2-step verification on ',
      h('a', { href: 'https://money.chappy.fish/', target: '_blank', rel: 'noopener' }, 'money.chappy.fish'), '.'),
    h('button', { onclick: async () => { await sb.auth.signOut(); showLogin('pw'); } }, 'Sign out'));

  w.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'bar', style: 'padding:0;border:none;min-height:0' }, h('button', { class: 'icon only-narrow', onclick: () => document.body.classList.add('show-side') }, '☰'), h('h2', {}, '⚙️ Settings')),
    firstTime ? h('p', {}, 'Welcome! Add your first email account to get started. ChappyMail connects with an ', h('strong', {}, 'app password'), ' — a separate password your email provider makes just for apps, so your real password is never stored here.') : null,
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Email accounts'), acctList),
    quick,
    form,
    pform));
}

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,select') || !$('#modal').hidden || e.ctrlKey || e.metaKey || e.altKey || S.mode !== 'mail') return;
  const list = visible();
  const i = S.current ? list.findIndex((m) => key(m) === key(S.current)) : -1;
  if (e.key === 'j' && list[i + 1]) openMessage(list[i + 1]);
  else if (e.key === 'k' && i > 0) openMessage(list[i - 1]);
  else if (e.key === 'c') { e.preventDefault(); compose(null, null); }
  else if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  else if (S.current && S.msg && key(S.msg.listItem) === key(S.current)) {
    const next = list[i + 1] || list[i - 1];
    if (e.key === 'e' || e.key === '#') { act_([S.current], e.key === 'e' ? 'archive' : 'delete').then(() => { if (next) openMessage(next); }); }
    else if (e.key === 'r') { e.preventDefault(); compose('reply', S.msg); }
    else if (e.key === 'a') { e.preventDefault(); compose('all', S.msg); }
    else if (e.key === 'f') { e.preventDefault(); compose('forward', S.msg); }
  }
});

// Quietly check for new mail every 2 minutes on the first page.
setInterval(() => {
  if (S.mode === 'mail' && !S.q && S.page === 0 && !S.selected.size && !$('#app').hidden && document.visibilityState === 'visible') load(false, true);
}, 120000);

start();
