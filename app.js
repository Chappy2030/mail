'use strict';
// Never run inside someone else's page (clickjacking): if framed, blank out and break out.
if (top !== self) { document.documentElement.textContent = ''; try { top.location = self.location; } catch (_) { /* blocked: staying blank is fine */ } throw new Error('framed'); }
// Mail Thing web app. Talks to the local server's /api.

const $ = (s) => document.querySelector(s);

// Line icons (20×20, drawn with the text colour).
const ICON = {
  menu: '<path d="M3 5.5h14M3 10h14M3 14.5h14"/>',
  search: '<circle cx="8.5" cy="8.5" r="5"/><path d="M12.3 12.3 17 17"/>',
  refresh: '<path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16 3.5V7h-3.5"/>',
  settings: '<circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/><circle cx="10" cy="10" r="5.2"/>',
  compose: '<path d="M11 4.5H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 16.5h9a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="m14.5 3 2.5 2.5-6.5 6.5H8v-2.5z"/>',
  inbox: '<rect x="2.5" y="4" width="15" height="12" rx="2"/><path d="M2.5 11h4l1.5 2h4l1.5-2h4"/>',
  send: '<path d="M3 10 17 3.5 13 17l-3.5-5.5z"/><path d="M9.5 11.5 17 3.5"/>',
  junk: '<circle cx="10" cy="10" r="6.5"/><path d="m5.4 5.4 9.2 9.2"/>',
  trash: '<path d="M3.5 6h13M8 6V4h4v2"/><path d="m5 6 .9 10.2a1 1 0 0 0 1 .8h6.2a1 1 0 0 0 1-.8L15 6"/><path d="M8.5 9v5M11.5 9v5"/>',
  draft: '<path d="m13 3.5 3.5 3.5L7 16.5H3.5V13z"/>',
  archive: '<rect x="2.5" y="3.5" width="15" height="4" rx="1"/><path d="M4 7.5V15a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 15V7.5M8 11h4"/>',
  mailall: '<rect x="2.5" y="6" width="12" height="9" rx="1.5"/><path d="m3 7 5.5 4L14 7"/><path d="M5.5 4h10a2 2 0 0 1 2 2v7"/>',
  flag: '<path d="M5 17.5V3"/><path d="M5 3.5h10.5l-2.2 3.7 2.2 3.8H5"/>',
  folder: '<path d="M2.5 6A1.5 1.5 0 0 1 4 4.5h4l2 2h6A1.5 1.5 0 0 1 17.5 8v7a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15z"/>',
  report: '<path d="M10 2.8 18 16.5H2z"/><path d="M10 8v4M10 14.2v.1"/>',
  sweep: '<path d="m14.5 2.5-4 7"/><path d="M6 9.5h8l1.5 7.5h-11z"/><path d="M8 13v4M11 13v4"/>',
  read: '<path d="M2.5 8.5 10 3.5l7.5 5V16a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/><path d="m2.5 8.5 7.5 5 7.5-5"/>',
  reply: '<path d="M8 5 3 10l5 5"/><path d="M3 10h8.5a5.5 5.5 0 0 1 5.5 5.5"/>',
  replyAll: '<path d="M10 5 5 10l5 5"/><path d="M6 5 1 10l5 5"/><path d="M5 10h6.5a5.5 5.5 0 0 1 5.5 5.5"/>',
  forward: '<path d="m12 5 5 5-5 5"/><path d="M17 10H8.5A5.5 5.5 0 0 0 3 15.5"/>',
  unsub: '<rect x="2.5" y="4.5" width="15" height="11" rx="1.5"/><path d="m3 5.5 7 5 7-5M2.5 2.5l15 15"/>',
  back: '<path d="M12.5 4 6.5 10l6 6"/>',
  chevR: '<path d="m8 5 5 5-5 5"/>',
  chevD: '<path d="m5 8 5 5 5-5"/>',
  attach: '<path d="m14.5 9.5-5.3 5.3a3 3 0 0 1-4.2-4.2l6.2-6.2a2 2 0 0 1 2.8 2.8l-6 6a1 1 0 0 1-1.4-1.4l5.2-5.2"/>',
  star: '<path d="m10 2.8 2.2 4.6 5 .6-3.7 3.5 1 5L10 14l-4.5 2.5 1-5L2.8 8l5-.6z"/>',
  mailTab: '<rect x="2.5" y="4.5" width="15" height="11" rx="2"/><path d="m3 5.5 7 5.5 7-5.5"/>',
  more: '<circle cx="5" cy="10" r=".9"/><circle cx="10" cy="10" r=".9"/><circle cx="15" cy="10" r=".9"/>',
  readBig: '<rect x="2.5" y="4.5" width="15" height="11" rx="1.5"/><path d="m3 5.5 7 5 7-5"/>',
};
function ic(name, size) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 20 20', width: size || 18, height: size || 18, fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'i', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  s.innerHTML = ICON[name] || ICON.folder;
  return s;
}
for (const el of document.querySelectorAll('[data-ic]')) el.prepend(ic(el.dataset.ic, el.dataset.ic === 'readBig' ? 64 : 18));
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
  if (msg === 'mfa_setup_required') msg = 'Two-step sign-in is required. Turn it on at money.chappy.fish (add an authenticator app), then sign in again.';
  if (status === 401 || msg === 'mfa_required') { showLogin(); throw new Error('Please sign in again'); }
  if (/Failed to send|fetch/i.test(msg) && !status) msg = "Couldn't reach the mail service. Check your connection.";
  throw new Error(msg);
}

let toastTimer;
// act = { label, fn, ms }: adds a button (like "Undo") that stays for ms milliseconds.
function toast(msg, bad, act) {
  const t = $('#toast');
  t.replaceChildren(msg);
  if (act) t.append(h('button', { class: 'toast-act', onclick: () => { clearTimeout(toastTimer); t.className = 'toast'; act.fn(); } }, act.label));
  t.className = 'toast show' + (bad ? ' bad' : '') + (act ? ' has-act' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), act ? act.ms || 6000 : bad ? 6000 : 3000);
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
  if (/invalid_credentials|Invalid login/i.test(c)) return 'Wrong username or password.';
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
      const who = $('#loginEmail').value.trim();
      if (who.includes('@')) { // an email still works as a fallback
        const { error } = await sb.auth.signInWithPassword({ email: who, password: $('#loginPw').value });
        if (error) throw error;
      } else {
        // The server looks the username up (so your email never reaches this page) and hands back a session.
        const { data, error } = await sb.functions.invoke('mail', { body: { op: 'login', username: who, password: $('#loginPw').value } });
        if (error) {
          let m = '';
          try { m = (await error.context.json()).error; } catch (_) { /* no json */ }
          throw new Error(m || "Couldn't reach the sign-in service. Try again.");
        }
        const { error: se } = await sb.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
        if (se) throw se;
      }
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

