// Samlet poengsum: setter sammen signalene som har best dokumentasjon i forskningen, og tester hvert
// av dem (og summen) mot det som faktisk skjedde på Oslo Børs. Skriver public/data/score.json.
//
// Delene (hver gir et bidrag til poengsummen):
//  momentum   endring siste 12 måneder uten siste måned (6 måneder hvis historikken er kortere), rangert mot de andre
//  trend      kurs over eller under 200-dagers glidende snitt, og om den nylig har brutt under
//  innside    kjøp og salg fra meldepliktig handel siste 60 dager (kjøp fra daglig leder, finansdirektør eller styreleder teller ekstra)
//  short      andel av aksjene som er solgt short, og om den øker
//  tvilling   papiret henger etter aksjer det pleier å følge, som har steget (fra trend.mjs)
//
// Vektene er satt på forhånd og IKKE justert etter tilbaketesten, så testen ikke pynter på resultatet.
import { load, scan, CFG as TCFG } from "./trend.mjs";
import { readJson, writeJson } from "./lib.mjs";

export const W = { mom: 1, trend: 0.5, ins: 1, short: 0.5, twin: 0.5 };
const H = [20, 60]; // handelsdager fram i tid i tilbaketesten
const MIN_TURNOVER = 1e6;

// ---------- hjelpere ----------
const median = a => { const v = a.filter(x => x != null && Number.isFinite(x)).sort((p, q) => p - q); return v.length ? v[v.length >> 1] : null; };
const ret = (s, a, b) => (a >= 0 && s.c[a] && s.c[b] ? s.c[b] / s.c[a] - 1 : null);
const round = (x, k = 4) => (x == null ? null : Math.round(x * 10 ** k) / 10 ** k);
function liquid(s, end) {
  if (s.fond) return true;
  return (median(s.val.slice(Math.max(0, end - 60), end + 1)) || 0) >= MIN_TURNOVER;
}
// glidende snitt med prefikssummer (raskt i tilbaketesten)
function prep(S) {
  for (const s of Object.values(S)) {
    s.pre = new Float64Array(s.c.length + 1); s.cnt = new Int32Array(s.c.length + 1);
    s.c.forEach((c, i) => { s.pre[i + 1] = s.pre[i] + (c || 0); s.cnt[i + 1] = s.cnt[i] + (c ? 1 : 0); });
  }
}
const ma = (s, end, n) => { const a = end + 1 - n; if (a < 0 || s.cnt[end + 1] - s.cnt[a] < n) return null; return (s.pre[end + 1] - s.pre[a]) / n; };
const tkOf = sym => (sym.endsWith(".OL") ? sym.slice(0, -3) : null);
const addDays = (d, n) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10);

// short % på en dato (siste kjente melding på eller før datoen)
function shortAt(ev, d) {
  if (!ev) return null;
  let lo = 0, hi = ev.length - 1, ans = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ev[m][0] <= d) { ans = ev[m][1]; lo = m + 1; } else hi = m - 1; }
  return ans ?? 0;
}

