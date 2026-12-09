// ChappyMail mail bridge (Supabase Edge Function, Deno).
// Browsers can't talk to mail servers, so this function logs in to each account over
// IMAP (port 993) / SMTP (port 465) on the user's behalf. App passwords live in Supabase
// Vault and only this function (service role) can decrypt them.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

const ORIGINS = ["https://mail.chappy.fish", "https://chappy2030.github.io"];
const COLORS = ["#4f7cff", "#e5484d", "#30a46c", "#f76b15", "#8e4ec6", "#0894b3", "#d6409f", "#ad7f58"];

class HttpErr extends Error { constructor(public code: number, msg: string) { super(msg); } }
class ImapErr extends Error { constructor(msg: string, public fatal = false) { super(msg); } }

// ---------------------------------------------------------------- bytes
// Mail is handled as "binary strings" (one char per byte) so nothing is mangled.
const s2b = (s: string) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
const b2s = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
const utf8 = new TextEncoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const u8str = (s: string) => b2s(utf8.encode(s)); // text -> binary string of its UTF-8 bytes

function decode(bin: string, charset?: string | null): string {
  const b = s2b(bin);
  let cs = (charset ?? "").trim().replace(/^"|"$/g, "").toLowerCase();
  if (!cs || cs === "us-ascii" || cs === "ascii") {
    try { return strictUtf8.decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
  }
  if (cs === "utf8") cs = "utf-8";
  try { return new TextDecoder(cs).decode(b); } catch { return new TextDecoder("utf-8").decode(b); }
}
const guess8bit = (s: string) => /[\x80-\xff]/.test(s) ? decode(s, null) : s;

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let t: number;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new ImapErr(msg, true)), ms); })]).finally(() => clearTimeout(t));
}

async function writeAll(conn: Deno.Conn, data: Uint8Array) {
  let off = 0;
  while (off < data.length) off += await conn.write(data.subarray(off));
}

// ---------------------------------------------------------------- IMAP
const OPEN = Symbol("("), CLOSE = Symbol(")");
type Tok = string | null | typeof OPEN | typeof CLOSE;
type Node = string | null | Node[];

// SASL XOAUTH2 (Gmail, Outlook): user + OAuth access token.
const xoauth = (user: string, token: string) => btoa("user=" + user + "\x01auth=Bearer " + token + "\x01\x01");

function quote(v: string): string | Uint8Array {
  if (/^[\x20-\x7e]*$/.test(v)) return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  return utf8.encode(v); // sent as a literal
}

interface Folder { raw: string; name: string; special: string | null; noSelect: boolean; delim: string | null }

class Imap {
  conn!: Deno.TlsConn;
  buf = ""; pos = 0; tagN = 0;
  caps = new Set<string>();
  exists = 0; selected: string | null = null;
  folders: Folder[] | null = null;
  get gmail() { return this.caps.has("X-GM-EXT-1"); }

  static async open(host: string, port: number, user: string, pass: string, oauth = false): Promise<Imap> {
    if (port !== 993) throw new ImapErr("Reading mail needs the encrypted IMAP port 993", true);
    if (!oauth) await assertPublicHost(host);
    const m = new Imap();
    try {
      m.conn = await withTimeout(Deno.connectTls({ hostname: host, port }), 15000, "Couldn't reach " + host);
      const greet = await m.readLine();
      if (!/^\* (OK|PREAUTH)/i.test(greet)) throw new ImapErr("Server said: " + greet, true);
      try {
        if (oauth) await m.run("AUTHENTICATE", "XOAUTH2", xoauth(user, pass));
        else await m.run("LOGIN", quote(user), quote(pass));
      }
      catch (e) { throw new ImapErr("Login failed: " + (e as Error).message, true); }
      for (const u of await m.run("CAPABILITY"))
        if (eq(u[1], "CAPABILITY")) for (const c of u.slice(2)) if (typeof c === "string") m.caps.add(c.toUpperCase());
      return m;
    } catch (e) { m.close(); throw e; }
  }

  close() { try { this.conn?.close(); } catch { /* already closed */ } }

  async fill() {
    const chunk = new Uint8Array(65536);
    const n = await withTimeout(this.conn.read(chunk), 60000, "The mail server stopped answering");
    if (n === null) throw new ImapErr("Connection closed by mail server", true);
    if (this.pos > 1 << 20) { this.buf = this.buf.slice(this.pos); this.pos = 0; }
    this.buf += b2s(chunk.subarray(0, n));
  }

  async readLine(): Promise<string> {
    let i;
    while ((i = this.buf.indexOf("\n", this.pos)) < 0) await this.fill();
    let line = this.buf.slice(this.pos, i);
    this.pos = i + 1;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    return line;
  }

  async readN(n: number): Promise<string> {
    while (this.buf.length - this.pos < n) await this.fill();
    const s = this.buf.slice(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  // One logical response: text pieces, with literals as one-element arrays.
  async readLogical(): Promise<(string | [string])[]> {
    const segs: (string | [string])[] = [];
    for (;;) {
      const line = await this.readLine();
      const m = /\{(\d+)\+?\}$/.exec(line);
      if (!m) { segs.push(line); return segs; }
      segs.push(line.slice(0, m.index));
      segs.push([await this.readN(+m[1])]);
    }
  }

  static tokenize(t: string, toks: Tok[]) {
    let i = 0;
    while (i < t.length) {
      const c = t[i];
      if (c === " ") { i++; continue; }
      if (c === "(") { toks.push(OPEN); i++; continue; }
      if (c === ")") { toks.push(CLOSE); i++; continue; }
      if (c === '"') {
        let s = ""; i++;
        while (i < t.length && t[i] !== '"') { if (t[i] === "\\" && i + 1 < t.length) i++; s += t[i]; i++; }
        i++; toks.push(s); continue;
      }
      const st = i; let depth = 0;
      while (i < t.length) {
        const d = t[i];
        if (d === "[") depth++;
        else if (d === "]") depth--;
        else if (depth <= 0 && (d === " " || d === "(" || d === ")")) break;
        i++;
      }
      const atom = t.slice(st, i);
      toks.push(atom.toUpperCase() === "NIL" ? null : atom);
    }
  }

  static build(segs: (string | [string])[]): Node[] {
    const toks: Tok[] = [];
    for (const s of segs) typeof s === "string" ? Imap.tokenize(s, toks) : toks.push(s[0]);
    const root: Node[] = []; const stack: Node[][] = []; let cur = root;
    for (const t of toks) {
      if (t === OPEN) { const n: Node[] = []; cur.push(n); stack.push(cur); cur = n; }
      else if (t === CLOSE) { if (stack.length) cur = stack.pop()!; }
      else cur.push(t as string | null);
    }
    return root;
  }

  async run(...parts: (string | Uint8Array)[]): Promise<Node[][]> {
    const tag = "A" + (++this.tagN);
    const untagged: Node[][] = [];
    await writeAll(this.conn, s2b(tag));
    for (const p of parts) {
      await writeAll(this.conn, s2b(" "));
      if (p instanceof Uint8Array) {
        await writeAll(this.conn, s2b("{" + p.length + "}\r\n"));
        for (;;) {
          const segs = await this.readLogical();
          const first = segs[0] as string;
          if (first.startsWith("+")) break;
          if (first.startsWith(tag + " ")) throw new ImapErr(first.slice(tag.length + 1));
          untagged.push(Imap.build(segs));
        }
        await writeAll(this.conn, p);
      } else await writeAll(this.conn, s2b(p));
    }
    await writeAll(this.conn, s2b("\r\n"));
    for (;;) {
      const segs = await this.readLogical();
      const first = segs[0] as string;
      if (first.startsWith(tag + " ")) {
        const rest = first.slice(tag.length + 1);
        if (/^OK/i.test(rest)) return untagged;
        const msg = rest.replace(/^(NO|BAD)\s*(\[[^\]]*\]\s*)?/i, "");
        throw new ImapErr(msg || rest);
      }
      // Only a failed AUTHENTICATE asks for more here; an empty line ends it so the server can say NO.
      if (first.startsWith("+")) { await writeAll(this.conn, s2b("\r\n")); continue; }
      const u = Imap.build(segs);
      if (eq(u[1], "BYE")) throw new ImapErr("Mail server closed the connection", true);
      untagged.push(u);
    }
  }

  async listFolders(refresh = false): Promise<Folder[]> {
    if (this.folders && !refresh) return this.folders;
    const list: Folder[] = [];
    for (const u of await this.run("LIST", '""', '"*"')) {
      if (u.length < 5 || !eq(u[1], "LIST")) continue;
      const attrs = (Array.isArray(u[2]) ? u[2] : []).filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase());
      let raw = typeof u[4] === "string" ? u[4] : "";
      if (!raw) continue;
      const f: Folder = { raw, name: decodeUtf7(raw), special: null, delim: typeof u[3] === "string" ? u[3] : null,
        noSelect: attrs.includes("\\noselect") || attrs.includes("\\nonexistent") };
      for (const sp of ["trash", "junk", "sent", "archive", "all", "drafts", "flagged"]) if (attrs.includes("\\" + sp)) f.special = sp;
      if (raw.toUpperCase() === "INBOX") { raw = "INBOX"; f.raw = raw; f.name = "Inbox"; f.special = "inbox"; }
      list.push(f);
    }
    const guesses: Record<string, string[]> = {
      trash: ["Trash", "Deleted Items", "Deleted Messages", "Bin", "Deleted"],
      junk: ["Junk", "Spam", "Junk Email", "Junk E-mail", "Bulk Mail"],
      sent: ["Sent", "Sent Items", "Sent Mail", "Sent Messages"],
      archive: ["Archive", "Archives"], drafts: ["Drafts"],
    };
    for (const [kind, names] of Object.entries(guesses)) {
      if (list.some((f) => f.special === kind)) continue;
      for (const n of names) {
        const hit = list.find((f) => !f.special && !f.noSelect &&
          (f.name.toLowerCase() === n.toLowerCase() || (!!f.delim && f.name.toLowerCase().endsWith((f.delim + n).toLowerCase()))));
        if (hit) { hit.special = kind; break; }
      }
    }
    return (this.folders = list);
  }