// Phones (and home-screen apps) can keep an old copy of the page. Check for a newer version when the app opens or
// comes back to the front, and load it straight away.
const MY_VERSION = (document.querySelector('script[src*="app.js?v="]')?.getAttribute('src') || '').split('v=')[1] || '';
async function checkUpdate() {
  if (!MY_VERSION || location.protocol !== 'https:') return;
  try {
    const html = await (await fetch('/?check=' + Date.now(), { cache: 'no-store' })).text();
    const live = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (!live || live === MY_VERSION || sessionStorage.getItem('chm-tried') === live) return;
    if (document.querySelector('#modal:not([hidden])')) return; // don't throw away an email being written
    sessionStorage.setItem('chm-tried', live);
    location.replace('/?v=' + live);
  } catch { /* offline: try next time */ }
}
if (new URLSearchParams(location.search).has('v')) history.replaceState(null, '', location.pathname);
checkUpdate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin('pw');
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') return showLogin('code');
  try { S.accounts = await api('accounts'); }
  catch (e) { return showLogin(/allowed|Two-step/.test(e.message) ? 'out' : 'pw', e.message); }
  S.me = session.user.email;
  paintAvatar($('#meBtn'), { email: S.me, name: '' });
  $('#meBtn').title = S.me;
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
  if (S.accounts.length) startPolling();
  if (new URLSearchParams(location.search).has('compose')) { history.replaceState(null, '', location.pathname); compose(null, null); }
}

// Sends the browser to Google/Microsoft; they send it back to start() above.
async function oauthGo(provider, burner, btn) {
  if (btn) btn.disabled = true;
  try { const r = await api('oauth/start', { provider, burner: !!burner }); location.href = r.url; }
  catch (e) { fail(e); if (btn) btn.disabled = false; }
}
const OAUTH_NAMES = { google: 'Google', microsoft: 'Microsoft' };

// ---------- sidebar ----------
const UNIFIED = [['@inbox', 'inbox', 'Inbox'], ['@sent', 'send', 'Sent Items'], ['@archive', 'archive', 'Archive'], ['@junk', 'junk', 'Junk Email'], ['@trash', 'trash', 'Deleted Items']];
const ICONS = { inbox: 'inbox', sent: 'send', junk: 'junk', trash: 'trash', drafts: 'draft', archive: 'archive', all: 'mailall', flagged: 'flag' };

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
// Mail from a real person goes first: the sender uses a personal mail service (Gmail, Outlook, iCloud...) or the same
// domain as one of your own accounts (a school or work address), and isn't a no-reply / notification address.
// Within each group the newest mail stays first.
const AUTOMATED = /^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|news(letter)?|info|support|hello|team|mailer|marketing|updates?|billing|orders?|receipts?|service|admin|accounts?|security|bounce)([+._-]|$)/i;
const isPerson = (m) => {
  const e = String((m.from && m.from.email) || '').toLowerCase(), [local, dom] = e.split('@');
  if (!dom || AUTOMATED.test(local)) return false;
  return logoSite(e) === null || S.accounts.some((a) => String(a.email).toLowerCase().split('@')[1] === dom);
};
const peopleFirst = (list) => {
  if (S.view.folder === '@sent' || /sent/i.test(S.view.folder || '')) return list;
  const p = [], rest = [];
  for (const m of list) (isPerson(m) ? p : rest).push(m);
  return p.length && rest.length ? p.concat(rest) : list;
};
const visible = () => {
  if (S.view.acct !== 'all') return peopleFirst(S.items);
  const tab = S.prov || 'all';
  if (tab === 'all') return peopleFirst(S.accounts.every((a) => a.burner) ? S.items : S.items.filter((m) => !isBurner(m.acct)));
  return peopleFirst(S.items.filter((m) => provOf(m.acct).id === tab));
};

function navItem(icon, label, on, click, dotColor) {
  return h('button', { class: 'item' + (on ? ' on' : ''), onclick: () => { document.body.classList.remove('show-side'); click(); } },
    dotColor ? h('span', { class: 'ic' }, h('span', { class: 'dot', style: 'background:' + dotColor })) : h('span', { class: 'ic' }, ic(icon)),
    h('span', { class: 'lbl' }, label));
}

function renderNav() {
  const nav = $('#nav');
  nav.replaceChildren();
  const v = S.view, mail = S.mode === 'mail';
  if (S.accounts.length) {
    nav.append(h('div', { class: 'sec' }, ic('chevD', 14), S.accounts.length > 1 ? 'Favorites' : 'Folders'));
    for (const [f, ic, label] of UNIFIED) {
      nav.append(navItem(ic, label, mail && v.acct === 'all' && v.folder === f,
        () => openView({ acct: 'all', folder: f, title: S.accounts.length > 1 ? 'All ' + label.toLowerCase() : label })));
    }
    for (const p of usedProviders()) for (const a of S.accounts.filter((x) => group(x).id === p.id)) {
      if (a === S.accounts.find((x) => group(x).id === p.id)) nav.append(h('div', { class: 'sec' }, h('span', { class: 'pbadge', style: 'background:' + p.color }, p.label)));
      nav.append(h('div', { class: 'sec acct', title: a.email, onclick: () => toggleAcct(a) },
        ic(S.open[a.id] ? 'chevD' : 'chevR', 14), h('span', { class: 'lbl nick', title: 'Double-click to rename', onclick: (e) => nickClick(e, a) }, acctLabel(a)), h('span', { class: 'dot', style: 'background:' + a.color })));
      if (S.open[a.id]) {
        const sub = h('div', { class: 'sub' });
        const fl = S.folders[a.id];
        if (!fl) sub.append(h('div', { class: 'muted small', style: 'padding:4px 10px' }, h('span', { class: 'spin' }), ' Loading folders'));
        else for (const f of fl) {
          sub.append(navItem(ICONS[f.special] || 'folder', f.name, mail && v.acct === a.id && v.folder === f.raw,
            () => openView({ acct: a.id, folder: f.raw, title: f.name + ' · ' + acctLabel(a) })));
        }
        nav.append(sub);
      }
    }
  }
  nav.append(h('div', { class: 'sec' }, ic('chevD', 14), 'Tools'));
  nav.append(navItem('sweep', 'Clean up', S.mode === 'cleanup', showCleanup));
  nav.append(navItem('settings', 'Settings', S.mode === 'settings', () => showSettings(false)));
}

