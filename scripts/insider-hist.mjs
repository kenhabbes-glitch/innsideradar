// Innsidehistorikk: samler kjøp og salg fra meldepliktig handel (Newsweb) bakover i tid, så den samlede
// poengsummen kan testes mot det som faktisk skjedde. Skriver public/data/insider-hist.json.
//
// Hver kjøring:
//  1. Tar med de nye meldingene som fetch.mjs nettopp har hentet (insider.json), uten nye kall.
//  2. Fyller historikken bakover en uke om gangen, til den dekker YEARS år. Kjøringen stopper etter
//     BUDGET_MIN minutter og fortsetter neste time, så de første kjøringene tar litt lenger tid.
import { htmlToText, parseMessage } from "./parse.mjs";
import { readJson, writeJson, getJson, sleep } from "./lib.mjs";

const NEWSWEB = "https://api3.oslo.oslobors.no/v1/newsreader";
const YEARS = Number(process.env.INSIDER_YEARS || 2);
const BUDGET = Number(process.env.BUDGET_MIN || 8) * 60e3;
const t0 = Date.now();
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(new Date(s + "T12:00:00Z").getTime() + n * 864e5));

// Omtrentlige kurser til kroner. Brukes bare til å skille små og store kjøp, så små avvik betyr lite.
const macro = await readJson("macro.json", {});
const lastOf = a => (Array.isArray(a) && a.length ? a[a.length - 1][1] : null);
const FX = { NOK: 1, USD: lastOf(macro.usdnok) || 10.5, EUR: lastOf(macro.eurnok) || 11.7, SEK: 1, DKK: 1.57, GBP: 13.5 };

const TOP = new Set(["CEO", "CFO", "Styreleder"]);
// rad: [id, tidspunkt (ÅÅÅÅ-MM-DDTtt:mm), ticker, K/S, toppleder 1/0, verdi i kroner eller null]
const row = (id, t, tk, p) => [Number(id), t.slice(0, 16), tk, p.type, TOP.has(p.role) ? 1 : 0,
  p.shares && p.price ? Math.round(p.shares * p.price * (FX[p.cur] || 1)) : null];

const H = await readJson("insider-hist.json", null) || { rows: [], cursor: null, done: false };
const have = new Set(H.rows.map(r => r[0]));
const dupKey = new Set(H.rows.map(r => `${r[2]}|${r[1]}|${r[3]}|${r[5]}`)); // samme selskap, minutt, type og beløp
const push = r => {
  if (have.has(r[0]) || !["K", "S"].includes(r[3])) return false;
  const k = `${r[2]}|${r[1]}|${r[3]}|${r[5]}`; // norsk og engelsk utgave av samme melding
  if (dupKey.has(k)) return false;
  have.add(r[0]); dupKey.add(k); H.rows.push(r); return true;
};

// 1. nye meldinger fra fetch.mjs
const recent = await readJson("insider.json", []);
let added = 0;
for (const r of recent) if (r.tk && r.t && push(row(r.id, r.t, r.tk, r))) added++;
const recentFrom = recent.length ? recent.map(r => r.d).sort()[0] : iso(new Date());
if (!H.cursor) H.cursor = recentFrom;

// 2. fyll bakover, en uke om gangen
const stopAt = addDays(iso(new Date()), -Math.round(YEARS * 365));
let weeks = 0, fetched = 0, failed = false;
while (!H.done && Date.now() - t0 < BUDGET) {
  const to = addDays(H.cursor, -1), from = addDays(H.cursor, -7);
  let list;
  try {
    list = await getJson(`${NEWSWEB}/list?category=1102&fromDate=${from}&toDate=${to}`, { method: "POST" });
  } catch (e) { console.log("Newsweb svarte ikke:", e.message); failed = true; break; }
  const msgs = (list.data?.messages || []).filter(m => !m.correctedByMessageId && !m.test && !have.has(Number(m.messageId)));
  let ok = true;
  for (const m of msgs) {
    const j = await getJson(`${NEWSWEB}/message?messageId=${m.messageId}`, { method: "POST" }).catch(() => null);
    if (!j) { ok = false; break; }
    const p = parseMessage(htmlToText(j?.data?.message?.body || ""));
    if (m.issuerSign && push(row(m.messageId, m.publishedTime, m.issuerSign, p))) added++;
    fetched++;
    await sleep(150); // vær snill mot Newsweb
  }
  if (!ok) { failed = true; break; } // prøv samme uke igjen neste time
  H.cursor = from; weeks++;
  if (H.cursor <= stopAt) H.done = true;
}

H.rows.sort((a, b) => (a[1] < b[1] ? 1 : -1));
H.from = H.done ? stopAt : H.cursor;   // historikken er komplett fra og med denne datoen
H.updated = new Date().toISOString();
await writeJson("insider-hist.json", H);
console.log(`Innsidehistorikk: ${H.rows.length} kjøp/salg fra ${H.from} (${added} nye, ${fetched} meldinger hentet, ${weeks} uker bakover)` +
  (H.done ? " · komplett" : failed ? " · avbrutt, fortsetter neste time" : " · fortsetter neste time"));