  async select(folder: string) {
    this.selected = null;
    this.exists = 0;
    for (const u of await this.run("SELECT", quote(folder))) if (eq(u[2], "EXISTS")) this.exists = +(u[1] as string);
    this.selected = folder;
  }
  async ensure(folder: string) { if (this.selected !== folder) await this.select(folder); }

  async search(...criteria: (string | Uint8Array)[]): Promise<number[]> {
    const parts: (string | Uint8Array)[] = ["UID", "SEARCH"];
    if (criteria.some((c) => c instanceof Uint8Array)) parts.push("CHARSET", "UTF-8");
    parts.push(...criteria);
    const ids: number[] = [];
    for (const u of await this.run(...parts)) if (eq(u[1], "SEARCH")) for (const x of u.slice(2)) if (typeof x === "string" && /^\d+$/.test(x)) ids.push(+x);
    return ids;
  }

  async fetch(uid: boolean, set: string, items: string): Promise<Record<string, Node>[]> {
    const r = uid ? await this.run("UID", "FETCH", set, items) : await this.run("FETCH", set, items);
    const res: Record<string, Node>[] = [];
    for (const u of r) {
      if (!eq(u[2], "FETCH") || !Array.isArray(u[3])) continue;
      const l = u[3]; const d: Record<string, Node> = {};
      for (let i = 0; i + 1 < l.length; i += 2) {
        let k = String(l[i] ?? "").toUpperCase();
        if (k.startsWith("BODY[")) k = "BODY[";
        d[k] = l[i + 1];
      }
      if ("UID" in d) res.push(d);
    }
    return res;
  }

  static sets(uids: number[]) { const out: string[] = []; for (let i = 0; i < uids.length; i += 400) out.push(uids.slice(i, i + 400).join(",")); return out; }

  async store(uids: number[], op: string, flags: string) { for (const s of Imap.sets(uids)) await this.run("UID", "STORE", s, op, "(" + flags + ")"); }

  async move(uids: number[], target: string) {
    for (const s of Imap.sets(uids)) {
      if (this.caps.has("MOVE")) { await this.run("UID", "MOVE", s, quote(target)); continue; }
      await this.run("UID", "COPY", s, quote(target));
      await this.run("UID", "STORE", s, "+FLAGS.SILENT", "(\\Deleted)");
      if (this.caps.has("UIDPLUS")) await this.run("UID", "EXPUNGE", s); else await this.run("EXPUNGE");
    }
  }

  async destroy(uids: number[]) {
    for (const s of Imap.sets(uids)) {
      await this.run("UID", "STORE", s, "+FLAGS.SILENT", "(\\Deleted)");
      if (this.caps.has("UIDPLUS")) await this.run("UID", "EXPUNGE", s); else await this.run("EXPUNGE");
    }
  }
}

const eq = (o: Node | undefined, s: string) => typeof o === "string" && o.toUpperCase() === s;

function decodeUtf7(s: string): string {
  return s.replace(/&([^-]*)-/g, (_, b: string) => {
    if (!b) return "&";
    try {
      let x = b.replace(/,/g, "/"); while (x.length % 4) x += "=";
      const bin = atob(x); let out = "";
      for (let i = 0; i + 1 < bin.length; i += 2) out += String.fromCharCode((bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1));
      return out;
    } catch { return "&" + b + "-"; }
  });
}

// ---------------------------------------------------------------- MIME
type Hdrs = [string, string][];
interface Part { headers: Hdrs; type: string; p: Record<string, string>; body: string; kids: Part[] }
interface Addr { name: string; email: string }

const H = (h: Hdrs, n: string) => { n = n.toLowerCase(); for (const [k, v] of h) if (k.toLowerCase() === n) return v; return null; };

function parseHeaders(t: string): Hdrs {
  const out: Hdrs = [];
  for (const raw of t.replace(/\r?\n[ \t]+/g, " ").split("\n")) {
    const line = raw.replace(/\r$/, "");
    const c = line.indexOf(":");
    if (c > 0) out.push([line.slice(0, c).trim(), line.slice(c + 1).trim()]);
  }
  return out;
}

function splitOutside(v: string, sep: string): string[] {
  const res: string[] = []; let cur = "", q = false, angle = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === "\\" && q && i + 1 < v.length) { cur += c + v[++i]; continue; }
    if (c === '"') q = !q;
    else if (!q && c === "<") angle++;
    else if (!q && c === ">" && angle > 0) angle--;
    if (c === sep && !q && angle === 0) { res.push(cur); cur = ""; continue; }
    cur += c;
  }
  res.push(cur);
  return res;
}

const unquote = (v: string) => { v = v.trim(); return v.length >= 2 && v[0] === '"' && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, "$1") : v; };
const pct = (s: string) => s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

function params(v: string | null, out: Record<string, string>): string {
  const parts = splitOutside(v ?? "", ";");
  const main = parts[0].trim().toLowerCase();
  const conts: Record<string, [number, string, boolean][]> = {};
  for (const part of parts.slice(1)) {
    const e = part.indexOf("=");
    if (e <= 0) continue;
    let key = part.slice(0, e).trim().toLowerCase();
    const val = unquote(part.slice(e + 1));
    const m = /^(.+?)\*(\d+)(\*?)$/.exec(key);
    if (m) { (conts[m[1]] ??= []).push([+m[2], val, m[3] === "*"]); continue; }
    if (key.endsWith("*")) {
      key = key.slice(0, -1);
      const sp = val.split("'");
      out[key] = sp.length >= 3 ? decode(pct(sp.slice(2).join("'")), sp[0]) : decode(pct(val), "utf-8");
      continue;
    }
    if (!(key in out)) out[key] = val;
  }
  for (const [k, segs] of Object.entries(conts)) {
    segs.sort((a, b) => a[0] - b[0]);
    let cs: string | null = null, bin = "";
    segs.forEach(([, val, enc], i) => {
      if (enc) {
        if (i === 0) { const sp = val.split("'"); if (sp.length >= 3) { cs = sp[0]; val = sp.slice(2).join("'"); } }
        bin += pct(val);
      } else bin += val;
    });
    out[k] = decode(bin, cs);
  }
  return main;
}