// The account's label: your nickname if you've set one, otherwise its address.
const acctLabel = (a) => a.nickname || a.email;
// Double-click (or double-tap) the name in the folder pane to rename it in place; a single click opens its folders.
let nickTimer = 0;
function nickClick(e, a) {
  e.stopPropagation();
  const span = e.currentTarget;
  if (nickTimer) { clearTimeout(nickTimer); nickTimer = 0; return renameAcct(a, span); }
  nickTimer = setTimeout(() => { nickTimer = 0; toggleAcct(a); }, 300);
}
// Enter saves, Esc cancels, empty goes back to the address.
function renameAcct(a, span) {
  const inp = h('input', { class: 'nick-input', value: a.nickname || '', placeholder: a.email, maxlength: '40', 'aria-label': 'Nickname for ' + a.email });
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const v = inp.value.replace(/\s+/g, ' ').trim();
    if (save && v !== (a.nickname || '')) {
      const old = a.nickname;
      a.nickname = v;
      renderNav();
      try { await api('accounts/nickname', { id: a.id, nickname: v }); toast(v ? 'Renamed to ' + v : 'Showing the address again'); }
      catch (e) { a.nickname = old; renderNav(); toast(e.message, true); }
    } else renderNav();
  };
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
  inp.onclick = (e) => e.stopPropagation();
  span.replaceWith(inp);
  inp.focus();
  inp.select();
}
async function toggleAcct(a) {
  S.open[a.id] = !S.open[a.id];
  renderNav();
  if (S.open[a.id] && !S.folders[a.id]) {
    try { S.folders[a.id] = await api('folders?acct=' + a.id); } catch (e) { S.open[a.id] = false; fail(e); }
    renderNav();
  }
}

const narrow = () => matchMedia('(max-width: 820px)').matches;
$('#menuBtn').onclick = () => document.body.classList.toggle(narrow() ? 'show-side' : 'side-off');
$('#settingsBtn').onclick = () => showSettings(false);
// On phones your picture opens the folder drawer, like the Outlook app; on computers it opens Settings.
$('#meBtn').onclick = () => (narrow() ? document.body.classList.add('show-side') : showSettings(false));
$('#fab').onclick = () => compose(null, null);
function phoneSearch(on) {
  document.body.classList.toggle('m-search', on);
  if (on) $('#search').focus();
  else if (S.q) { S.q = ''; $('#search').value = ''; load(false); }
}
$('#mSearchBtn').onclick = () => phoneSearch(!document.body.classList.contains('m-search'));
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  const t = b.dataset.tab;
  if (t === 'cleanup') return showCleanup();
  if (t === 'settings') return showSettings(false);
  if (S.mode !== 'mail') openView({ acct: 'all', folder: '@inbox', title: 'Inbox' });
  if (t === 'search') phoneSearch(true);
  else { phoneSearch(false); $('#list').scrollTop = 0; }
});
$('#scrim').onclick = () => document.body.classList.remove('show-side');

// ---------- message list ----------
function setMode(mode) {
  S.mode = mode;
  const wide = mode !== 'mail';
  $('#app').classList.toggle('wide-mode', wide);
  $('#wide').hidden = !wide;
  $('#listPane').hidden = wide;
  $('#readPane').hidden = wide;
  $('#mTitle').textContent = mode === 'settings' ? 'Settings' : mode === 'cleanup' ? 'Clean up' : $('#listTitle').textContent;
  for (const b of document.querySelectorAll('#tabbar [data-tab]')) b.classList.toggle('on', b.dataset.tab === (mode === 'mail' ? 'mail' : mode));
  if (wide) document.body.classList.remove('m-search');
  renderNav();
}

function openView(v) {
  S.view = v;
  S.q = '';
  $('#search').value = '';
  $('#listTitle').textContent = v.title;
  setMode('mail');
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
  if (items.length) warmUp();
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
    // Tapping the picture selects it; while anything is selected, tapping a row selects it too.
    const toggle = () => {
      if (S.selected.has(k)) S.selected.delete(k); else S.selected.add(k);
      renderBulk();
      renderList();
    };
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Select', checked: S.selected.has(k), tabindex: '-1' });
    const sent = S.view.folder === '@sent' || /sent/i.test(S.view.folder);
    const person = sent ? (m.to || [])[0] : m.from;
    const fromName = sent ? 'To: ' + ((m.to || []).map(who).join(', ') || '—') : who(m.from);
    // Quick actions that appear when you hover a row, like Outlook's.
    const qa = (icon, title, action) => h('button', { class: 'qa-btn', title, 'aria-label': title, onclick: (e) => { e.stopPropagation(); act_([m], action()); } }, ic(icon, 16));
    return h('div', { class: 'row' + (m.seen ? '' : ' unread') + (m.flagged ? ' flagged' : '') + (S.selected.has(k) ? ' picked' : '') + (S.current && key(S.current) === k ? ' on' : ''),
      role: 'listitem', 'data-k': k, ...hoverPrefetch(m),
      onclick: () => { if (swipeBlock) return; if (S.selected.size) toggle(); else openMessage(m); } },
      h('div', { class: 'pick', onclick: (e) => { e.stopPropagation(); if (!swipeBlock) toggle(); } }, avatarEl(person, 'av'), cb),
      h('div', { class: 'body' },
        h('div', { class: 'l1' },
          h('span', { class: 'from' }, fromName),
          multi ? h('span', { class: 'pbadge acct-tag', style: 'background:' + color(m.acct), title: (acctById(m.acct) || {}).email }, acctLabel(acctById(m.acct) || {}).split('@')[0]) : null,
          h('span', { class: 'qa' },
            qa('trash', 'Delete', () => 'delete'),
            qa('read', m.seen ? 'Mark as unread' : 'Mark as read', () => (m.seen ? 'unread' : 'read')),
            qa('flag', m.flagged ? 'Unflag' : 'Flag', () => (m.flagged ? 'unstar' : 'star')))),
        h('div', { class: 'l2' },
          h('span', { class: 'subj' }, m.subject || '(no subject)'),
          m.attach ? h('span', { class: 'mark' }, ic('attach', 14)) : null,
          m.flagged ? h('span', { class: 'mark flag' }, ic('flag', 14)) : null,
          h('span', { class: 'date' }, fmtDate(m.date)))));
  });
  const out = rows.map((r, i) => swipeWrap(r, items[i]));
  if (S.more) out.push(h('button', { class: 'more', onclick: (e) => { e.target.disabled = true; S.page++; load(true); } }, 'Load more'));
  list.replaceChildren(...out);
}

