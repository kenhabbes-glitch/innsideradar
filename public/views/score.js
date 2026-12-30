// Samlet poengsum: de mest lovende og de svakeste aksjene akkurat nå, varseltegn for det du eier,
// og hvor godt hvert signal har truffet tidligere. Tallene regnes ut av scripts/score.mjs (score.json).
import { $, D, esc, pct, pctPlain, label, dmy, isWatched, toggleWatch, book, big } from "../core.js";

const go = sym => { location.hash = "aksje/" + encodeURIComponent(sym); };
let side = "opp", showBt = false;
const owned = () => new Set(Object.values(book().pos).filter(p => p.qty > 0).map(p => p.sym));
const num = (v, d = 1) => (v == null ? "–" : (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d).replace(".", ","));

// Forklaringen på varseltegnene, med hvilket signal i tilbaketesten de hører til
export const FLAG = {
  trendbrudd:   { txt: "Har nettopp brutt under 200-dagers snitt", sig: "trendbrudd" },
  undertrend:   { txt: "Mer enn 10 % under 200-dagers snitt", sig: "under_trend" },
  svakmomentum: { txt: "Blant de 20 % svakeste siste år", sig: "mom_bunn" },
  "høyshort":   { txt: "Høy short-andel", sig: "short_hoy" },
  "økendeshort":{ txt: "Short-andelen øker", sig: "short_opp" },
  innsidesalg:  { txt: "Flere innsidesalg siste 60 dager", sig: "innsidesalg" },
};

// Hvor sterkt er et signal, ut fra tilbaketesten (60 handelsdager)?
export function strength(name) {
  const sg = D.SCORE?.backtest?.sig?.[name], s = sg?.[60];
  if (!s?.n || s.dates < 20) return { lvl: 0, txt: "samler data", wait: true }; // for få testdatoer til å si noe
  const right = sg.dir === "ned" ? s.ex < 0 : s.ex > 0, t = Math.abs(s.t || 0);
  if (!right || t < 0.5) return { lvl: 0, txt: "ingen effekt" };
  if (t >= 2) return { lvl: 3, txt: "trolig ekte" };
  if (t >= 1) return { lvl: 2, txt: "svak" };
  return { lvl: 1, txt: "usikker" };
}