function b64bin(s: string): string {
  let c = s.replace(/[^A-Za-z0-9+/]/g, "");
  if (c.length % 4 === 1) c = c.slice(0, -1);
  while (c.length % 4) c += "=";
  try { return atob(c); } catch { return ""; }
}

function qp(s: string, header: boolean): string {
  if (header) s = s.replace(/_/g, " ");
  return s.replace(/=[ \t]*\r?\n/g, "").replace(/=([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

const encWord = /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g;
function decodeHeader(v: string | null): string {
  if (!v) return "";
  v = guess8bit(v.replace(/(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?)/g, "$1"));
  let out = "", last = 0, runCs: string | null = null, run = "";
  const flush = () => { if (runCs !== null) { out += decode(run, runCs); run = ""; runCs = null; } };
  for (const m of v.matchAll(encWord)) {
    if (m.index! > last) { flush(); out += v.slice(last, m.index); }
    const cs = m[1].split("*")[0];
    const bin = m[2].toUpperCase() === "B" ? b64bin(m[3]) : qp(m[3], true);
    if (runCs !== null && runCs.toLowerCase() !== cs.toLowerCase()) flush();
    runCs = cs; run += bin;
    last = m.index! + m[0].length;
  }
  flush();
  return (out + v.slice(last)).trim();
}

function addrs(raw: string | null): Addr[] {
  if (!raw || !raw.trim()) return [];
  raw = raw.replace(/^[^<>"@,]*:(.*);\s*$/, "$1");
  const res: Addr[] = [];
  for (const part of splitOutside(raw, ",")) {
    const t = part.trim(); if (!t) continue;
    const m = /^(.*)<([^>]*)>/.exec(t);
    let a: Addr;
    if (m) a = { name: decodeHeader(unquote(m[1].trim())), email: m[2].trim() };
    else {
      const cm = /\(([^)]*)\)/.exec(t);
      a = { name: cm ? decodeHeader(cm[1]) : "", email: t.replace(/\([^)]*\)/g, "").trim() };
    }
    if (a.email.includes("@")) res.push(a);
  }
  return res;
}

function parseMime(raw: string, depth = 0): Part {
  let hEnd: number, bStart: number;
  if (raw.startsWith("\r\n")) { hEnd = 0; bStart = 2; }
  else if (raw.startsWith("\n")) { hEnd = 0; bStart = 1; }
  else {
    const a = raw.indexOf("\r\n\r\n"), b = raw.indexOf("\n\n");
    if (a >= 0 && (b < 0 || a <= b)) { hEnd = a; bStart = a + 4; }
    else if (b >= 0) { hEnd = b; bStart = b + 2; }
    else { hEnd = raw.length; bStart = raw.length; }
  }
  const p: Part = { headers: parseHeaders(raw.slice(0, hEnd)), type: "text/plain", p: {}, body: raw.slice(bStart), kids: [] };
  const ct = H(p.headers, "Content-Type");
  if (ct) { const main = params(ct, p.p); if (main.includes("/")) p.type = main; }
  if (p.type.startsWith("multipart/") && p.p.boundary && depth < 30) {
    for (const chunk of splitMultipart(p.body, "--" + p.p.boundary)) p.kids.push(parseMime(chunk, depth + 1));
  }
  return p;
}

function findDelim(body: string, delim: string, from: number): number {
  for (;;) {
    const i = body.indexOf(delim, from);
    if (i < 0) return -1;
    if (i === 0 || body[i - 1] === "\n") return i;
    from = i + 1;
  }
}

function splitMultipart(body: string, delim: string): string[] {
  const res: string[] = [];
  let p = findDelim(body, delim, 0);
  while (p >= 0) {
    if (body.startsWith("--", p + delim.length)) break;
    const lineEnd = body.indexOf("\n", p);
    if (lineEnd < 0) break;
    const next = findDelim(body, delim, lineEnd + 1);
    let chunk = body.slice(lineEnd + 1, next < 0 ? body.length : next);
    chunk = chunk.replace(/\r?\n$/, "");
    res.push(chunk);
    p = next;
  }
  return res;
}

function partBin(p: Part): string {
  const cte = (H(p.headers, "Content-Transfer-Encoding") ?? "").trim().toLowerCase();
  if (cte === "base64") return b64bin(p.body);
  if (cte === "quoted-printable") return qp(p.body, false);
  return p.body;
}
const partText = (p: Part) => decode(partBin(p), p.p.charset);

interface Att { i: number; name: string; type: string; size: number; part: Part }
interface View { html: string | null; text: string | null; atts: Att[]; cids: Record<string, Part> }

function view(root: Part): View {
  const v: View = { html: null, text: null, atts: [], cids: {} };
  walk(root, v);
  if (v.html) {
    v.html = v.html.replace(/<meta\b[^>]*>/gi, ""); // no meta tags at all: stops auto-redirects and sneaky refresh tricks
    v.html = v.html.replace(/(src|background)\s*=\s*(["'])cid:([^"']+)\2/gi, (m, attr, _q, id) => {
      const part = v.cids[id.trim().toLowerCase()];
      if (!part) return m;
      const bin = partBin(part);
      if (bin.length > 5 * 1024 * 1024) return m;
      return attr + '="data:' + part.type + ";base64," + btoa(bin) + '"';
    });
  }
  return v;
}

function walk(p: Part, v: View) {
  if (p.type.startsWith("multipart/") && p.kids.length) { for (const k of p.kids) walk(k, v); return; }
  const dp: Record<string, string> = {};
  const disp = params(H(p.headers, "Content-Disposition") ?? "", dp);
  let fname: string | null = dp.filename ?? p.p.name ?? null;
  if (fname) fname = decodeHeader(fname);
  const attach = disp === "attachment";
  if (!attach && !fname) {
    if (p.type === "text/html" && v.html === null) { v.html = partText(p); return; }
    if (p.type === "text/plain" && v.text === null) { v.text = partText(p); return; }
    if (p.type === "text/plain" && v.html === null) { v.text += "\n\n" + partText(p); return; }
  }
  const cid = H(p.headers, "Content-ID");
  if (cid && p.type.startsWith("image/")) {
    v.cids[cid.trim().replace(/^<|>$/g, "").toLowerCase()] = p;
    if (!attach) return;
  }
  if (p.type === "message/rfc822" && !fname) fname = (decodeHeader(H(parseMime(p.body).headers, "Subject")) || "message") + ".eml";
  v.atts.push({ i: v.atts.length, name: (fname || "attachment").replace(/[\\/:*?"<>|\r\n]/g, "_"), type: p.type, size: partBin(p).length, part: p });
}

// Outgoing
function encWordOut(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const words: string[] = []; let cur = "";
  for (const ch of s) {
    cur += ch;
    if (utf8.encode(cur).length > 42) { words.push("=?UTF-8?B?" + btoa(u8str(cur)) + "?="); cur = ""; }
  }
  if (cur) words.push("=?UTF-8?B?" + btoa(u8str(cur)) + "?=");
  return words.join("\r\n ");
}
function fmtAddr(a: Addr): string {
  if (!a.name?.trim()) return "<" + a.email + ">";
  const n = /^[\x20-\x7e]*$/.test(a.name) ? '"' + a.name.replace(/[\\"]/g, "\\$&") + '"' : encWordOut(a.name);
  return n + " <" + a.email + ">";
}
function rfcDate(d = new Date()): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], mons = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]}, ${p(d.getUTCDate())} ${mons[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}
function buildMessage(from: Addr, to: Addr[], cc: Addr[], subject: string, text: string, inReplyTo: string, refs: string): string {
  const domain = from.email.split("@")[1] || "localhost";
  const lines = [
    "From: " + fmtAddr(from),
    ...(to.length ? ["To: " + to.map(fmtAddr).join(",\r\n ")] : []),
    ...(cc.length ? ["Cc: " + cc.map(fmtAddr).join(",\r\n ")] : []),
    "Subject: " + encWordOut(subject || ""),
    "Date: " + rfcDate(),
    "Message-ID: <" + crypto.randomUUID().replace(/-/g, "") + "@" + domain + ">",
    ...(inReplyTo.trim() ? ["In-Reply-To: " + inReplyTo.trim().replace(/[\r\n]/g, "")] : []),
    ...(refs.trim() ? ["References: " + refs.trim().replace(/[\r\n]/g, " ").slice(0, 2000)] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
  ];
  const b64 = btoa(u8str((text || "").replace(/\r?\n/g, "\r\n")));
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- SMTP
async function smtpSession(host: string, port: number, user: string, pass: string, fn?: (cmd: (c: string, code: number) => Promise<string>, raw: (s: string) => Promise<void>, expect: (code: number) => Promise<string>) => Promise<void>, oauth = false) {
  if (port !== 465) throw new HttpErr(400, host + " only accepts mail on port 587, which ChappyMail's server isn't allowed to use. Send this one from the provider's own app.");
  await assertPublicHost(host);
  const conn = await withTimeout(Deno.connectTls({ hostname: host, port }), 15000, "Couldn't reach " + host);
  let buf = "";
  const readLine = async () => {
    let i;
    while ((i = buf.indexOf("\n")) < 0) {
      const chunk = new Uint8Array(4096);
      const n = await withTimeout(conn.read(chunk), 60000, host + " stopped answering");
      if (n === null) throw new Error("Connection closed by " + host);
      buf += b2s(chunk.subarray(0, n));
    }
    const line = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1); return line;
  };
  const expect = async (code: number) => {
    let all = "", line;
    do { line = await readLine(); all += line + "\n"; } while (line.length > 3 && line[3] === "-");
    if (Math.floor(+line.slice(0, 3) / 100) !== Math.floor(code / 100)) throw new Error(decode(all.trim(), null));
    return all;
  };
  const raw = (s: string) => writeAll(conn, s2b(s));
  const cmd = async (c: string, code: number) => { await raw(c + "\r\n"); return expect(code); };
  try {
    await expect(220);
    await cmd("EHLO chappymail", 250);
    try { await cmd(oauth ? "AUTH XOAUTH2 " + xoauth(user, pass) : "AUTH PLAIN " + btoa(u8str("\0" + user + "\0" + pass)), 235); }
    catch (e) { throw new HttpErr(400, "Sending login failed: " + (e as Error).message); }
    if (fn) await fn(cmd, raw, expect);
    try { await cmd("QUIT", 221); } catch { /* ignore */ }
  } finally { try { conn.close(); } catch { /* closed */ } }
}

async function smtpSend(a: FullAcct, rcpts: string[], msg: string) {
  if (a.authErr) throw new Error(a.authErr);
  if (a.auth === "microsoft") return graphSend(a, rcpts, msg);
  await smtpSession(a.smtp_host, a.smtp_port, a.username, a.password, async (cmd, raw, expect) => {
    await cmd("MAIL FROM:<" + a.email + ">", 250);
    for (const r of rcpts) await cmd("RCPT TO:<" + r + ">", 250);
    await cmd("DATA", 354);
    const body = msg.replace(/\r\n$/, "").split("\r\n").map((l) => (l.startsWith(".") ? "." + l : l)).join("\r\n");
    await raw(body + "\r\n.\r\n");
    await expect(250);
  }, a.auth !== "password");
}

// Outlook's SMTP port is blocked here, so signed-in Microsoft accounts send through Microsoft Graph (HTTPS).
async function graphSend(a: FullAcct, rcpts: string[], msg: string) {
  const head = msg.split("\r\n\r\n")[0].toLowerCase();
  const bcc = rcpts.filter((r) => !head.includes(r.toLowerCase()));
  if (bcc.length) msg = "Bcc: " + bcc.join(", ") + "\r\n" + msg;
  const token = await a.token!(OAUTH.microsoft.sendScope);
  const r = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "text/plain" }, body: btoa(msg),
  });
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).error.message; } catch { /* not json */ } throw new Error("Microsoft said: " + m); }
}

// ---------------------------------------------------------------- Google / Microsoft sign-in (OAuth)
// The app's client ids and secrets are function secrets: GOOGLE_CLIENT_ID/_SECRET, MS_CLIENT_ID/_SECRET.
const REDIRECT = "https://mail.chappy.fish/";
type Provider = "google" | "microsoft";
const OAUTH = {
  google: {
    name: "Google", authUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token",
    env: "GOOGLE", scope: "openid email profile https://mail.google.com/", readScope: "https://mail.google.com/", sendScope: "https://mail.google.com/",
    extra: { access_type: "offline", prompt: "consent select_account" } as Record<string, string>,
    imap: "imap.gmail.com", smtp: "smtp.gmail.com", smtpPort: 465,
  },
  microsoft: {
    name: "Microsoft", authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    env: "MS", scope: "offline_access openid email profile https://outlook.office.com/IMAP.AccessAsUser.All https://graph.microsoft.com/Mail.Send",
    readScope: "offline_access https://outlook.office.com/IMAP.AccessAsUser.All", sendScope: "offline_access https://graph.microsoft.com/Mail.Send",
    extra: { prompt: "select_account" } as Record<string, string>,
    imap: "outlook.office365.com", smtp: "graph.microsoft.com", smtpPort: 443,
  },
};
const oauthReady = (p: Provider) => !!(OAUTH[p] && Deno.env.get(OAUTH[p].env + "_CLIENT_ID") && Deno.env.get(OAUTH[p].env + "_CLIENT_SECRET"));
const b64url = (b: Uint8Array) => btoa(b2s(b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", utf8.encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, utf8.encode(data))));
}
const pkce = (nonce: string) => sign("pkce|" + nonce);

async function tokenCall(p: Provider, params: Record<string, string>): Promise<any> {
  const c = OAUTH[p];
  const r = await fetch(c.tokenUrl, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: Deno.env.get(c.env + "_CLIENT_ID")!, client_secret: Deno.env.get(c.env + "_CLIENT_SECRET")!, ...params }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new HttpErr(400, c.name + " said: " + (j.error_description || j.error || r.statusText));
  return j;
}

async function oauthStart(uid: string, p: Provider, burner: boolean) {
  if (!oauthReady(p)) throw new HttpErr(400, "Sign-in with that provider isn't set up yet");
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const payload = b64url(utf8.encode(JSON.stringify({ u: uid, p, b: burner, n: nonce, e: Date.now() + 15 * 60_000 })));
  const state = payload + "." + await sign("state|" + payload);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(await pkce(nonce)))));
  const c = OAUTH[p];
  const q = new URLSearchParams({ client_id: Deno.env.get(c.env + "_CLIENT_ID")!, redirect_uri: REDIRECT, response_type: "code", scope: c.scope,
    state, code_challenge: challenge, code_challenge_method: "S256", ...c.extra });
  return { url: c.authUrl + "?" + q };
}

async function oauthFinish(admin: SupabaseClient, uid: string, accts: Omit<FullAcct, "password">[], code: string, state: string) {
  const bad = () => new HttpErr(400, "That sign-in link isn't valid. Try again.");
  const [payload, sig] = state.split(".");
  if (!payload || !sig || sig !== await sign("state|" + payload)) throw bad();
  let s: any;
  try { s = JSON.parse(strictUtf8.decode(s2b(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))))); } catch { throw bad(); }
  if (s.u !== uid) throw new HttpErr(403, "That sign-in was started by a different login");
  if (Date.now() > s.e) throw new HttpErr(400, "That sign-in took too long. Try again.");
  const p = s.p as Provider, c = OAUTH[p];
  if (!c) throw bad();
  const t = await tokenCall(p, { grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: await pkce(s.n),
    ...(p === "microsoft" ? { scope: c.readScope + " openid email profile" } : {}) });
  if (!t.refresh_token) throw new HttpErr(400, c.name + " didn't give ChappyMail lasting access. Try again.");
  const id = claimsOf(t.id_token || "");
  const email = String(id.email || id.preferred_username || "").trim().toLowerCase();
  if (!ADDR_OK.test(email)) throw new HttpErr(400, c.name + " didn't say which email address this is");
  try { (await Imap.open(c.imap, 993, email, t.access_token, true)).close(); }
  catch (e) { throw new HttpErr(400, "Signed in, but reading mail failed: " + (e as Error).message); }
  const old = accts.find((x) => x.email.toLowerCase() === email);
  if (!old && accts.length >= 20) throw new HttpErr(400, "That's a lot of accounts. Remove one first.");
  const { data: sid, error: se } = await admin.rpc("mail_set_secret", { p_id: old?.secret_id ?? null, p_value: t.refresh_token });
  if (se) throw se;
  const row = { user_id: uid, email, name: old?.name || String(id.name || "").slice(0, 80), imap_host: c.imap, imap_port: 993, smtp_host: c.smtp, smtp_port: c.smtpPort,
    username: email, secret_id: sid, auth: p, burner: old ? old.burner : s.b === true,
    color: old?.color ?? (COLORS.find((x) => !accts.some((y) => y.color === x)) ?? COLORS[accts.length % COLORS.length]) };
  const res = old ? await admin.from("mail_accounts").update(row).eq("id", old.id).eq("user_id", uid) : await admin.from("mail_accounts").insert(row);
  if (res.error) throw res.error;
  return { ok: true, email };
}