// Phone: drag a row left to delete, right to archive (or move to inbox from Archive, Junk and Deleted), like the Outlook app.
let swipeBlock = false;
function swipeWrap(row, m) {
  const sp = ((S.view.acct === 'all' ? S.view.folder : ((S.folders[m.acct] || []).find((x) => x.raw === m.folder) || {}).special) || '').replace('@', '');
  const rightAct = sp === 'archive' ? 'inbox' : 'archive';
  const under = h('div', { class: 'swipe-under' },
    h('span', { class: 'su su-r' }, ic(rightAct === 'archive' ? 'archive' : 'inbox', 22), rightAct === 'archive' ? 'Archive' : 'Move to inbox'),
    h('span', { class: 'su su-l' }, 'Delete', ic('trash', 22)));
  let x0 = 0, y0 = 0, dx = 0, active = false, locked = false, pid = 0;
  row.style.touchAction = 'pan-y';
  row.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || S.selected.size || !narrow()) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; active = true; locked = false; pid = e.pointerId;
  });
  row.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== pid) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!locked) {
      if (Math.abs(my) > 12) { active = false; return; }
      if (Math.abs(mx) < 12 || Math.abs(mx) < Math.abs(my) * 1.5) return;
      locked = true;
      try { row.setPointerCapture(pid); } catch (_) { /* fine */ }
      row.style.transition = 'none';
    }
    dx = mx;
    row.style.transform = 'translateX(' + dx + 'px)';
    under.className = 'swipe-under ' + (dx > 0 ? 'right' : 'left') + (Math.abs(dx) > row.offsetWidth * 0.32 ? ' go' : '');
  });
  const end = () => {
    if (!active) return;
    active = false;
    if (!locked) return;
    swipeBlock = true;
    setTimeout(() => (swipeBlock = false), 80);
    const W = row.offsetWidth;
    row.style.transition = 'transform .18s';
    if (Math.abs(dx) > W * 0.32) {
      row.style.transform = 'translateX(' + (dx > 0 ? W : -W) + 'px)';
      setTimeout(() => act_([m], dx > 0 ? rightAct : 'delete'), 170);
    } else { row.style.transform = ''; under.className = 'swipe-under'; }
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', end);
  return h('div', { class: 'row-wrap' }, under, row);
}

function renderBulk() {
  const n = S.selected.size;
  $('#bulk').hidden = n === 0;
  $('#bulkCount').textContent = n + ' selected';
  $('#list').classList.toggle('selecting', n > 0);
  $('#selBar').hidden = n === 0;
  document.body.classList.toggle('selecting', n > 0);
  const all = S.mode === 'mail' ? visible() : [];
  $('#selAll').checked = n > 0 && n >= all.length;
  $('#selAll').indeterminate = n > 0 && n < all.length;
  renderRibbon();
}
$('#selAll').onchange = (e) => {
  S.selected.clear();
  if (e.target.checked) for (const m of visible()) S.selected.add(key(m));
  renderBulk();
  renderList();
};

// The ribbon acts on the ticked emails, or on the open one when none are ticked.
const targets = () => { const sel = S.items.filter((m) => S.selected.has(key(m))); return sel.length ? sel : S.current ? [S.current] : []; };
const openMsg = () => (S.msg && S.current && S.msg.listItem === S.current && !S.selected.size ? S.msg : null);
function renderRibbon() {
  const t = targets(), m = openMsg();
  for (const b of document.querySelectorAll('#ribbon [data-r]')) {
    const r = b.dataset.r;
    b.disabled = r === 'sweep' ? false : ['reply', 'all', 'forward'].includes(r) ? !m : r === 'unsub' ? !(m && m.unsub) : !t.length;
  }
  const flag = document.querySelector('#ribbon [data-r="flag"]');
  flag.lastChild.textContent = t.length && t.every((x) => x.flagged) ? 'Unflag' : 'Flag';
}
const ribbonClick = async (e) => {
  const b = e.target.closest('[data-r]');
  if (!b || b.disabled) return;
  const r = b.dataset.r, t = targets(), m = openMsg();
  if (r === 'sweep') return showCleanup();
  if (r === 'reply' || r === 'all' || r === 'forward') return compose(r, m);
  if (r === 'unsub') return unsubscribe(m.acct, m.folder, m.uid, m.unsub, who(m.from));
  const action = r === 'read' ? (t.every((x) => x.seen) ? 'unread' : 'read') : r === 'flag' ? (t.every((x) => x.flagged) ? 'unstar' : 'star') : r;
  await act_(t, action);
  if (S.selected.size) { S.selected.clear(); renderBulk(); renderList(); }
  renderRibbon();
};
$('#ribbon').addEventListener('click', ribbonClick);
$('#selBar').addEventListener('click', ribbonClick);
$('#bulk').addEventListener('click', async (e) => {
  const bb = e.target.closest('[data-bulk]'), act = bb && bb.dataset.bulk;
  if (!act) return;
  if (act === 'clear') { S.selected.clear(); renderBulk(); renderList(); return; }
  if (act === 'all') { for (const m of visible()) S.selected.add(key(m)); renderBulk(); renderList(); return; }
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
  // Deleting, archiving and marking junk wait a few seconds before they really happen, so Undo is instant and safe.
  const undoable = removes && !(action === 'delete' && items.some(inTrash));
  if (undoable) commitPendingAct();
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
  const words = { archive: 'Archived', delete: 'Deleted', spam: 'Marked as spam', inbox: 'Moved to inbox', read: 'Marked read', unread: 'Marked unread', star: 'Starred', unstar: 'Unstarred' };
  const label = words[action] + (items.length > 1 ? ' (' + items.length + ')' : '');
  const sig = S.view.acct + '|' + S.view.folder;
  const putBack = () => {
    if (S.view.acct + '|' + S.view.folder !== sig) return; // you've moved on; it will show up next time the folder loads
    const have = new Set(S.items.map(key));
    S.items = S.items.concat(items.filter((m) => !have.has(key(m)))).sort((a, b) => new Date(b.date) - new Date(a.date));
    renderList();
  };
  const run = async () => {
    try { await api('action', { action, items: items.map((m) => ({ acct: m.acct, folder: m.folder, uid: m.uid })) }); }
    catch (e) {
      if (removes) putBack(); else { S.items = before; renderList(); }
      fail(e);
    }
  };
  if (undoable) {
    const p = { run, timer: 0 };
    p.timer = setTimeout(() => { if (pendingAct === p) pendingAct = null; run(); }, 6000);
    pendingAct = p;
    toast(label, false, { label: 'Undo', ms: 6000, fn: () => { clearTimeout(p.timer); if (pendingAct === p) pendingAct = null; putBack(); } });
    return;
  }
  await run();
  toast(label);
}
let pendingAct = null;
function commitPendingAct() { const p = pendingAct; if (!p) return; pendingAct = null; clearTimeout(p.timer); p.run(); }
// Leaving the page: make sure a waiting delete/archive and a waiting send go through.
const flushPending = () => { commitPendingAct(); if (pendingSend) pendingSend.commit(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) flushPending(); });
addEventListener('pagehide', flushPending);
let pendingSend = null;

