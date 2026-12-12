// Party line API: sign-in for two people, letters, voice messages.
// Runs as a Cloudflare Pages Function. Bindings: DB (D1), AUDIO (R2).
// Secrets: USER_A_NAME, USER_A_PASS, USER_B_NAME, USER_B_PASS, SESSION_SECRET.

const enc = new TextEncoder();
const COOKIE = "pl_session";
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const MAX_LETTER_CHARS = 4000;
const MAX_FAILS = 10;           // failed sign-ins per address ...
const FAIL_WINDOW_MS = 15 * 60 * 1000; // ... per 15 minutes

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

function b64u(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// Compare two strings without leaking where they differ.
async function safeEqual(a, b) {
  return bytesEqual(await sha256(String(a)), await sha256(String(b)));
}

async function sign(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function people(env) {
  return [
    { uid: "a", name: env.USER_A_NAME, pass: env.USER_A_PASS },
    { uid: "b", name: env.USER_B_NAME, pass: env.USER_B_PASS },
  ].filter((p) => p.name && p.pass);
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

async function makeToken(env, uid) {
  const payload = b64u(enc.encode(JSON.stringify({ u: uid, exp: Date.now() + SESSION_SECONDS * 1000 })));
  return payload + "." + (await sign(env.SESSION_SECRET, payload));
}

async function sessionUser(request, env) {
  if (!env.SESSION_SECRET) return null;
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  if (!(await safeEqual(sig, await sign(env.SESSION_SECRET, payload)))) return null;
  try {
    const b = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const data = JSON.parse(b);
    if (!data.exp || data.exp < Date.now()) return null;
    return people(env).find((p) => p.uid === data.u) || null;
  } catch {
    return null;
  }
}

const cookieHeader = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

function baseType(ct) {
  return String(ct || "").split(";")[0].trim().toLowerCase();
}
const audioTypeOk = (t) => t.startsWith("audio/") || t === "video/webm" || t === "video/mp4";

async function login(request, env) {
  if (!env.SESSION_SECRET || people(env).length === 0) return json({ error: "The line is not set up yet." }, 503);
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const since = Date.now() - FAIL_WINDOW_MS;
  await env.DB.prepare("DELETE FROM attempts WHERE ts < ?").bind(since).run();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM attempts WHERE ip = ? AND ts >= ?").bind(ip, since).first();
  if (row && row.n >= MAX_FAILS) return json({ error: "Too many tries." }, 429);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
  const name = String((body && body.name) || "").trim().toLowerCase();
  const password = String((body && body.password) || "");

  let match = null;
  for (const p of people(env)) {
    const nameOk = await safeEqual(name, p.name.toLowerCase());
    const passOk = await safeEqual(password, p.pass);
    if (nameOk && passOk) match = p;
  }
  if (!match) {
    await env.DB.prepare("INSERT INTO attempts (ip, ts) VALUES (?, ?)").bind(ip, Date.now()).run();
    await new Promise((r) => setTimeout(r, 400));
    return json({ error: "No match." }, 401);
  }
  await env.DB.prepare("DELETE FROM attempts WHERE ip = ?").bind(ip).run();
  const token = await makeToken(env, match.uid);
  return json(
    { uid: match.uid, name: match.name, people: people(env).map((p) => ({ uid: p.uid, name: p.name })) },
    200,
    { "Set-Cookie": cookieHeader(token, SESSION_SECONDS) }
  );
}

async function listLetters(url, env) {
  const after = parseInt(url.searchParams.get("after") || "0", 10) || 0;
  const q = after
    ? env.DB.prepare("SELECT id, uid, body, ts FROM letters WHERE id > ? ORDER BY id ASC LIMIT 200").bind(after)
    : env.DB.prepare("SELECT id, uid, body, ts FROM (SELECT id, uid, body, ts FROM letters ORDER BY id DESC LIMIT 200) ORDER BY id ASC");
  const { results } = await q.all();
  return json({ letters: results || [] });
}

async function addLetter(request, env, me) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request." }, 400); }
  const text = String((body && body.text) || "").trim();
  if (!text) return json({ error: "Write something first." }, 400);
  if (text.length > MAX_LETTER_CHARS) return json({ error: "That letter is too long." }, 413);
  const res = await env.DB.prepare("INSERT INTO letters (uid, body, ts) VALUES (?, ?, ?)").bind(me.uid, text, Date.now()).run();
  return json({ ok: true, id: res && res.meta ? res.meta.last_row_id : null }, 201);
}

async function listTakes(env) {
  const { results } = await env.DB.prepare("SELECT uid, num, label, listed, ts FROM takes ORDER BY num ASC, ts ASC").all();
  return json({ takes: results || [] });
}

async function putTake(request, env, me, num) {
  const type = baseType(request.headers.get("Content-Type"));
  if (!audioTypeOk(type)) return json({ error: "That file is not audio." }, 415);
  const declared = parseInt(request.headers.get("Content-Length") || "0", 10);
  if (declared > MAX_AUDIO_BYTES) return json({ error: "That recording is too large." }, 413);
  const data = await request.arrayBuffer();
  if (data.byteLength === 0) return json({ error: "The recording is empty." }, 400);
  if (data.byteLength > MAX_AUDIO_BYTES) return json({ error: "That recording is too large." }, 413);

  let label = "Message";
  try { label = decodeURIComponent(request.headers.get("X-Label") || "").trim().slice(0, 60) || "Message"; } catch {}
  const listed = request.headers.get("X-Listed") === "0" ? 0 : 1;
  const ts = Date.now();
  const key = `takes/${me.uid}/${num}/${ts}`;

  await env.AUDIO.put(key, data, { httpMetadata: { contentType: type } });
  const old = await env.DB.prepare("SELECT audio_key FROM takes WHERE uid = ? AND num = ?").bind(me.uid, num).first();
  await env.DB.prepare(
    "INSERT INTO takes (uid, num, label, listed, audio_key, content_type, ts) VALUES (?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(uid, num) DO UPDATE SET label = excluded.label, listed = excluded.listed, audio_key = excluded.audio_key, content_type = excluded.content_type, ts = excluded.ts"
  ).bind(me.uid, num, label, listed, key, type, ts).run();
  if (old && old.audio_key && old.audio_key !== key) await env.AUDIO.delete(old.audio_key);
  return json({ ok: true, ts });
}

async function deleteTake(env, me, num) {
  const old = await env.DB.prepare("SELECT audio_key FROM takes WHERE uid = ? AND num = ?").bind(me.uid, num).first();
  if (!old) return json({ ok: true });
  await env.DB.prepare("DELETE FROM takes WHERE uid = ? AND num = ?").bind(me.uid, num).run();
  await env.AUDIO.delete(old.audio_key);
  return json({ ok: true });
}

async function getAudio(request, env, uid, num) {
  const row = await env.DB.prepare("SELECT audio_key, content_type FROM takes WHERE uid = ? AND num = ?").bind(uid, num).first();
  if (!row) return json({ error: "Not found." }, 404);
  const head = await env.AUDIO.head(row.audio_key);
  if (!head) return json({ error: "Not found." }, 404);

  const size = head.size;
  let start = 0, end = size - 1, status = 200;
  const range = request.headers.get("Range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] !== "" || m[2] !== "")) {
      if (m[1] === "") {
        start = Math.max(0, size - parseInt(m[2], 10));
      } else {
        start = parseInt(m[1], 10);
        if (m[2] !== "") end = Math.min(size - 1, parseInt(m[2], 10));
      }
      if (start > end || start >= size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      status = 206;
    }
  }
  const obj = await env.AUDIO.get(row.audio_key, status === 206 ? { range: { offset: start, length: end - start + 1 } } : undefined);
  if (!obj) return json({ error: "Not found." }, 404);
  const headers = {
    "Content-Type": row.content_type || "audio/webm",
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Cache-Control": "private, max-age=31536000, immutable",
  };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(obj.body, { status, headers });
}

export async function onRequest({ request, env, params }) {
  const url = new URL(request.url);
  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const method = request.method;

  try {
    if (method !== "GET" && method !== "HEAD" && request.headers.get("X-PL") !== "1") {
      return json({ error: "Forbidden." }, 403);
    }

    if (method === "POST" && parts[0] === "login" && parts.length === 1) return await login(request, env);
    if (method === "POST" && parts[0] === "logout" && parts.length === 1) {
      return json({ ok: true }, 200, { "Set-Cookie": cookieHeader("", 0) });
    }

    const me = await sessionUser(request, env);
    if (!me) return json({ error: "Sign in first." }, 401);

    if (parts[0] === "me" && method === "GET") {
      return json({ uid: me.uid, name: me.name, people: people(env).map((p) => ({ uid: p.uid, name: p.name })) });
    }
    if (parts[0] === "letters" && parts.length === 1) {
      if (method === "GET") return await listLetters(url, env);
      if (method === "POST") return await addLetter(request, env, me);
    }
    if (parts[0] === "takes") {
      if (parts.length === 1 && method === "GET") return await listTakes(env);
      if (parts.length === 2 && /^\d{1,8}$/.test(parts[1])) {
        if (method === "PUT") return await putTake(request, env, me, parts[1]);
        if (method === "DELETE") return await deleteTake(env, me, parts[1]);
      }
    }
    if (parts[0] === "audio" && parts.length === 3 && method === "GET") {
      if (!/^[ab]$/.test(parts[1]) || !/^\d{1,8}$/.test(parts[2])) return json({ error: "Not found." }, 404);
      return await getAudio(request, env, parts[1], parts[2]);
    }
    return json({ error: "Not found." }, 404);
  } catch (err) {
    return json({ error: "Something went wrong on the line." }, 500);
  }
}