// ---------------------------------------------------------------- accounts
interface FullAcct { id: string; burner: boolean; nickname: string; auth: string; authErr?: string; token?: (scope: string) => Promise<string>; email: string; name: string; imap_host: string; imap_port: number; smtp_host: string; smtp_port: number; username: string; secret_id: string; color: string; password: string }

async function loadAccounts(admin: SupabaseClient, uid: string): Promise<Omit<FullAcct, "password">[]> {
  const { data, error } = await admin.from("mail_accounts").select("id,email,name,imap_host,imap_port,smtp_host,smtp_port,username,secret_id,color,burner,auth,nickname").eq("user_id", uid).order("created_at");
  if (error) throw error;
  return data ?? [];
}

async function withSecret(admin: SupabaseClient, a: Omit<FullAcct, "password">): Promise<FullAcct> {
  const { data, error } = await admin.rpc("mail_get_secret", { p_id: a.secret_id });
  if (error) throw error;
  if (a.auth !== "google" && a.auth !== "microsoft") return { ...a, password: data as string };
  // Signed-in accounts: the vault holds a refresh token; trade it for a short-lived access token.
  const p = a.auth as Provider;
  let refresh = data as string;
  const token = async (scope: string) => {
    const t = await tokenCall(p, { grant_type: "refresh_token", refresh_token: refresh, scope });
    if (t.refresh_token && t.refresh_token !== refresh) {
      refresh = t.refresh_token;
      await admin.rpc("mail_set_secret", { p_id: a.secret_id, p_value: refresh });
    }
    return t.access_token as string;
  };
  try { return { ...a, token, password: await token(OAUTH[p].readScope) }; }
  catch (e) { return { ...a, token, password: "", authErr: OAUTH[p].name + " sign-in for " + a.email + " stopped working. Sign in again in Settings. (" + (e as Error).message + ")" }; }
}