// ---------- reading ----------
function closeReader() {
  S.current = null;
  $('#reader').hidden = true;
  $('#readEmpty').hidden = false;
  $('#rFrame').srcdoc = '';
  document.body.classList.remove('show-read');
  document.querySelectorAll('.row.on').forEach((r) => r.classList.remove('on'));
  renderRibbon();
}
$('#backBtn').onclick = closeReader;

// Opening an email: messages are fetched ahead of the click (when you point at or touch a row, and the top few
// after the list loads) and kept for the session, so most opens are instant. Fetching ahead leaves the mail unread;
// it is marked read when you actually open it.
const MSG = new Map(), PRE = new Map();
const msgPath = (it) => 'message?acct=' + it.acct + '&folder=' + encodeURIComponent(it.folder) + '&uid=' + it.uid;
function prefetch(it) {
  const k = key(it);
  if (MSG.has(k) || PRE.has(k)) return PRE.get(k);
  const p = api(msgPath(it), { peek: true }).then((m) => {
    MSG.set(k, m);
    if (MSG.size > 40) MSG.delete(MSG.keys().next().value);
    return m;
  }).finally(() => PRE.delete(k));
  p.catch(() => {});
  PRE.set(k, p);
  return p;
}
let warmTimer = 0;
function warmUp() {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(async () => {
    if (S.mode !== 'mail' || S.selected.size || document.hidden) return;
    for (const it of visible().slice(0, 3)) {
      if (MSG.has(key(it))) continue;
      try { await prefetch(it); } catch { /* it will load when clicked */ }
    }
  }, 400);
}
const hoverPrefetch = (it) => { let t = 0; return { onpointerenter: (e) => { if (e.pointerType === 'mouse') t = setTimeout(() => prefetch(it), 120); }, onpointerleave: () => clearTimeout(t), onpointerdown: () => prefetch(it) }; };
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
  $('#rTopActs').replaceChildren();
  $('#rReplyBar').replaceChildren();
  $('#rAtts').replaceChildren();
  $('#imgBar').hidden = true;
  const k = key(item), wasUnread = !item.seen;
  let m = MSG.get(k);
  if (!m) $('#rFrame').srcdoc = '<p style="font:14px system-ui;color:#888;padding:16px">Loading…</p>';
  try {
    if (!m && PRE.has(k)) m = await PRE.get(k).catch(() => null);
    if (m) { if (wasUnread) api('action', { action: 'read', items: [{ acct: item.acct, folder: item.folder, uid: item.uid }] }).catch(() => {}); }
    else {
      m = await api(msgPath(item));
      MSG.set(k, m);
    }
    m = Object.assign({}, m);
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

// Pastel circle with initials, coloured by address.
// Company logos: mail from a company's own domain shows that site's icon (fetched from Google's public favicon
// service) in place of initials. Personal mail providers are skipped, and sites with only a tiny icon keep initials.
const PERSONAL = new Set(('gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com rocketmail.com aol.com icloud.com me.com mac.com ' +
  'proton.me protonmail.com pm.me gmx.com gmx.net gmx.de mail.com zoho.com yandex.com yandex.ru hey.com fastmail.com tutanota.com tuta.io qq.com 163.com ' +
  'web.de comcast.net verizon.net att.net sbcglobal.net cox.net charter.net chappy.fish').split(' '));
// site -> { u: data URL, fill: true when the logo is a full square } | 0 (no usable logo). Kept on this device.
localStorage.removeItem('chm-logos2');
const LOGO = new Map(Object.entries(JSON.parse(localStorage.getItem('chm-logos3') || '{}')));
const saveLogos = () => { try { localStorage.setItem('chm-logos3', JSON.stringify(Object.fromEntries(LOGO))); } catch { /* full */ } };
const logoWait = new Map(); // site -> avatar elements waiting for it
let logoTimer = 0;
function logoSite(email) {
  const d = String(email || '').toLowerCase().split('@')[1];
  if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return null;
  const p = d.split('.');
  // Keep the registrable part: mail.amazon.com -> amazon.com, email.bbc.co.uk -> bbc.co.uk
  const n = p.length > 2 && p.at(-1).length === 2 && /^(co|com|org|net|ac|gov|edu|ne|or)$/.test(p.at(-2)) ? 3 : 2;
  const site = p.slice(-n).join('.');
  return PERSONAL.has(site) || PERSONAL.has(d) ? null : site;
}
// Square logos (solid all the way to the corners) fill the circle; round or text logos keep a white margin.
function logoShape(url) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, hgt = img.naturalHeight;
      if (w < 32) return res(null);
      const c = document.createElement('canvas');
      c.width = w; c.height = hgt;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      const px = x.getImageData(0, 0, w, hgt).data;
      const alpha = (i, j) => px[(j * w + i) * 4 + 3];
      const k = Math.max(1, Math.round(w * 0.06)); // just inside each corner
      const corners = [alpha(k, k), alpha(w - 1 - k, k), alpha(k, hgt - 1 - k), alpha(w - 1 - k, hgt - 1 - k)];
      // Solid square (corners filled) or solid round badge (middle of each edge filled) -> fill the circle.
      const mids = [alpha(w >> 1, k), alpha(w >> 1, hgt - 1 - k), alpha(k, hgt >> 1), alpha(w - 1 - k, hgt >> 1)];
      res({ u: url, fill: corners.every((v) => v > 200) || mids.every((v) => v > 200) });
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}
async function fetchLogos() {
  logoTimer = 0;
  const sites = [...logoWait.keys()].filter((s) => !LOGO.has(s)).slice(0, 40);
  if (!sites.length) return;
  let got = {};
  try { got = await api('logos', { sites }); } catch { return; }
  for (const s of sites) {
    const shape = got[s] ? await logoShape(got[s]) : null;
    LOGO.set(s, shape || 0);
    for (const el of logoWait.get(s) || []) if (el.dataset.site === s) showLogo(el, shape);
    logoWait.delete(s);
  }
  saveLogos();
}
function showLogo(el, L) {
  if (!L) return;
  const img = new Image();
  img.alt = '';
  img.src = L.u;
  el.replaceChildren(img);
  el.classList.add('logo');
  el.classList.toggle('logo-fill', !!L.fill);
  el.style.background = '#fff';
}
function paintAvatar(el, a) {
  const hh = hue(a && a.email);
  el.textContent = initials(a);
  el.style.background = 'hsl(' + hh + ' 62% 86%)';
  el.style.color = 'hsl(' + hh + ' 55% 28%)';
  el.classList.remove('logo', 'logo-fill');
  const site = logoSite(a && a.email);
  el.dataset.site = site || '';
  if (!site) return el;
  if (LOGO.has(site)) { showLogo(el, LOGO.get(site)); return el; }
  if (!logoWait.has(site)) logoWait.set(site, new Set());
  logoWait.get(site).add(el);
  if (!logoTimer) logoTimer = setTimeout(fetchLogos, 60);
  return el;
}
const avatarEl = (a, cls) => paintAvatar(h('div', { class: cls, 'aria-hidden': 'true' }), a);
const setAvatar = (a) => paintAvatar($('#rAvatar'), a);