function chips(a) {
  const out = [];
  if (a.mom != null) out.push(`<span class="sc ${a.parts.mom >= 0 ? "pos" : "neg"}" title="Endring siste år, uten siste måned">Momentum ${pct(a.mom, 0)}</span>`);
  if (a.m200 != null) out.push(`<span class="sc ${a.m200 >= 0 ? "pos" : "neg"}" title="Avstand til 200-dagers glidende snitt">${a.m200 >= 0 ? "Over" : "Under"} snitt ${pct(a.m200, 0)}</span>`);
  if (a.ins?.k) out.push(`<span class="sc pos" title="Kjøp fra innsidere siste 60 dager${a.ins.kVal ? ", " + big(a.ins.kVal) + " kr" : ""}">${a.ins.k} innsidekjøp${a.ins.top ? " (toppleder)" : ""}</span>`);
  if (a.ins?.s) out.push(`<span class="sc ${a.ins.s >= 2 ? "neg" : ""}" title="Salg fra innsidere siste 60 dager">${a.ins.s} innsidesalg</span>`);
  if (a.short) out.push(`<span class="sc ${a.parts.short < 0 ? "neg" : a.parts.short > 0 ? "pos" : ""}" title="Andel av aksjene solgt short, og endring siste 30 dager">Short ${pctPlain(a.short.p / 100)}${Math.abs(a.short.d30) >= 0.3 ? ` (${num(a.short.d30)})` : ""}</span>`);
  if (a.parts.twin) out.push(`<span class="sc pos" title="Henger etter aksjer den pleier å følge, som har steget">Trendtvilling</span>`);
  return out.join("");
}
function row(sym, a, own) {
  const tag = own.has(sym) ? `<span class="badge b-own">EIER</span>` : isWatched(sym) ? `<span class="badge b-watch">★</span>` : "";
  return `<tr class="click" tabindex="0" data-s="${esc(sym)}">
    <td><div class="who"><span>${label(sym) ? `<span class="tk">${esc(label(sym))}</span> ` : ""}${esc(a.navn)} ${tag}</span><span class="scs">${chips(a)}</span></div></td>
    <td class="r num ${a.score >= 0 ? "pos" : "neg"}"><b>${num(a.score)}</b></td>
    <td><button class="star" data-w="${esc(sym)}" aria-pressed="${isWatched(sym)}" aria-label="Følg ${esc(a.navn)}">★</button></td></tr>`;
}
function btTable() {
  const B = D.SCORE?.backtest;
  if (!B?.sig) return "";
  const mnd = s => (s ? new Date(s + "T12:00:00Z").toLocaleDateString("nb-NO", { month: "short", year: "numeric" }) : "–");
  const line = ([name, s]) => {
    const st = strength(name), h = st.wait ? null : s[60]; // for få testdatoer: vis ikke tilfeldige tall
    const bar = ["○○○", "●○○", "●●○", "●●●"][st.lvl];
    return `<tr><td>${esc(s.label)}</td>
      <td class="r num">${h?.n ? pctPlain(h.hit, 0) : "–"}</td>
      <td class="r num ${h?.n ? (h.ex >= 0 ? "pos" : "neg") : ""}">${h?.n ? pct(h.ex) : "–"}</td>
      <td class="r num note">${h?.n ? h.n : "–"}</td>
      <td class="lvl l${st.lvl}" title="t-verdi ${h?.t ?? "–"}">${bar} ${st.txt}</td></tr>`;
  };
  const rows = dir => Object.entries(B.sig).filter(([, s]) => s.dir === dir).map(line).join("");
  const cov = D.SCORE.coverage || {};
  return `<div class="pad bt">
    <p class="note" style="margin:0">Testet på Oslo Børs ${mnd(B.from)}–${mnd(B.to)}: hver 5. handelsdag er signalene regnet ut med dataene som fantes da, og sammenlignet med hvordan aksjen gjorde det de neste 60 handelsdagene mot den typiske aksjen. Enkeltutfall over ±30 % er dempet, så én aksje som mangedobles ikke avgjør testen.</p>
    ${!cov.insDone ? `<p class="note" style="margin:0;color:var(--amber)">Innsidehandel bakover i tid hentes litt hver time${cov.insFrom ? ` (har nå fra ${dmy(cov.insFrom)})` : ""}. Til historikken dekker minst et par måneder, står innsidesignalene som «samler data».</p>` : ""}
    <div class="tbl"><table>
      <thead><tr><th>Tegn på oppgang</th><th class="r">Treff</th><th class="r">Mot snittet</th><th class="r">Antall</th><th>Styrke</th></tr></thead><tbody>${rows("opp")}</tbody>
      <thead><tr><th>Tegn på nedgang</th><th class="r">Treff</th><th class="r">Mot snittet</th><th class="r">Antall</th><th>Styrke</th></tr></thead><tbody>${rows("ned")}</tbody>
    </table></div>
    <p class="note" style="margin:0">Treff: hvor ofte aksjen gjorde det bedre (oppgang) eller dårligere (nedgang) enn den typiske aksjen. Styrke ●●● betyr at resultatet neppe er tilfeldig (t-verdi over 2). Testperioden er kort, og det som virket i ett marked kan svikte i det neste.</p>
  </div>`;
}