async function useImap<T>(a: FullAcct, f: (m: Imap) => Promise<T>): Promise<T> {
  if (a.authErr) throw new ImapErr(a.authErr, true);
  const m = await Imap.open(a.imap_host, a.imap_port, a.username, a.password, a.auth !== "password");
  try { return await f(m); }
  finally { m.run("LOGOUT").catch(() => {}).finally(() => m.close()); }
}

async function special(m: Imap, kind: string): Promise<string | null> {
  if (kind === "inbox") return "INBOX";
  const fl = await m.listFolders();
  let f = fl.find((x) => x.special === kind && !x.noSelect);
  if (!f && kind === "archive") {
    f = fl.find((x) => x.special === "all" && !x.noSelect);
    if (!f) {
      try { await m.run("CREATE", '"Archive"'); } catch (e) { if ((e as ImapErr).fatal) throw e; }
      await m.listFolders(true);
      return "Archive";
    }
  }
  return f ? f.raw : null;
}

async function resolve(m: Imap, folder: string): Promise<string> {
  if (folder?.startsWith("@")) {
    const r = await special(m, folder.slice(1));
    if (!r) throw new HttpErr(404, "No " + folder.slice(1) + " folder");
    return r;
  }
  if (!folder) throw new HttpErr(400, "No folder");
  return folder;
}

// ---------------------------------------------------------------- listing
const LIST_ITEMS = "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT CONTENT-TYPE LIST-UNSUBSCRIBE)])";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function internalDate(o: Node | undefined): number {
  const m = /(\d+)-(\w+)-(\d+) (\d+):(\d+):(\d+) ([+-])(\d\d)(\d\d)/.exec(String(o ?? "").trim());
  if (!m) return 0;
  const off = (+m[8] * 60 + +m[9]) * (m[7] === "-" ? -1 : 1);
  return Date.UTC(+m[3], Math.max(0, MONTHS.indexOf(m[2].toLowerCase())), +m[1], +m[4], +m[5], +m[6]) - off * 60000;
}
const flagsOf = (f: Record<string, Node>) => (Array.isArray(f.FLAGS) ? f.FLAGS : []).filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase());

function item(a: FullAcct, folder: string, f: Record<string, Node>) {
  const h = parseHeaders(typeof f["BODY["] === "string" ? f["BODY["] as string : "");
  const fl = flagsOf(f);
  const ts = internalDate(f.INTERNALDATE);
  return {
    acct: a.id, folder, uid: +(f.UID as string),
    from: addrs(H(h, "From"))[0] ?? null, to: addrs(H(h, "To")),
    subject: decodeHeader(H(h, "Subject")),
    date: new Date(ts).toISOString(), ts,
    seen: fl.includes("\\seen"), flagged: fl.includes("\\flagged"),
    attach: (H(h, "Content-Type") ?? "").toLowerCase().startsWith("multipart/mixed"),
  };
}

async function listFolder(a: FullAcct, m: Imap, folder: string, page: number, q: string, size: number) {
  await m.select(folder);
  if (!m.exists) return [];
  let rows;
  if (!q.trim()) {
    const hi = m.exists - page * size, lo = Math.max(1, hi - size + 1);
    if (hi < 1) return [];
    rows = await m.fetch(false, lo + ":" + hi, LIST_ITEMS);
  } else {
    const lit = utf8.encode(q.trim());
    const uids = m.gmail ? await m.search("X-GM-RAW", lit) : await m.search("TEXT", lit);
    const pick = uids.sort((x, y) => y - x).slice(page * size, page * size + size);
    if (!pick.length) return [];
    rows = await m.fetch(true, pick.join(","), LIST_ITEMS);
  }
  return rows.map((r) => item(a, folder, r));
}