const hasRemote = (html) => /(src|background)\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html);

// Rebuilds an email's HTML without anything that can redirect, load pages or run: no meta, base, link, script,
// frames, objects, forms or on-click style attributes. Keeps the email's own styles and the look of its <body>.
function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const kill = 'meta,base,link,script,iframe,frame,frameset,object,embed,applet,form,noscript,template';
  doc.querySelectorAll(kill).forEach((n) => n.remove());
  for (const n of doc.querySelectorAll('*')) {
    for (const a of [...n.attributes]) {
      if (/^on/i.test(a.name) || (/^(href|src|xlink:href|action|formaction|background|poster)$/i.test(a.name) && /^\s*(javascript|vbscript):/i.test(a.value))) n.removeAttribute(a.name);
    }
  }
  const wrap = doc.createElement('div');
  for (const k of ['style', 'bgcolor', 'background', 'text', 'link']) {
    const v = doc.body.getAttribute(k);
    if (v == null) continue;
    wrap.setAttribute(k === 'text' || k === 'link' ? 'data-' + k : k, v);
  }
  wrap.append(...doc.body.childNodes);
  return [...doc.head.querySelectorAll('style')].map((s) => s.outerHTML).join('') + wrap.outerHTML;
}
function frameDoc(m) {
  const img = S.showImages ? ' https: http:' : '';
  const csp = "default-src 'none'; style-src 'unsafe-inline'" + (S.showImages ? ' https:' : '') + '; img-src data:' + img + '; font-src data:' + img;
  // Dark mode: plain text gets dark colours; HTML mail (which brings its own white background and colours) is
  // inverted as a whole, with pictures flipped back so photos and logos look normal.
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const base = dark && !m.html
    ? 'html{background:#292929;color:#f0f0f0}a{color:#6cb8ff}blockquote{color:#bbb!important;border-left-color:#666!important}'
    : dark
      ? 'html{background:#fff;color:#1b1e25;filter:invert(1) hue-rotate(180deg) contrast(.68)}img,video,picture,canvas,svg{filter:invert(1) hue-rotate(180deg) contrast(1.47)}'
      : 'html{background:#fff;color:#1b1e25}';
  const head = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="referrer" content="no-referrer"><base target="_blank">' +
    '<style>' + base + 'body{margin:16px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}' +
    'img{max-width:100%;height:auto}pre.cm{white-space:pre-wrap;font:inherit;margin:0}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #ccc;color:#555}</style></head><body>';
  if (m.html) return head + cleanHtml(m.html);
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
  // Reply / Reply all / Forward as icons beside the sender (like Outlook); the rest only show on phones, where there's no ribbon.
  const A = (icon, label, fn, cls) => h('button', { class: 'ra ' + (cls || ''), title: label, 'aria-label': label, onclick: fn }, ic(icon), h('span', {}, label));
  const acts = [
    A('reply', 'Reply', () => compose('reply', m), 'ra-main'),
    A('replyAll', 'Reply all', () => compose('all', m), 'ra-main'),
    A('forward', 'Forward', () => compose('forward', m), 'ra-main'),
  ];
  if (special === 'trash' || special === 'junk' || special === 'archive') acts.push(A('inbox', 'Move to inbox', () => act_([item], 'inbox'), 'ra-main'));
  if (special !== 'archive' && special !== 'all' && special !== 'trash') acts.push(A('archive', 'Archive', () => act_([item], 'archive'), 'ra-extra'));
  acts.push(A('trash', special === 'trash' ? 'Delete forever' : 'Delete', () => act_([item], 'delete'), 'ra-extra danger'));
  if (special !== 'junk' && special !== 'trash') acts.push(A('report', 'Report junk', () => act_([item], 'spam'), 'ra-extra'));
  acts.push(A('read', 'Mark unread', () => { act_([item], 'unread'); closeReader(); }, 'ra-extra'));
  acts.push(A('flag', item.flagged ? 'Unflag' : 'Flag', () => { act_([item], item.flagged ? 'unstar' : 'star').then(() => renderMessage(m)); }, 'ra-extra'));
  if (m.unsub) acts.push(A('unsub', 'Unsubscribe', () => unsubscribe(m.acct, m.folder, m.uid, m.unsub, who(m.from)), 'ra-extra'));
  $('#readActions').replaceChildren(...acts);
  // Phone layout: action icons along the top, big reply buttons along the bottom.
  const P = (icon, label, fn, cls) => h('button', { class: cls || '', title: label, 'aria-label': label, onclick: fn }, ic(icon, 22));
  const top = [];
  if (special === 'trash' || special === 'junk' || special === 'archive') top.push(P('inbox', 'Move to inbox', () => act_([item], 'inbox')));
  if (special !== 'archive' && special !== 'all' && special !== 'trash') top.push(P('archive', 'Archive', () => act_([item], 'archive')));
  top.push(P('trash', special === 'trash' ? 'Delete forever' : 'Delete', () => act_([item], 'delete')));
  top.push(P('flag', item.flagged ? 'Unflag' : 'Flag', () => { act_([item], item.flagged ? 'unstar' : 'star').then(() => renderMessage(m)); }, item.flagged ? 'on' : ''));
  top.push(P('read', 'Mark unread', () => { act_([item], 'unread'); closeReader(); }));
  if (special !== 'junk' && special !== 'trash') top.push(P('report', 'Report junk', () => act_([item], 'spam')));
  if (m.unsub) top.push(P('unsub', 'Unsubscribe', () => unsubscribe(m.acct, m.folder, m.uid, m.unsub, who(m.from))));
  $('#rTopActs').replaceChildren(...top);
  const R = (icon, label, kind) => h('button', { onclick: () => compose(kind, m) }, ic(icon, 20), h('span', {}, label));
  $('#rReplyBar').replaceChildren(R('reply', 'Reply', 'reply'), R('replyAll', 'Reply all', 'all'), R('forward', 'Forward', 'forward'));
  renderRibbon();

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
  if (pendingSend) pendingSend.commit();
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
  // Send waits 5 seconds with an Undo button. The window is just hidden meanwhile, so Undo (or an error) brings it back as it was.
  let waiting = null;
  function send() {
    if (waiting) return;
    err.textContent = '';
    const payload = { acct: from.value, to: toI.value, cc: ccI.value, bcc: bccI.value, subject: subjI.value, text: bodyI.value,
      inReplyTo, references: refs, replyUid: m && kind !== 'forward' ? m.uid : '', replyFolder: m ? m.folder : '' };
    const mine = () => modal.contains(sheet);
    const finish = () => { clearTimeout(w.timer); waiting = null; if (pendingSend === w) pendingSend = null; };
    const w = {
      timer: setTimeout(() => w.commit(), 5000),
      commit: async () => {
        finish();
        try {
          await api('send', payload);
          if (mine()) { modal.hidden = true; modal.replaceChildren(); }
          toast('Sent ✓');
        } catch (e) {
          if (mine()) { modal.hidden = false; err.textContent = e.message; }
          else toast("Couldn't send: " + e.message, true);
        }
      },
    };
    waiting = w;
    pendingSend = w;
    modal.hidden = true;
    toast('Sending…', false, { label: 'Undo', ms: 5000, fn: () => { finish(); if (mine()) modal.hidden = false; toast('Send cancelled'); } });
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
    if (!confirm('To unsubscribe, Mail Thing will send an email to ' + d.to + ' from ' + (acctById(acct) || {}).email + '. Send it?')) return false;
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

// ---------- new-mail alerts, unread badge, install ----------
// While Mail Thing is open (even in a background tab or an installed app) it checks the inbox every 90 seconds.
// New mail updates the unread badge and, if you turned alerts on, pops up a notification.
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
const alertsOn = () => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem('chm-notify') === '1';
const onlyPeople = () => localStorage.getItem('chm-notify-people') !== '0';
let knownKeys = null, pollBusy = false, pollTimer = 0;
function setBadge(n) {
  document.title = (n ? '(' + n + ') ' : '') + 'Mail Thing';
  try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch (_) { /* not supported */ }
}
async function showAlert(title, body) {
  const opts = { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'chm-new', renotify: true };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.showNotification(title, opts); else new Notification(title, opts);
  } catch (_) { /* blocked */ }
}
function notifyNew(fresh) {
  if (!alertsOn() || (!document.hidden && document.hasFocus())) return; // you're already looking at it
  const list = onlyPeople() ? fresh.filter(isPerson) : fresh;
  if (!list.length) return;
  if (localStorage.getItem('chm-notify-hide') === '1') showAlert('Mail Thing', list.length === 1 ? 'You have a new email' : list.length + ' new emails');
  else if (list.length === 1) showAlert(who(list[0].from), list[0].subject || '(no subject)');
  else showAlert(list.length + ' new emails', list.slice(0, 3).map((m) => who(m.from)).join(', ') + (list.length > 3 ? '…' : ''));
}
async function pollNew() {
  if (pollBusy || $('#app').hidden || !S.accounts.length) return;
  pollBusy = true;
  try {
    const d = await api('messages?acct=all&folder=%40inbox&page=0');
    const inbox = d.items.filter((m) => !isBurner(m.acct));
    const unread = inbox.filter((m) => !m.seen);
    setBadge(unread.length);
    const fresh = knownKeys ? unread.filter((m) => !knownKeys.has(key(m))) : [];
    knownKeys = new Set(inbox.map(key));
    if (fresh.length) {
      notifyNew(fresh);
      // Show it in the list too, if you're looking at the combined inbox and aren't in the middle of something.
      if (S.mode === 'mail' && S.view.acct === 'all' && S.view.folder === '@inbox' && !S.q && S.page === 0 && !S.selected.size && !pendingAct) {
        S.items = d.items; S.more = d.more; renderList();
      }
    }
  } catch (_) { /* offline or signed out: try again next time */ }
  pollBusy = false;
}
function startPolling() {
  clearInterval(pollTimer);
  knownKeys = null;
  pollNew();
  pollTimer = setInterval(pollNew, 90000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && pollTimer) pollNew(); });