// ---------- egenskaper for alle papirer på én dato ----------
export function features(ctx, end) {
  const { days, S, ssr, ins } = ctx;
  const d = days[end];
  const momLen = end >= 252 ? 252 : 126;
  const syms = Object.keys(S).filter(k => S[k].c[end] && !S[k].fond && liquid(S[k], end));
  const F = {};
  for (const k of syms) {
    const s = S[k];
    const mom = ret(s, end - momLen, end - 21);
    const m200 = ma(s, end, 200), m50 = ma(s, end, 50);
    // brudd: under 200-dagers snitt nå, men over for 10 dager siden
    const m200b = ma(s, end - 10, 200);
    const brokeDown = m200 && m200b && s.c[end] < m200 && s.c[end - 10] > m200b;
    F[k] = { sym: k, mom, mom6: ret(s, end - 126, end - 21), m200: m200 ? s.c[end] / m200 - 1 : null, m50, brokeDown, ins: null, short: null };
  }
  const r6 = syms.filter(k => F[k].mom6 != null).sort((a, b) => F[a].mom6 - F[b].mom6);
  r6.forEach((k, i) => { F[k].mom6Rank = r6.length > 1 ? i / (r6.length - 1) : 0.5; });
  // momentum rangert 0..1
  const ranked = syms.filter(k => F[k].mom != null).sort((a, b) => F[a].mom - F[b].mom);
  ranked.forEach((k, i) => { F[k].momRank = ranked.length > 1 ? i / (ranked.length - 1) : 0.5; });

  // innside: bare når historikken dekker hele 60-dagersvinduet
  const insFrom = addDays(d, -60);
  if (ins && ins.from <= insFrom) {
    for (const k of syms) {
      const rows = ins.byTk.get(tkOf(k));
      const x = { k: 0, s: 0, top: 0, kVal: 0, sVal: 0, last: null };
      if (rows) for (const r of rows) {
        const rd = r[1].slice(0, 10);
        if (rd > d || rd <= insFrom) continue;
        if (r[3] === "K") { x.k++; x.kVal += r[5] || 0; if (r[4]) x.top++; } else { x.s++; x.sVal += r[5] || 0; }
        if (!x.last || rd > x.last) x.last = rd;
      }
      F[k].ins = x;
    }
  }
  // short: nivå i dag og for 30 dager siden
  if (ssr && ssr.from <= addDays(d, -30)) {
    for (const k of syms) {
      const ev = ssr.tk[tkOf(k)];
      const p = shortAt(ev, d), p30 = shortAt(ev, addDays(d, -30));
      F[k].short = { p, d30: p - p30 };
    }
  }
  return { d, syms, F, momLen };
}

// ---------- poengsum ----------
export function scoreOf(f, twinOpp) {
  const parts = {};
  parts.mom = f.momRank != null ? W.mom * (f.momRank - 0.5) * 2 : 0;            // -1 .. +1
  parts.trend = f.m200 == null ? 0 : W.trend * (f.m200 > 0 ? 1 : -1) * (f.brokeDown ? 1.5 : 1);
  parts.ins = 0;
  if (f.ins) {
    if (f.ins.k >= 2 || f.ins.top >= 1) parts.ins += W.ins;                       // flere kjøp, eller kjøp fra toppleder
    else if (f.ins.k === 1) parts.ins += W.ins / 2;
    if (f.ins.s >= 2 && f.ins.s > f.ins.k) parts.ins -= W.ins / 2;                // flere salg (salg betyr mindre enn kjøp)
  }
  parts.short = 0;
  if (f.short) {
    if (f.short.p >= 3) parts.short -= W.short;
    if (f.short.d30 >= 1) parts.short -= W.short;
    else if (f.short.d30 <= -1) parts.short += W.short / 2;
  }
  parts.twin = twinOpp ? W.twin : 0;
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total, parts };
}
// varseltegn for nedgang (brukes for det du eier)
export function flagsOf(f) {
  const fl = [];
  if (f.brokeDown) fl.push("trendbrudd");
  else if (f.m200 != null && f.m200 < -0.1) fl.push("undertrend");
  if (f.momRank != null && f.momRank <= 0.2) fl.push("svakmomentum");
  if (f.short?.p >= 3) fl.push("høyshort");
  if (f.short?.d30 >= 1) fl.push("økendeshort");
  if (f.ins && f.ins.s >= 2 && f.ins.s > f.ins.k) fl.push("innsidesalg");
  return fl;
}