function unsubInfo(lu: string | null, lup: string | null) {
  if (!lu?.trim()) return null;
  const urls = [...lu.matchAll(/<([^>]+)>/g)].map((x) => x[1].replace(/\s/g, ""));
  const https = urls.find((u) => /^https:\/\//i.test(u)), http = urls.find((u) => /^http:\/\//i.test(u)), mailto = urls.find((u) => /^mailto:/i.test(u));
  if (https && /one-click/i.test(lup ?? "")) return { kind: "oneclick", url: https };
  if (https || http) return { kind: "link", url: (https || http)! };
  if (mailto) return { kind: "mailto", url: mailto };
  return null;
}

async function rawMessage(m: Imap, folder: string, uid: number): Promise<string> {
  await m.ensure(folder);
  const r = await m.fetch(true, String(uid), "(UID BODY.PEEK[])");
  if (!r.length) throw new HttpErr(404, "That message is gone (moved or deleted)");
  return typeof r[0]["BODY["] === "string" ? r[0]["BODY["] as string : "";
}

// ---------------------------------------------------------------- actions
async function apply(m: Imap, folder: string, uids: number[], action: string) {
  if (!uids.length) return;
  await m.ensure(folder);
  const target = async (k: string) => { const t = await special(m, k); if (!t) throw new HttpErr(400, "This account has no " + k + " folder"); await m.ensure(folder); return t; };
  switch (action) {
    case "read": return m.store(uids, "+FLAGS.SILENT", "\\Seen");
    case "unread": return m.store(uids, "-FLAGS.SILENT", "\\Seen");
    case "star": return m.store(uids, "+FLAGS.SILENT", "\\Flagged");
    case "unstar": return m.store(uids, "-FLAGS.SILENT", "\\Flagged");
    case "archive": { const t = await target("archive"); if (t !== folder) await m.move(uids, t); return; }
    case "inbox": {
      if (folder === "INBOX") return;
      // Gmail's All Mail (its archive): copying adds the Inbox label back; moving out of All Mail would trash it.
      if (m.gmail && folder === await special(m, "all")) { for (const s of Imap.sets(uids)) await m.run("UID", "COPY", s, '"INBOX"'); return; }
      return m.move(uids, "INBOX");
    }
    case "spam": { const t = await target("junk"); if (t !== folder) await m.move(uids, t); return; }
    case "delete": { const t = await target("trash"); if (t === folder) await m.destroy(uids); else await m.move(uids, t); return; }
  }
  throw new HttpErr(400, "Unknown action");
}

async function fromSender(m: Imap, email: string): Promise<number[]> {
  await m.select("INBOX");
  const uids = await m.search("FROM", quote(email));
  const exact: number[] = [];
  for (const s of Imap.sets(uids))
    for (const r of await m.fetch(true, s, "(UID BODY.PEEK[HEADER.FIELDS (FROM)])")) {
      const f = addrs(H(parseHeaders(typeof r["BODY["] === "string" ? r["BODY["] as string : ""), "From"))[0];
      if (f && f.email.toLowerCase() === email.toLowerCase()) exact.push(+(r.UID as string));
    }
  return exact;
}

function publicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return !(a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127));
  }
  if (h.includes(":")) return false; // no raw IPv6 targets
  return true;
}


// Is this IP address one that only exists inside a private network?
function privateIp(ip: string): boolean {
  const s = ip.toLowerCase();
  if (s.includes(":")) {
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (m) return privateIp(m[1]);
    return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith("ff");
  }
  const v = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (!v) return true;
  const [a, b] = [+v[1], +v[2]];
  return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

// Only real, public internet names, and only if they really point at public addresses (names are looked up
// here, so a name that secretly points at 127.0.0.1 or 10.x.x.x is refused too).
const hostOk = new Map<string, number>();
async function assertPublicHost(host: string): Promise<void> {
  const h = host.trim().toLowerCase();
  if (hostOk.get(h) && hostOk.get(h)! > Date.now()) return;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) || /^[\d.]+$/.test(h) || !publicHost(h) || !/[a-z]/.test(h.split(".").pop()!)) {
    throw new HttpErr(400, "That server name isn't allowed. Use the provider's normal mail server name.");
  }
  let ips: string[] = [];
  try {
    const [a, aaaa] = await Promise.all([Deno.resolveDns(h, "A").catch(() => [] as string[]), Deno.resolveDns(h, "AAAA").catch(() => [] as string[])]);
    ips = [...a, ...aaaa];
  } catch { ips = []; }
  if (ips.some(privateIp)) throw new HttpErr(400, "That server name points at a private address, so it isn't allowed.");
  hostOk.set(h, Date.now() + 5 * 60_000);
}