// ---------- Radar: samlet poengsum ----------
export function renderScoreRadar() {
  const el = $("scorepanel");
  if (!el) return;
  const T = D.SCORE;
  if (!T?.all) { el.hidden = true; return; }
  el.hidden = false;
  const own = owned();
  const list = (side === "opp" ? T.opp : T.ned).filter(k => T.all[k]).slice(0, 15);
  el.innerHTML = `
    <div class="ph">
      <h2><em>Σ</em>Samlet poengsum</h2>
      <div class="ctl" role="group" aria-label="Utvalg">
        <button class="chip" data-v="opp" aria-pressed="${side === "opp"}">Mest lovende</button>
        <button class="chip" data-v="ned" aria-pressed="${side === "ned"}">Svakest</button>
        <button class="chip" data-v="bt" aria-pressed="${showBt}">Hvor godt treffer det?</button>
      </div>
    </div>
    <div class="pad trendintro">
      <p>${side === "opp"
        ? "Aksjene med flest tegn på videre oppgang: sterk kursutvikling siste år, kurs over 200-dagers snitt, innsidekjøp, fallende short og trendtvillinger."
        : "Aksjene med flest tegn på svakhet: svak kursutvikling, kurs under 200-dagers snitt, høy eller økende short og innsidesalg."}
        <span class="note">Oppdatert ${dmy(T.d)} · ${Object.keys(T.all).length} aksjer med nok omsetning</span></p>
      <p class="note">${headline(side)}</p>
    </div>
    ${showBt ? btTable() : ""}
    <div class="tbl"><table>
      <thead><tr><th>Aksje og hva som teller</th><th class="r" title="Summen av alle delene. Positivt er bra.">Poeng</th><th></th></tr></thead>
      <tbody>${list.map(k => row(k, T.all[k], own)).join("")}</tbody></table></div>
    <p class="foot" style="margin:0;padding:10px 14px">Poengsummen er summen av fem deler: momentum (−1 til +1), trend (±0,5), innsidehandel (−0,5 til +1), short (−1 til +0,25) og trendtvilling (+0,5). Vektene er satt på forhånd, ikke tilpasset testen. Dette er et læringsverktøy og ikke investeringsråd.</p>`;
  el.querySelectorAll(".chip[data-v]").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.v === "bt") showBt = !showBt; else side = b.dataset.v;
    renderScoreRadar();
  }));
  wire(el, renderScoreRadar);
}
function headline(dir) {
  const s = D.SCORE?.backtest?.sig?.[dir === "opp" ? "samlet_opp" : "samlet_ned"]?.[60];
  if (!s?.n) return "";
  return dir === "opp"
    ? `Tidligere har de 10 beste etter poengsummen gjort det bedre enn den typiske aksjen de neste 60 handelsdagene i <b>${pctPlain(s.hit, 0)}</b> av tilfellene, i snitt <b class="${s.ex >= 0 ? "pos" : "neg"}">${pct(s.ex)}</b>.`
    : `Tidligere har de 10 svakeste etter poengsummen gjort det dårligere enn den typiske aksjen de neste 60 handelsdagene i <b>${pctPlain(s.hit, 0)}</b> av tilfellene, i snitt <b class="${s.ex >= 0 ? "pos" : "neg"}">${pct(s.ex)}</b>.`;
}
function wire(el, rerender) {
  el.querySelectorAll("tr.click").forEach(tr => {
    const g = e => { if (e.target.closest(".star")) return; go(tr.dataset.s); };
    tr.addEventListener("click", g);
    tr.addEventListener("keydown", e => { if (e.key === "Enter") g(e); });
  });
  el.querySelectorAll(".star").forEach(b => b.addEventListener("click", () => { toggleWatch(b.dataset.w); rerender(); }));
}

// ---------- Portefølje: varseltegn for det du eier ----------
export function scorePortfolioHtml() {
  const T = D.SCORE;
  if (!T?.all) return "";
  const own = [...owned()].filter(k => T.all[k]);
  if (!own.length) return "";
  own.sort((a, b) => T.all[a].score - T.all[b].score);
  const rows = own.map(k => {
    const a = T.all[k];
    const fl = a.flags.map(f => {
      const st = strength(FLAG[f]?.sig);
      return `<span class="sc neg" title="Styrke i tilbaketesten: ${st.txt}">${FLAG[f]?.txt || f}${st.lvl >= 3 ? "" : ` · ${st.txt}`}</span>`;
    }).join("");
    return `<tr class="click" tabindex="0" data-s="${esc(k)}">
      <td><div class="who"><span>${label(k) ? `<span class="tk">${esc(label(k))}</span> ` : ""}${esc(a.navn)}</span>
      <span class="scs">${fl || `<span class="sc pos">Ingen varseltegn</span>`}</span></div></td>
      <td class="r num ${a.score >= 0 ? "pos" : "neg"}"><b>${num(a.score)}</b></td></tr>`;
  }).join("");
  return `<section class="panel" id="scoremine"><div class="ph"><h2><em>Σ</em>Varseltegn for det du eier</h2><a class="src" href="#radar">Hele listen →</a></div>
    <div class="tbl"><table><thead><tr><th>Aksje og varseltegn</th><th class="r">Poeng</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="foot" style="margin:0;padding:10px 14px">Varseltegn spår ikke et fall, men aksjer med slike tegn har oftere gjort det svakere enn markedet. Bruk dem som en grunn til å se nærmere etter og sjekke stop-loss, ikke som et salgssignal. Fond og aksjer med lite omsetning får ikke poengsum.</p></section>`;
}