// ---------- signalene som testes hver for seg ----------
const SIG = {
  // opp: forventer bedre enn markedet
  mom_topp:   { dir: "opp", label: "Sterkest momentum (beste 20 %)", f: f => f.momRank != null && f.momRank >= 0.8 },
  mom6_topp:  { dir: "opp", label: "Sterkest momentum siste 6 måneder (beste 20 %)", f: f => f.mom6Rank != null && f.mom6Rank >= 0.8 },
  over_trend: { dir: "opp", label: "Over 200-dagers snitt", f: f => f.m200 != null && f.m200 > 0 },
  innsidekjop:{ dir: "opp", label: "Innsidekjøp siste 60 dager", need: "ins", f: f => f.ins && f.ins.k >= 1 && f.ins.k > f.ins.s },
  innside_sterk: { dir: "opp", label: "Flere innsidekjøp eller kjøp fra toppleder", need: "ins", f: f => f.ins && (f.ins.k >= 2 || f.ins.top >= 1) },
  short_ned:  { dir: "opp", label: "Short-andelen faller (−1 poeng eller mer)", need: "short", f: f => f.short && f.short.d30 <= -1 },
  samlet_opp: { dir: "opp", label: "Samlet poengsum, beste 10", top: 10 },
  // ned: forventer svakere enn markedet
  mom_bunn:   { dir: "ned", label: "Svakest momentum (dårligste 20 %)", f: f => f.momRank != null && f.momRank <= 0.2 },
  trendbrudd: { dir: "ned", label: "Nettopp brutt under 200-dagers snitt", f: f => f.brokeDown },
  under_trend:{ dir: "ned", label: "Mer enn 10 % under 200-dagers snitt", f: f => f.m200 != null && f.m200 < -0.1 },
  short_hoy:  { dir: "ned", label: "Høy short-andel (3 % eller mer)", need: "short", f: f => f.short && f.short.p >= 3 },
  short_opp:  { dir: "ned", label: "Short-andelen øker (+1 poeng eller mer)", need: "short", f: f => f.short && f.short.d30 >= 1 },
  innsidesalg:{ dir: "ned", label: "Flere innsidesalg siste 60 dager", need: "ins", f: f => f.ins && f.ins.s >= 2 && f.ins.s > f.ins.k },
  samlet_ned: { dir: "ned", label: "Samlet poengsum, dårligste 10", bottom: 10 },
};

export function backtest(ctx, step = 5) {
  const { days, S } = ctx;
  const first = 210, maxH = Math.max(...H);
  const acc = Object.fromEntries(Object.keys(SIG).map(k => [k, Object.fromEntries(H.map(h => [h, []]))]));
  let from = null, to = null;
  for (let end = first; end + H[0] < days.length; end += step) {
    const fe = features(ctx, end);
    let twin = new Set();
    try { if (end > TCFG.window + 200) twin = new Set(scan(days, S, end).opp.map(x => x.sym)); } catch { /* for kort historikk */ }
    const sc = fe.syms.map(k => ({ k, s: scoreOf(fe.F[k], twin.has(k)).total })).sort((a, b) => b.s - a.s);
    for (const h of H) {
      if (end + h >= days.length) continue;
      const fwd = {};
      for (const k of fe.syms) fwd[k] = ret(S[k], end, end + h);
      const med = median(Object.values(fwd));
      if (med == null) continue;
      if (h === H[0]) { from = from || days[end]; to = days[end]; }
      for (const [name, sg] of Object.entries(SIG)) {
        if (sg.need === "ins" && !fe.syms.some(k => fe.F[k].ins)) continue;
        if (sg.need === "short" && !fe.syms.some(k => fe.F[k].short)) continue;
        let picks;
        if (sg.top) picks = sc.slice(0, sg.top).map(x => x.k);
        else if (sg.bottom) picks = sc.slice(-sg.bottom).map(x => x.k);
        else picks = fe.syms.filter(k => sg.f(fe.F[k]));
        for (const k of picks) if (fwd[k] != null) acc[name][h].push({ d: days[end], ex: fwd[k] - med });
      }
    }
  }
  const sum = (a, dir, h) => {
    if (!a.length) return { n: 0 };
    const good = a.filter(x => (dir === "opp" ? x.ex > 0 : x.ex < 0)).length;
    // Enkeltutfall dempes til ±30 %, så én aksje som firedobles ikke avgjør hele testen.
    // Gjennomsnitt per dato først, så dager med mange signaler ikke teller mer enn andre.
    const cap = x => Math.max(-0.3, Math.min(0.3, x));
    const byD = new Map(); for (const x of a) { const v = byD.get(x.d) || []; v.push(cap(x.ex)); byD.set(x.d, v); }
    const perDate = [...byD.values()].map(v => v.reduce((p, q) => p + q, 0) / v.length);
    const ex = perDate.reduce((p, q) => p + q, 0) / perDate.length;
    const sd = Math.sqrt(perDate.reduce((p, q) => p + (q - ex) ** 2, 0) / Math.max(1, perDate.length - 1));
    return { n: a.length, dates: perDate.length, hit: round(good / a.length, 3), ex: round(ex), med: round(median(a.map(x => x.ex))), t: round(sd ? ex / (sd / Math.sqrt(perDate.length * Math.min(1, step / h))) : 0, 2) };
    // t-verdien tar hensyn til at periodene overlapper (et nytt testpunkt hver 5. dag, men 20–60 dager fram),
    // så den ikke ser sikrere ut enn den er. Over 2 (eller under −2) regnes vanligvis som lite trolig tilfeldig.
  };
  const out = { t: new Date().toISOString(), from, to, H, step, sig: {} };
  for (const [name, sg] of Object.entries(SIG)) out.sig[name] = { dir: sg.dir, label: sg.label, ...Object.fromEntries(H.map(h => [h, sum(acc[name][h], sg.dir, h)])) };
  return out;
}