// Per-user speed limits, so a stolen login can't flood the server or spam from your accounts. (Counted per server
// instance, so it's a safety net rather than an exact meter.)
const hits = new Map<string, number[]>();
function throttle(uid: string, bucket: string, max: number, perMs: number) {
  const k = uid + "|" + bucket, now = Date.now();
  const list = (hits.get(k) ?? []).filter((t) => now - t < perMs);
  if (list.length >= max) throw new HttpErr(429, "Slow down a little. Try again in a minute.");
  list.push(now);
  hits.set(k, list);
  if (hits.size > 2000) for (const [key, v] of hits) if (!v.length || now - v[v.length - 1] > 3_600_000) hits.delete(key);
}
const ADDR_OK = /^[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+$/;

// ---------------------------------------------------------------- routes
async function route(b: any, uid: string, admin: SupabaseClient): Promise<unknown> {
  const accts = await loadAccounts(admin, uid);
  const one = async (id: string) => {
    const a = accts.find((x) => x.id === id);
    if (!a) throw new HttpErr(404, "That account isn't set up");
    return withSecret(admin, a);
  };
  const many = async (spec: string) => Promise.all((spec && spec !== "all" ? accts.filter((x) => x.id === spec) : accts).map((a) => withSecret(admin, a)));
  const str = (k: string) => (typeof b[k] === "string" ? b[k] : b[k] == null ? "" : String(b[k]));

  switch (b.op) {
    case "accounts":
      return accts.map(({ secret_id: _s, ...a }) => ({ ...a, user: a.username, imapHost: a.imap_host, imapPort: a.imap_port, smtpHost: a.smtp_host, smtpPort: a.smtp_port }));

    case "oauth/providers":
      return (["google", "microsoft"] as Provider[]).filter(oauthReady);

    case "oauth/start":
      return oauthStart(uid, str("provider") as Provider, b.burner === true);

    case "oauth/finish":
      return oauthFinish(admin, uid, accts, str("code"), str("state"));

    case "accounts/save": {
      throttle(uid, "save", 10, 3_600_000);
      const email = str("email").trim(), pass = str("password").replace(/\s/g, "");
      const imapHost = str("imapHost").trim(), smtpHost = str("smtpHost").trim();
      const imapPort = +str("imapPort") || 993, smtpPort = +str("smtpPort") || 465;
      const user = str("user").trim() || email;
      if (!ADDR_OK.test(email)) throw new HttpErr(400, "That email address doesn't look right");
      if (!imapHost || !smtpHost) throw new HttpErr(400, "Fill in the server names");
      if (!pass) throw new HttpErr(400, "Enter the app password");
      if (accts.length >= 20) throw new HttpErr(400, "That's a lot of accounts. Remove one first.");
      try { (await Imap.open(imapHost, imapPort, user, pass)).close(); }
      catch (e) { throw new HttpErr(400, "Reading mail failed (" + imapHost + "): " + (e as Error).message); }
      // Port 587 is blocked here, so such accounts are saved read-only (sending explains why it can't).
      if (smtpPort === 465) {
        try { await smtpSession(smtpHost, smtpPort, user, pass); }
        catch (e) { throw new HttpErr(400, "Sending mail failed (" + smtpHost + "): " + (e as Error).message); }
      }
      const old = accts.find((x) => x.id === str("id"));
      const { data: sid, error: se } = await admin.rpc("mail_set_secret", { p_id: old?.secret_id ?? null, p_value: pass });
      if (se) throw se;
      const row = { user_id: uid, email, name: str("name").trim().slice(0, 80), imap_host: imapHost, imap_port: imapPort, smtp_host: smtpHost, smtp_port: smtpPort, username: user, secret_id: sid, auth: "password", burner: b.burner === true || b.burner === "true",
        color: old?.color ?? (COLORS.find((c) => !accts.some((x) => x.color === c)) ?? COLORS[accts.length % COLORS.length]) };
      const res = old ? await admin.from("mail_accounts").update(row).eq("id", old.id).eq("user_id", uid) : await admin.from("mail_accounts").insert(row);
      if (res.error) throw res.error;
      return { ok: true };
    }

    case "username": {
      const { data } = await admin.from("mail_usernames").select("username").eq("user_id", uid).maybeSingle();
      return { username: data?.username ?? "" };
    }

    case "username/set": {
      throttle(uid, "uname", 10, 3_600_000);
      const u = str("username").trim().toLowerCase();
      if (!/^[a-z0-9_.-]{3,30}$/.test(u)) throw new HttpErr(400, "Use 3 to 30 letters, numbers, dots, dashes or underscores.");
      const { error } = await admin.from("mail_usernames").upsert({ user_id: uid, username: u });
      if (error) throw new HttpErr(400, /duplicate|unique/i.test(error.message) ? "That username is taken." : "Couldn't save that username.");
      return { ok: true, username: u };
    }

    case "logos": {
      // Company logos for the message list, fetched here so the app can look at their shape (Google's icon
      // service doesn't let web pages read the pixels). Returns site -> data URL, or null when there is no logo.
      const sites = (Array.isArray(b.sites) ? b.sites : []).filter((s: unknown) => typeof s === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)).slice(0, 40) as string[];
      const out: Record<string, string | null> = {};
      await Promise.all(sites.map(async (s) => {
        try {
          const r = await fetch("https://www.google.com/s2/favicons?sz=64&domain=" + encodeURIComponent(s), { signal: AbortSignal.timeout(5000) });
          const type = r.headers.get("content-type") ?? "";
          if (!r.ok || !/^image\//.test(type)) { out[s] = null; return; }
          const bytes = new Uint8Array(await r.arrayBuffer());
          if (bytes.length > 60_000) { out[s] = null; return; }
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          out[s] = "data:" + type.split(";")[0] + ";base64," + btoa(bin);
        } catch { out[s] = null; }
      }));
      return out;
    }

    case "accounts/nickname": {
      const a = accts.find((x) => x.id === str("id"));
      if (!a) throw new HttpErr(404, "That account isn't set up");
      const nickname = str("nickname").replace(/\s+/g, " ").trim().slice(0, 40);
      const { error } = await admin.from("mail_accounts").update({ nickname }).eq("id", a.id).eq("user_id", uid);
      if (error) throw error;
      return { ok: true, nickname };
    }

    case "accounts/burner": {
      const a = accts.find((x) => x.id === str("id"));
      if (!a) throw new HttpErr(404, "That account isn't set up");
      const { error } = await admin.from("mail_accounts").update({ burner: b.burner === true }).eq("id", a.id).eq("user_id", uid);
      if (error) throw error;
      return { ok: true };
    }

    case "accounts/delete": {
      const a = accts.find((x) => x.id === str("id"));
      if (!a) return { ok: true };
      const { error } = await admin.from("mail_accounts").delete().eq("id", a.id).eq("user_id", uid);
      if (error) throw error;
      await admin.rpc("mail_delete_secret", { p_id: a.secret_id });
      return { ok: true };
    }

    case "folders": {
      const a = await one(str("acct"));
      return useImap(a, async (m) => {
        const order = ["inbox", "flagged", "drafts", "sent", "archive", "all", "junk", "trash"];
        return (await m.listFolders()).filter((f) => !f.noSelect)
          .sort((x, y) => ((x.special ? order.indexOf(x.special) : 99) - (y.special ? order.indexOf(y.special) : 99)) || x.name.localeCompare(y.name))
          .map((f) => ({ raw: f.raw, name: f.name, special: f.special }));
      });
    }

    case "messages": {
      const list = await many(str("acct"));
      const size = list.length > 1 ? 30 : 50, page = Math.max(0, +str("page") || 0);
      const items: ReturnType<typeof item>[] = [], errors: unknown[] = [];
      await Promise.all(list.map(async (a) => {
        try { items.push(...await useImap(a, async (m) => {
          const fold = str("folder") || "@inbox", raw = await resolve(m, fold);
          // Gmail's archive is "All Mail", which also holds the inbox and sent mail: show only what was archived.
          const q = fold === "@archive" && m.gmail ? ("-in:inbox -in:sent -in:drafts -in:chats " + str("q")) : str("q");
          return listFolder(a, m, raw, page, q, size);
        })); }
        catch (e) { errors.push({ acct: a.id, email: a.email, error: (e as Error).message }); }
      }));
      items.sort((x, y) => y.ts - x.ts);
      return { items, errors, more: items.length >= size };
    }

    case "message": {
      const a = await one(str("acct"));
      const uidN = +str("uid");
      return useImap(a, async (m) => {
        const folder = await resolve(m, str("folder"));
        // One round trip for the body and its flags. "peek" (used when the app gets a message ready ahead of
        // a click) leaves it unread; otherwise it's marked read while the message is being parsed.
        await m.ensure(folder);
        const fr = await m.fetch(true, String(uidN), "(UID FLAGS BODY.PEEK[])");
        if (!fr.length) throw new HttpErr(404, "That message is gone (moved or deleted)");
        const raw = typeof fr[0]["BODY["] === "string" ? fr[0]["BODY["] as string : "";
        const fl = flagsOf(fr[0]);
        const marking = b.peek === true || fl.includes("\\seen") ? null : m.store([uidN], "+FLAGS.SILENT", "\\Seen");
        const root = parseMime(raw);
        const v = view(root);
        const hh = root.headers;
        if (marking) await marking;
        return {
          acct: a.id, folder, uid: uidN,
          from: addrs(H(hh, "From"))[0] ?? null, replyTo: addrs(H(hh, "Reply-To")), to: addrs(H(hh, "To")), cc: addrs(H(hh, "Cc")),
          subject: decodeHeader(H(hh, "Subject")), messageId: (H(hh, "Message-ID") ?? "").trim(), references: (H(hh, "References") ?? "").trim(),
          html: v.html, text: v.text, flagged: fl.includes("\\flagged"),
          attachments: v.atts.map((x) => ({ i: x.i, name: x.name, type: x.type, size: x.size })),
          unsub: unsubInfo(H(hh, "List-Unsubscribe"), H(hh, "List-Unsubscribe-Post")),
        };
      });
    }

    case "attachment": {
      const a = await one(str("acct"));
      return useImap(a, async (m) => {
        const v = view(parseMime(await rawMessage(m, await resolve(m, str("folder")), +str("uid"))));
        const att = v.atts[+str("i")];
        if (!att) throw new HttpErr(404, "No such attachment");
        return { name: att.name, b64: btoa(partBin(att.part)) };
      });
    }

    case "action": {
      const items = Array.isArray(b.items) ? b.items : [];
      const groups = new Map<string, number[]>();
      for (const it of items) {
        const k = String(it.acct) + "\n" + String(it.folder);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(+it.uid);
      }
      for (const [k, uids] of groups) {
        const [acct, folder] = k.split("\n");
        const a = await one(acct);
        await useImap(a, async (m) => apply(m, await resolve(m, folder), uids.filter((x) => x > 0), str("action")));
      }
      return { ok: true };
    }

    case "send": {
      throttle(uid, "send", 40, 3_600_000);
      const a = await one(str("acct"));
      const to = addrs(str("to")), cc = addrs(str("cc")), bcc = addrs(str("bcc"));
      if (!to.length && !cc.length && !bcc.length) throw new HttpErr(400, "Add someone to send it to");
      for (const x of [...to, ...cc, ...bcc]) if (!ADDR_OK.test(x.email)) throw new HttpErr(400, '"' + x.email + "\" isn't a valid address");
      const msg = buildMessage({ name: a.name, email: a.email }, to, cc, str("subject"), str("text"), str("inReplyTo"), str("references"));
      try { await smtpSend(a, [...new Set([...to, ...cc, ...bcc].map((x) => x.email))], msg); }
      catch (e) { throw new HttpErr(502, "Couldn't send: " + (e as Error).message); }
      const autoSaves = /gmail|office365|outlook|graph\.microsoft/i.test(a.smtp_host);
      const replyUid = +str("replyUid");
      if (!autoSaves || replyUid) {
        await useImap(a, async (m) => {
          if (!autoSaves) { const sent = await special(m, "sent"); if (sent) await m.run("APPEND", quote(sent) as string, "(\\Seen)", s2b(msg)); }
          if (replyUid) { await m.ensure(await resolve(m, str("replyFolder"))); await m.store([replyUid], "+FLAGS.SILENT", "\\Answered"); }
        }).catch((e) => console.error("after-send", e));
      }
      return { ok: true };
    }

    case "senders": {
      const list = await many(str("acct"));
      const scan = Math.max(100, Math.min(2000, +str("scan") || 1000));
      const groups = new Map<string, any>(); const errors: unknown[] = [];
      await Promise.all(list.map(async (a) => {
        try {
          const rows = await useImap(a, async (m) => {
            await m.select("INBOX");
            if (!m.exists) return [];
            return m.fetch(false, Math.max(1, m.exists - scan + 1) + ":" + m.exists, "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST)])");
          });
          for (const r of rows) {
            const h = parseHeaders(typeof r["BODY["] === "string" ? r["BODY["] as string : "");
            const from = addrs(H(h, "From"))[0];
            if (!from) continue;
            const ts = internalDate(r.INTERNALDATE), seen = flagsOf(r).includes("\\seen");
            const key = a.id + "\n" + from.email.toLowerCase();
            let g = groups.get(key);
            if (!g) groups.set(key, g = { acct: a.id, email: from.email.toLowerCase(), name: from.name, count: 0, unread: 0, last: 0, unsub: null, unsubTs: 0 });
            g.count++; if (!seen) g.unread++;
            if (ts > g.last) { g.last = ts; if (from.name) g.name = from.name; }
            const un = unsubInfo(H(h, "List-Unsubscribe"), H(h, "List-Unsubscribe-Post"));
            if (un && ts >= g.unsubTs) { g.unsub = { ...un, uid: +(r.UID as string) }; g.unsubTs = ts; }
          }
        } catch (e) { errors.push({ acct: a.id, email: a.email, error: (e as Error).message }); }
      }));
      const senders = [...groups.values()].sort((x, y) => y.count - x.count || y.last - x.last).slice(0, 400).map(({ unsubTs: _u, ...g }) => g);
      return { senders, errors, scanned: scan };
    }

    case "sender-action": {
      const a = await one(str("acct"));
      const action = str("action");
      if (!["archive", "delete", "read", "spam"].includes(action)) throw new HttpErr(400, "Unknown action");
      const count = await useImap(a, async (m) => { const uids = await fromSender(m, str("email").trim()); await apply(m, "INBOX", uids, action); return uids.length; });
      return { ok: true, count };
    }

    case "unsubscribe": {
      const a = await one(str("acct"));
      const info = await useImap(a, async (m) => {
        await m.ensure(await resolve(m, str("folder") || "INBOX"));
        const r = await m.fetch(true, String(+str("uid")), "(UID BODY.PEEK[HEADER.FIELDS (LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST)])");
        if (!r.length) throw new HttpErr(404, "That message is gone");
        const h = parseHeaders(typeof r[0]["BODY["] === "string" ? r[0]["BODY["] as string : "");
        return unsubInfo(H(h, "List-Unsubscribe"), H(h, "List-Unsubscribe-Post"));
      });
      if (!info) throw new HttpErr(400, "This sender doesn't offer an unsubscribe option");
      if (info.kind === "oneclick") {
        const u = new URL(info.url);
        if (u.protocol !== "https:" || !publicHost(u.hostname)) throw new HttpErr(400, "Refusing that unsubscribe address");
        try { await assertPublicHost(u.hostname); } catch { throw new HttpErr(400, "Refusing that unsubscribe address"); }
        const r = await fetch(u, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "ChappyMail" },
          body: "List-Unsubscribe=One-Click", signal: AbortSignal.timeout(15000) });
        if (r.status >= 400) throw new HttpErr(502, "The sender's unsubscribe server said no (" + r.status + ")");
        await r.body?.cancel();
        return { done: true, kind: info.kind };
      }
      if (info.kind === "mailto") {
        const mu = /^mailto:([^?]+)(\?(.*))?$/i.exec(info.url);
        if (!mu) throw new HttpErr(400, "Odd unsubscribe address");
        const to = decodeURIComponent(mu[1]);
        let subject = "unsubscribe", text = "unsubscribe";
        for (const kv of (mu[3] ?? "").split("&")) {
          const e = kv.indexOf("="); if (e < 0) continue;
          const k = kv.slice(0, e).toLowerCase(), val = decodeURIComponent(kv.slice(e + 1).replace(/\+/g, " "));
          if (k === "subject") subject = val; else if (k === "body") text = val;
        }
        if (!ADDR_OK.test(to)) throw new HttpErr(400, "Odd unsubscribe address");
        if (str("confirm") !== "1") return { done: false, kind: "mailto", to };
        await smtpSend(a, [to], buildMessage({ name: a.name, email: a.email }, [{ name: "", email: to }], [], subject, text, "", ""));
        return { done: true, kind: "mailto" };
      }
      return { done: false, kind: info.kind, url: info.url };
    }
  }
  throw new HttpErr(400, "Unknown action");
}

