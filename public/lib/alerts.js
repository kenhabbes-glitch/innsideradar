// Varsler for aksjer du eier eller følger. Brukes i appen (varselliste) og av push-funksjonen.
import { book, activeOrders } from "./portfolio.js";

const IMPORTANT = new Set(["golden", "death", "rsiHøy", "rsiLav", "volum", "toppår", "bunnår"]);

export function alerts(P, Q, radar = {}, fund = {}, today, trend = null, score = null) {
  const b = book(P);
  const watched = Object.entries(P.watch || {}).filter(([, w]) => w?.on).map(([s]) => s);
  const owned = Object.values(b.pos).filter(p => p.qty > 0).map(p => p.sym);
  const syms = [...new Set([...owned, ...watched])];
  const out = [];
  const add = (sym, type, tone, text, date = today) => out.push({ key: `${sym}|${type}|${date}`, sym, type, tone, text, d: date, navn: Q.q?.[sym]?.navn || sym });

  for (const sym of syms) {
    const q = Q.q?.[sym];
    if (!q) continue;
    const navn = q.navn, tk = sym.replace(/\.OL$/, "");
    for (const [tone, title, key] of q.sig || []) {
      if (IMPORTANT.has(key) || (key || "").startsWith("mønster-")) add(sym, key, tone, `${navn}: ${title}`, q.d);
    }
    const ins = (radar.ins || []).filter(r => r.tk === tk && r.d >= daysAgo(today, 2));
    for (const r of ins) if (r.type === "K" || r.type === "S") add(sym, "innside-" + r.id, r.type === "K" ? "opp" : "ned", `${navn}: innside${r.type === "K" ? "kjøp" : "salg"} av ${r.person || "primærinnsider"}`, r.d);
    const sh = radar.short?.[tk];
    if (sh && sh.p30 != null && sh.p - sh.p30 >= 0.5 && sh.d >= daysAgo(today, 3)) add(sym, "short", "ned", `${navn}: shorten har økt til ${sh.p.toFixed(2).replace(".", ",")} %`, sh.d);
    const f = fund.f?.[sym];
    const next = (f?.earnings || []).find(d => d >= today);
    if (next && daysBetween(today, next) <= 2) add(sym, "rapport", "nøytral", `${navn}: kvartalsrapport ${next === today ? "i dag" : next.split("-").reverse().join(".")}`, next);
    if (f?.exDiv && f.exDiv >= today && daysBetween(today, f.exDiv) <= 2) add(sym, "utbytte", "nøytral", `${navn}: siste dag med rett til utbytte før ${f.exDiv.split("-").reverse().join(".")}`, f.exDiv);
  }
  for (const [sym, o] of activeOrders(P)) {
    const q = Q.q?.[sym]; if (!q || !b.pos[sym]?.qty) continue;
    if (o.stop && q.last <= o.stop * 1.03 && q.last > o.stop) add(sym, "nærstop", "ned", `${q.navn}: under 3 % fra stop-loss (${o.stop})`, q.d);
    if (o.target && q.last >= o.target * 0.97 && q.last < o.target) add(sym, "nærmål", "opp", `${q.navn}: under 3 % fra kursmålet (${o.target})`, q.d);
  }
  for (const t of P.trades || []) if (t.auto && t.d >= daysAgo(today, 2)) add(t.sym, "auto-" + t.id, "nøytral", `${t.navn || t.sym}: ${t.why}`, t.d);
  // Trendtvillinger: papiret pleier å følge noe som har falt (eier) eller steget (eier eller følger) kraftig.
  // Nøkkelen har ikke dato, så samme varsel sendes ikke på nytt hver dag så lenge det står på listen.
  if (trend?.d) {
    const pc = v => (v >= 0 ? "+" : "−") + Math.abs(Math.round(v * 100)) + " %", abs = v => Math.abs(Math.round(v * 100)) + " %";
    const ownedSet = new Set(owned);
    const tw = (r, dir) => {
      const l = r.links[0], more = r.links.length > 1 ? ` og ${r.links.length - 1} til` : "";
      const text = dir === "ned"
        ? `${r.navn}: pleier å følge ${l.navn}${more}, som har falt ${abs(l.ret)} siste måned. ${r.navn} er ${pc(r.ret)}. Sjekk stop-loss.`
        : `${r.navn}: pleier å følge ${l.navn}${more}, som har steget ${abs(l.ret)} siste måned. ${r.navn} er bare ${pc(r.ret)}.`;
      out.push({ key: `${r.sym}|trend-${dir}-${l.sym}`, sym: r.sym, type: "trend-" + dir, tone: dir, text, d: trend.d, navn: r.navn });
    };
    for (const r of trend.ned || []) if (ownedSet.has(r.sym)) tw(r, "ned");
    for (const r of trend.opp || []) if (syms.includes(r.sym)) tw(r, "opp");
  }
  // Samlet poengsum: varseltegn for det du eier, og beskjed når noe du eier eller følger er blant de 10 mest lovende.
  // Bare varseltegn som har vist effekt i tilbaketesten (eller der short-/innsidedata ennå samles inn) gir varsel.
  if (score?.all) {
    const FL = { trendbrudd: ["har brutt under 200-dagers snitt", "trendbrudd"], undertrend: ["er mer enn 10 % under 200-dagers snitt", "under_trend"],
      svakmomentum: ["er blant de 20 % svakeste siste år", "mom_bunn"], "høyshort": ["har høy short-andel", "short_hoy"],
      "økendeshort": ["har økende short-andel", "short_opp"], innsidesalg: ["har flere innsidesalg", "innsidesalg"] };
    const useful = sig => {
      const s = score.backtest?.sig?.[sig]?.[60];
      if (!s?.n || s.dates < 20) return ["short_hoy", "short_opp", "innsidesalg"].includes(sig); // godt dokumentert i forskningen
      return s.ex < 0 && Math.abs(s.t || 0) >= 1;
    };
    for (const sym of owned) {
      const a = score.all[sym];
      if (!a) continue;
      const fl = a.flags.filter(f => FL[f] && useful(FL[f][1]));
      if (!fl.length) continue;
      const list = fl.map(f => FL[f][0]);
      const text = `${a.navn} ${list.length > 1 ? list.slice(0, -1).join(", ") + " og " + list[list.length - 1] : list[0]}. Sjekk stop-loss.`;
      out.push({ key: `${sym}|score-${fl.sort().join("+")}`, sym, type: "score-ned", tone: "ned", text, d: score.d, navn: a.navn });
    }
    for (const sym of (score.opp || []).slice(0, 10)) if (syms.includes(sym) && score.all[sym]) {
      const a = score.all[sym];
      out.push({ key: `${sym}|score-topp`, sym, type: "score-opp", tone: "opp", text: `${a.navn} er blant de 10 mest lovende etter samlet poengsum (${a.score >= 0 ? "+" : "−"}${Math.abs(a.score).toFixed(1).replace(".", ",")} poeng).`, d: score.d, navn: a.navn });
    }
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : -1));
}
const daysAgo = (d, n) => new Date(new Date(d + "T12:00:00Z") - n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