// ---------- data ----------
export async function loadCtx() {
  const { Q, days, S } = await load();
  prep(S);
  const ssr = await readJson("ssr-hist.json", null);
  const ih = await readJson("insider-hist.json", null);
  let ins = null;
  if (ih?.rows?.length && ih.from) {
    const byTk = new Map();
    for (const r of ih.rows) { const v = byTk.get(r[2]) || []; v.push(r); byTk.set(r[2], v); }
    ins = { from: ih.from, done: ih.done, byTk };
  }
  return { Q, days, S, ssr, ins, ih };
}

// ---------- kjøring ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const ctx = await loadCtx();
  const { days, S } = ctx;
  const end = days.length - 1;
  const fe = features(ctx, end);
  const trend = await readJson("trend.json", null);
  const twin = new Set((trend?.opp || []).map(x => x.sym));
  const prev = await readJson("score.json", null);
  const today = new Date().toISOString().slice(0, 10);
  // tilbaketesten er tung: én gang per døgn, eller når mer innsidehistorikk har kommet til
  let bt = prev?.backtest;
  const insFrom = ctx.ins?.from || null;
  if (!bt || bt.t?.slice(0, 10) !== today || bt.insFrom !== insFrom || process.argv.includes("--bt")) {
    bt = backtest(ctx);
    bt.insFrom = insFrom;
  }
  const nm = k => S[k].q.navn || k;
  const all = {};
  for (const k of fe.syms) {
    const f = fe.F[k], sc = scoreOf(f, twin.has(k));
    all[k] = {
      navn: nm(k), score: round(sc.total, 2), parts: Object.fromEntries(Object.entries(sc.parts).map(([a, b]) => [a, round(b, 2)])),
      flags: flagsOf(f),
      mom: round(f.mom), m200: round(f.m200), ins: f.ins && (f.ins.k || f.ins.s) ? { k: f.ins.k, s: f.ins.s, top: f.ins.top, kVal: f.ins.kVal, sVal: f.ins.sVal, last: f.ins.last } : null,
      short: f.short && f.short.p ? { p: round(f.short.p, 2), d30: round(f.short.d30, 2) } : null,
    };
  }
  const order = Object.keys(all).sort((a, b) => all[b].score - all[a].score);
  const out = {
    updated: new Date().toISOString(), d: days[end], momLen: fe.momLen, weights: W,
    coverage: { insFrom, insDone: !!ctx.ins?.done, shortFrom: ctx.ssr?.from || null },
    opp: order.slice(0, 20), ned: order.slice(-20).reverse(), all, backtest: bt,
  };
  await writeJson("score.json", out);
  const p = x => (x == null ? "–" : (x * 100).toFixed(1) + " %");
  console.log(`Poengsum ${out.d}: ${order.length} aksjer. Topp: ${out.opp.slice(0, 5).map(nm).join(", ")}`);
  for (const [k, v] of Object.entries(bt.sig)) console.log(`  ${k.padEnd(14)} ${String(v[20].n).padStart(5)} sign. · 20 d: treff ${p(v[20].hit)}, snitt ${p(v[20].ex)}, median ${p(v[20].med)}, t ${v[20].t ?? "–"} · 60 d: treff ${p(v[60]?.hit)}, snitt ${p(v[60]?.ex)}, t ${v[60]?.t ?? "–"}`);
}