function claimsOf(jwt: string): Record<string, unknown> {
  try {
    let b = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    return JSON.parse(atob(b));
  } catch { return {}; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin") ?? "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  const url = Deno.env.get("SUPABASE_URL")!;
  const userDb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // Username sign-in (before anyone is signed in). The username is looked up here so the email never reaches the
  // browser, and a wrong username gives the exact same answer as a wrong password.
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  if (body?.op === "login") {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";
    const uname = String(body.username ?? "").trim().toLowerCase().slice(0, 60);
    const pw = String(body.password ?? "").slice(0, 200);
    const bad = () => json({ error: "Wrong username or password." }, 401);
    try { throttle(ip, "login", 15, 15 * 60_000); throttle("u:" + uname, "login", 8, 15 * 60_000); }
    catch { return json({ error: "Too many tries. Wait a few minutes and try again." }, 429); }
    const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
    let email = "nobody@invalid.example";
    if (/^[a-z0-9_.-]{3,30}$/.test(uname)) {
      const { data: row } = await admin.from("mail_usernames").select("user_id").eq("username", uname).maybeSingle();
      if (row) { const { data: u } = await admin.auth.admin.getUserById(row.user_id); if (u?.user?.email) email = u.user.email; }
    }
    const { data: s, error: se } = await anon.auth.signInWithPassword({ email, password: pw });
    if (se || !s?.session || email === "nobody@invalid.example") return bad();
    return json({ access_token: s.session.access_token, refresh_token: s.session.refresh_token });
  }

  const { data: { user }, error: ue } = await userDb.auth.getUser(jwt);
  if (ue || !user) return json({ error: "Please sign in" }, 401);

  // Cheapest check first: only people on the allowlist get any further.
  const { data: allowed } = await admin.from("mail_allowed").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!allowed) return json({ error: "This account isn't allowed to use ChappyMail." }, 403);

  // 2-step sign-in is required. No verified authenticator app = no access, and a session without the code = no access.
  const { data: f } = await admin.auth.admin.mfa.listFactors({ userId: user.id });
  const enrolled = (f?.factors ?? []).some((x: any) => x.status === "verified");
  if (!enrolled) return json({ error: "mfa_setup_required" }, 403);
  if (claimsOf(jwt).aal !== "aal2") return json({ error: "mfa_required" }, 403);

  try { throttle(user.id, "all", 240, 60_000); } catch (e) { return json({ error: (e as Error).message }, 429); }

  try {
    return json(await route(body ?? {}, user.id, admin));
  } catch (e) {
    if (e instanceof HttpErr) return json({ error: e.message }, e.code);
    if (e instanceof ImapErr) return json({ error: e.message }, 502);
    console.error(e);
    return json({ error: (e as Error)?.message || "Server error" }, 500);
  }
});