let installEvent = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (S.mode === 'settings') showSettings(false); });
addEventListener('appinstalled', () => { installEvent = null; if (S.mode === 'settings') showSettings(false); });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// The "Alerts and app" card on the Settings page.
function alertsCard() {
  const card = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Alerts and app'));
  const supported = 'Notification' in window;
  if (!supported) {
    card.append(h('p', { class: 'muted' }, isIOS() && !isStandalone()
      ? 'To get alerts on iPhone or iPad, first add Mail Thing to your Home Screen (tap Share, then Add to Home Screen), then open it from there.'
      : "This browser can't show alerts."));
  } else if (Notification.permission === 'denied') {
    card.append(h('p', { class: 'muted' }, "Alerts are blocked for this site. Allow notifications for mail.chappy.fish in your browser's site settings, then come back here."));
  } else if (alertsOn()) {
    card.append(h('p', {}, '✅ New-mail alerts are on.'),
      h('label', { class: 'burner-toggle', style: 'margin:0 0 12px' }, h('input', { type: 'checkbox', checked: onlyPeople(), onchange: (e) => localStorage.setItem('chm-notify-people', e.target.checked ? '1' : '0') }), 'Only alert me for emails from people (not companies)'),
      h('label', { class: 'burner-toggle', style: 'margin:0 0 12px' }, h('input', { type: 'checkbox', checked: localStorage.getItem('chm-notify-hide') === '1', onchange: (e) => localStorage.setItem('chm-notify-hide', e.target.checked ? '1' : '0') }), 'Hide who it is from and the subject (so nobody can read it on your lock screen)'),
      h('div', {}, h('button', { onclick: () => showAlert('Mail Thing', 'Alerts are working 👍') }, 'Send a test alert'), ' ',
        h('button', { onclick: () => { localStorage.setItem('chm-notify', '0'); showSettings(false); } }, 'Turn off')));
  } else {
    card.append(h('p', { class: 'muted' }, 'Get a notification when new mail arrives.'),
      h('button', { class: 'primary', onclick: async () => {
        const r = await Notification.requestPermission();
        if (r === 'granted') { localStorage.setItem('chm-notify', '1'); showAlert('Mail Thing', 'Alerts are on 👍'); }
        showSettings(false);
      } }, 'Turn on new-mail alerts'));
  }
  card.append(h('p', { class: 'muted small', style: 'margin-bottom:0' }, 'Alerts and the unread count update about every 90 seconds while Mail Thing is open, including in the background. If the app is fully closed, your phone cannot alert you.'));
  const appBox = h('div', { style: 'margin-top:14px;padding-top:14px;border-top:1px solid var(--line)' });
  if (isStandalone()) appBox.append(h('p', { style: 'margin:0' }, '✅ Mail Thing is installed as an app.'));
  else if (installEvent) appBox.append(h('p', { style: 'margin-top:0' }, 'Install Mail Thing as an app with its own icon and window.'), h('button', { class: 'primary', onclick: async () => { installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; showSettings(false); } }, 'Install Mail Thing'));
  else if (isIOS()) appBox.append(h('p', { style: 'margin:0' }, 'To install on iPhone or iPad: tap the Share button in Safari, then ', h('strong', {}, 'Add to Home Screen'), '.'));
  else appBox.append(h('p', { class: 'muted', style: 'margin:0' }, 'To install: open your browser menu and choose Install app (or Add to Home Screen).'));
  card.append(appBox);
  return card;
}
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
      help.textContent = 'Not a provider Mail Thing knows. It guessed the servers below; check your provider\'s IMAP settings if it fails.';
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
    if (!confirm('Remove ' + a.email + ' from Mail Thing? (Your emails stay on the mail server.)')) return;
    try { await api('accounts/delete', { id: a.id }); S.accounts = await api('accounts'); drawAccts(); renderNav(); toast('Removed'); } catch (x) { fail(x); }
  }

  const unameI = h('input', { type: 'text', maxlength: '30', autocapitalize: 'none', spellcheck: 'false', placeholder: 'username' });
  const unameBtn = h('button', { onclick: async (e) => {
    e.target.disabled = true;
    try { const r = await api('username/set', { username: unameI.value }); unameI.value = r.username; toast('Username saved. Use it next time you sign in.'); }
    catch (x) { fail(x); }
    e.target.disabled = false;
  } }, 'Save');
  const pform = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Your sign-in'),
    h('p', {}, 'Signed in as ', h('strong', {}, S.me || ''), '. Mail Thing uses your Money Thing account, so change your password or 2-step verification on ',
      h('a', { href: 'https://money.chappy.fish/', target: '_blank', rel: 'noopener' }, 'money.chappy.fish'), '.'),
    h('div', { style: 'margin:12px 0' }, h('label', {}, 'Username ', unameI, ' ', unameBtn), h('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'This is what you type to sign in. Letters, numbers, dots, dashes and underscores.')),
    h('button', { onclick: async () => { await sb.auth.signOut(); showLogin('pw'); } }, 'Sign out'));
  api('username').then((r) => { unameI.value = r.username || ''; }).catch(() => {});

  w.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'bar', style: 'padding:0;border:none;min-height:0' }, h('button', { class: 'icon only-narrow', onclick: () => document.body.classList.add('show-side') }, '☰'), h('h2', {}, '⚙️ Settings')),
    firstTime ? h('p', {}, 'Welcome! Add your first email account to get started. Mail Thing connects with an ', h('strong', {}, 'app password'), ' — a separate password your email provider makes just for apps, so your real password is never stored here.') : null,
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Email accounts'), acctList),
    quick,
    form,
    alertsCard(),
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
