/* vydaje.js – záložka Výdaje aplikace Cesty: rozpočet plán × skutečnost, ruční zápis, import z CSV a ze screenshotu.
 *
 * Screenshot se čte přímo v telefonu (knihovna Tesseract v lib/tess, čeština) – obrázek se nikam neposílá ani neukládá.
 * Každý import se před uložením ukáže k odsouhlasení; částky se nikdy nedopočítávají ani nezaokrouhlují.
 */
"use strict";

const Imp = (() => {
  /* ---------- CSV ---------- */
  /** Text souboru: UTF-8 / UTF-16 / Windows-1250 (starší české banky). */
  function decode(buf){
    const b = new Uint8Array(buf); if(b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder("utf-16le").decode(b); if(b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder("utf-16be").decode(b);
    try{ return new TextDecoder("utf-8", {fatal: true}).decode(b).replace(/^\ufeff/, ""); }catch(e){ return new TextDecoder("windows-1250").decode(b); }
  }
  function parseCsv(text, sep){
    const out = []; let row = [], c = "", q = false;
    for(let i = 0; i < text.length; i++){ const ch = text[i];
      if(q){ if(ch === '"'){ if(text[i + 1] === '"'){ c += '"'; i++; } else q = false; } else c += ch; }
      else if(ch === '"' && !c.trim()) { q = true; c = ""; } else if(ch === sep){ row.push(c.trim()); c = ""; }
      else if(ch === "\n"){ row.push(c.trim()); out.push(row); row = []; c = ""; } else if(ch !== "\r") c += ch; }
    if(c || row.length){ row.push(c.trim()); out.push(row); }
    return out.filter(r => r.some(x => x));
  }
  const RX = {datum: [/^(datum|date)( |$)/, /datum|date/], castka: [/^(částka|castka|amount|objem|suma)( |$)/, /částk|castk|amount|objem|suma|price|cena/], mena: [/měna|mena|currency/],
    popis: [/obchodník|obchodnik|merchant|popis|description|payee|target name/, /protistran|protiúčt|název|nazev|name|zpráva|zprava|poznámk|detail/]};
  /** Najde oddělovač, řádek záhlaví a sloupce. */
  function readCsv(text){
    const sep = [";", "\t", ",", "|"].map(s => [s, parseCsv(text.slice(0, 20000), s).slice(0, 40).reduce((n, r) => n + r.length, 0)]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = parseCsv(text, sep), all = [...RX.datum.slice(1), ...RX.castka.slice(1), ...RX.mena, ...RX.popis];
    const score = r => all.filter(x => r.some(c => c.length < 40 && x.test(c.toLowerCase()))).length;
    let hi = 0, best = 0; rows.slice(0, 30).forEach((r, i) => { const s = score(r); if(s > best){ best = s; hi = i; } });
    const head = best >= 2 ? rows[hi] : rows[0].map((_, i) => "Sloupec " + (i + 1)), body = best >= 2 ? rows.slice(hi + 1) : rows, map = {};
    for(const k in RX){ map[k] = -1; for(const x of RX[k]){ const i = head.findIndex(h => x.test(h.toLowerCase())); if(i >= 0){ map[k] = i; break; } } }
    return {head, body: body.filter(r => r.length > 1), map};
  }
  const MES = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"], MESL = [/^led|^jan/, /^úno|^uno|^feb/, /^bře|^bre|^mar/, /^dub|^apr/, /^kvě|^kve|^may/, /^čer(?!venc)|^cer(?!venc)|^čvn|^jun/, /^červenc|^cervenc|^čvc|^jul/, /^srp|^aug/, /^zář|^zar|^sep/, /^říj|^rij|^oct/, /^lis|^nov/, /^pro|^dec/];
  /** Datum → RRRR-MM-DD; bez roku se bere rok, se kterým datum nejlíp sedí k cestě. */
  function date(s, od){
    s = String(s || "").trim().toLowerCase(); let m, y, mo, d; const iso = (y, mo, d) => { const x = new Date(y, mo - 1, d); return x.getMonth() === mo - 1 && x.getDate() === +d ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : ""; };
    const near = (mo, d) => { const Y = +od.slice(0, 4), t = +new Date(od); return [Y - 1, Y, Y + 1].map(y => iso(y, mo, d)).filter(Boolean).sort((a, b) => Math.abs(new Date(a) - t) - Math.abs(new Date(b) - t))[0] || ""; };
    if(/^(dnes|today)/.test(s)) return Trip.today(); if(/^(včera|vcera|yesterday)/.test(s)){ const x = new Date(); x.setDate(x.getDate() - 1); return iso(x.getFullYear(), x.getMonth() + 1, x.getDate()); }
    if((m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)) || (m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return iso(+m[1], +m[2], +m[3]);
    if((m = s.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2}(?!\d))?/)) || (m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/))){ [, d, mo, y] = m; if(+mo > 12 && s.includes("/")) [d, mo] = [mo, d]; if(!y) return near(+mo, +d); return iso(y.length === 2 ? "20" + y : y, +mo, +d); }
    if(m = s.match(/(\d{1,2})\.?\s+([a-zá-ž]{3,})\.?(?:\s+(\d{4}))?/)){ mo = MESL.findIndex(x => x.test(m[2])) + 1; if(mo) return m[3] ? iso(+m[3], mo, +m[1]) : near(mo, +m[1]); }
    return "";
  }
  const CUR = {"kč": "CZK", "kc": "CZK", "ke": "CZK", "czk": "CZK", "€": "EUR", "eur": "EUR", "₾": "GEL", "gel": "GEL", "$": "USD", "usd": "USD", "£": "GBP", "gbp": "GBP", "zł": "PLN", "pln": "PLN", "ft": "HUF", "huf": "HUF"};
  const cur = s => CUR[String(s || "").trim().toLowerCase()] || (/^[A-Z]{3}$/.test(String(s || "").trim()) ? String(s).trim() : "");
  /** Částka i s měnou v jedné buňce („-38,50 EUR“). */
  function amount(s){ s = String(s || ""); const m = s.match(/(kč|czk|€|eur|₾|gel|\$|usd|£|gbp|zł|pln|ft|huf)/i); return {n: num(s.replace(/(kč|czk|€|eur|₾|gel|\$|usd|£|gbp|zł|pln|ft|huf)/ig, "")), mena: m ? cur(m[0]) : ""}; }

  /** Návrh řádku rozpočtu podle popisu (jen návrh, uživatel ho může změnit). */
  const GUESS = [["letenky", /wizz|ryanair|airline|airways|smartwings|letenk|flight/], ["pojisteni", /pojišt|pojist|insurance/], ["parkovani", /park(ing|ov)|aparcam|mýto|toll|peaje|autopista|dálnič/], ["auto", /rent.?a.?car|car rental|goldcar|hertz|sixt|europcar|avis|půjčovn/], ["benzin", /benz|shell|repsol|cepsa|galp|\bomv\b|orlen|\bmol\b|socar|wissol|gulf|lukoil|petrol|gasolin|\bbp\b|čerpac/],
    ["mhd", /uber|bolt|taxi|metro|renfe|\btram|\bbus|cd\.cz|české dráhy|regiojet|vlak|train/], ["ubytovani", /booking|airbnb|hotel|hostel|apart|ubytov/], ["vstupy", /muze|museum|museo|vstup|ticket|entrada|oceanogr|zoo|castillo|hrad/],
    ["nakupy", /mercadona|lidl|carrefour|consum|aldi|\bspar|supermer|market|billa|albert|kaufland|\bdm\b|obchod|shop|nakup|nákup/], ["jidlo", /restaur|caf[eé]|kav[áa]rn|\bbar\b|pizz|bistro|pek[áa]r|panader|gelat|heladeria|zmrzl|oběd|obed|večeře|jídlo|food|tapas|cervecer/]];
  const guess = s => (GUESS.find(([, r]) => r.test(String(s).toLowerCase())) || ["ostatni-jine"])[0];

  /* ---------- screenshot ---------- */
  let worker = null;
  const script = src => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Čtečku textu nejde načíst (první použití potřebuje internet).")); document.head.append(s); });
  /** Zvětší a převede na šedou; tmavý vzhled aplikace banky se otočí na světlý (čte se spolehlivěji). */
  async function prep(blob){
    const bmp = await createImageBitmap(blob), sc = Math.min(3, Math.max(1, 1600 / bmp.width)), c = document.createElement("canvas"); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    const x = c.getContext("2d", {willReadFrequently: true}); x.imageSmoothingQuality = "high"; x.drawImage(bmp, 0, 0, c.width, c.height); const im = x.getImageData(0, 0, c.width, c.height), d = im.data; let sum = 0;
    for(let i = 0; i < d.length; i += 4){ const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; d[i] = d[i + 1] = d[i + 2] = g; sum += g; }
    if(sum / (d.length / 4) < 110) for(let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
    x.putImageData(im, 0, 0); return c;
  }
  async function ocr(blob, onProgress){
    if(!window.Tesseract) await script("lib/tess/tesseract.min.js");
    if(!worker){ const base = new URL("lib/tess/", location.href).href; worker = await Tesseract.createWorker("ces", 1, {workerPath: base + "worker.min.js", workerBlobURL: false, corePath: base + "tesseract-core-simd-lstm.wasm.js", langPath: base.replace(/\/$/, ""), gzip: true, cacheMethod: "none", logger: m => { if(m.status === "recognizing text") onProgress(m.progress); }}); await worker.setParameters({tessedit_pageseg_mode: "6", preserve_interword_spaces: "1"}); }
    return (await worker.recognize(await prep(blob))).data.text;
  }
  /** Řádky textu ze screenshotu → [{datum, popis, n, mena}]. Datum platí pro další řádky, dokud nepřijde nové. */
  function parseShot(text, od, defCur){
    const C = "Kč|Kc|Ke|KČ|CZK|€|EUR|₾|GEL|\\$|USD|£|GBP|zł|PLN|Ft|HUF", N = "[+\\-−–]?\\s?(?:\\d{1,3}(?:[  .,]\\d{3})+|\\d+)(?:[.,]\\d{2})?";
    const re = new RegExp(`(?:(${C})\\s?)?(${N})\\s?(${C})?(?=\\s|$)`, "g"), out = []; let d = "", prev = "", sum = false;
    for(let ln of text.split("\n")){
      ln = ln.replace(/\s+/g, " ").trim(); if(!ln) continue; let hit = null;
      for(const m of ln.matchAll(re)) if((m[1] || m[3]) || /[.,]\d{2}$/.test(m[2])) if(!/^\d{1,2}[.:]\d{2}$/.test(m[2].trim()) || m[1] || m[3]) hit = m;
      const dt = date(ln, od), rest = hit ? (ln.slice(0, hit.index) + " " + ln.slice(hit.index + hit[0].length)).replace(/\s+/g, " ").trim() : ln;
      if(dt) d = dt;
      if(hit){
        const n = num(hit[2].replace(/\s/g, "")); if(isNaN(n) || !n){ prev = rest; continue; }
        const name = rest.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, "").replace(/\b\d{1,2}:\d{2}\b/, "").trim(), dayHead = dt && name.replace(/[\d.\s]/g, "").length < 12 && /^\d|^(dnes|včera)/i.test(rest);
        if(!dayHead) out.push({datum: d, popis: /\p{L}{2}/u.test(name) ? name : prev, n, mena: cur(hit[1] || hit[3]) || defCur, bezMeny: !(hit[1] || hit[3])});
        prev = "";
      } else if(!dt || ln.length > 20) prev = ln.replace(/^[^\p{L}\p{N}]+/gu, "");
    }
    return out;
  }
  return {decode, readCsv, date, amount, cur, guess, ocr, parseShot};
})();

/* ===================== záložka Výdaje ===================== */
const bezK = o => Object.entries(o).map(([c, x]) => `<small class="warn">+ ${Trip.money(x, c)} bez kurzu</small>`).join("");
function renderExp(){
  const t = S.trip, b = Trip.budget(t), e = Trip.expenses(t), lidi = t.meta.cestovatele, M = t.meta.mena || "", ed = canEdit(), z = v => v ? Trip.money(v) : `<span class="muted">–</span>`;
  const cells = (o, plan = true) => `<td class="n">${plan ? z(o.plan) : `<span class="muted">${ed ? "＋" : "–"}</span>`}${bezK(o.planBez)}</td>`, act = o => `<td class="n ${o.plan && o.skut > o.plan + .005 ? "neg" : ""}">${z(o.skut)}${bezK(o.skutBez)}</td>`;
  const tab = `<table class="bud"><thead><tr><th>${esc(M)}</th><th>Plán</th><th>Skutečnost</th></tr></thead>${b.skupiny.map(g => `<tbody><tr class="gr"><th>${g.nazev}</th>${cells(g).replace('class="n"', 'class="n b"')}${act(g).replace('class="n', 'class="n b')}</tr>
      ${g.rows.map(r => `<tr data-row="${esc(r.id)}"><td>${who(t.rozpocet.find(x => x.id === r.id))}${esc(r.nazev)}</td>${cells(r, r.maPlan).replace("<td", `<td data-plan="${esc(r.id)}"`)}${act(r).replace("<td", `<td data-skut="${esc(r.id)}"`)}</tr>`).join("")}</tbody>`).join("")}
    <tfoot><tr><th>Celkem</th>${cells(b.celkem).replace('class="n"', 'class="n b"')}${act(b.celkem).replace('class="n', 'class="n b')}</tr><tr><td>Zbývá z plánu</td><td class="n b ${b.celkem.plan - b.celkem.skut < -.005 ? "neg" : "pos"}" colspan="2">${b.celkem.plan ? Trip.money(b.celkem.plan - b.celkem.skut, M) : "–"}</td></tr></tfoot></table>`;
  const cizi = [...new Set([...t.vydaje, ...t.rozpocet].map(v => v.mena).filter(c => c && c !== M))], kz = t.meta.kurzy || {};
  const kurzy = cizi.length ? `<div class="card"><b>Kurzy</b> <span class="muted small">zadáváš ručně, jen pro přepočet v tabulce</span><div class="chips">${cizi.map(c => `<button data-kurz="${esc(c)}">${kz[c] ? `1 ${esc(M)} = ${Trip.money(kz[c])} ${esc(c)}` : `⚠️ doplnit kurz ${esc(c)}`}</button>`).join("")}</div></div>` : "";
  const curs = Object.keys(e.sum), bal = curs.map(c => `<table class="bal"><tr><th>${esc(c)}</th><th>zaplatil</th><th>podíl</th><th>saldo</th></tr>${lidi.map(p => { const pa = e.paid[p + "|" + c] || 0, ow = e.owe[p + "|" + c] || 0, s = pa - ow;
    return `<tr><td>${osoba(p)}</td><td>${Trip.money(pa)}</td><td>${Trip.money(ow)}</td><td class="${s >= 0 ? "pos" : "neg"}">${s >= 0 ? "+" : ""}${Trip.money(s)}</td></tr>`; }).join("")}${e.paid["?|" + c] ? `<tr><td>neuvedeno</td><td>${Trip.money(e.paid["?|" + c])}</td><td></td><td></td></tr>` : ""}</table>`).join("");
  $("#view").innerHTML = `<div class="pad">${ed ? `<div class="fbtn top"><button class="btn pri" id="vAdd">＋ Výdaj</button><label class="btn">📷 Screenshot<input type="file" id="vShot" accept="image/*" multiple hidden></label><label class="btn">📄 CSV<input type="file" id="vCsv" accept=".csv,.txt,text/csv,text/plain" hidden></label></div>` : ""}
    ${tab}${ed ? `<button class="btn sm" id="vRow">＋ Vlastní řádek</button>` : ""}${kurzy}
    <h2>Položky <small>${t.vydaje.length}</small></h2>${[...t.vydaje].sort((a, b) => String(b.datum || "").localeCompare(String(a.datum || ""))).map(expRow).join("") || `<p class="empty">Zatím žádné výdaje.</p>`}
    ${bal ? `<h2>Kdo komu</h2>${bal}` : ""}</div>`;
  const on = (id, ev, fn) => { const x = document.getElementById(id); if(x) x[ev] = fn; };
  on("vAdd", "onclick", () => editExp()); on("vRow", "onclick", () => editPlan(null));
  on("vShot", "onchange", x => importShot([...x.target.files])); on("vCsv", "onchange", x => x.target.files[0] && importCsv(x.target.files[0]));
  document.querySelectorAll("[data-row]").forEach(r => r.onclick = x => x.target.closest("[data-plan]") && ed ? editPlan(r.dataset.row) : openRow(r.dataset.row));
  document.querySelectorAll("[data-kurz]").forEach(k => k.onclick = () => ed && editKurz(k.dataset.kurz));
  bindExp();
}
const expRow = v => `<div class="card row" data-exp="${esc(v.id)}"><div>${who(v)}${esc(v.popis || "bez popisu")}<div class="muted small">${esc(Trip.fmtD(v.datum) || "bez data")} · ${esc((Trip.budget(S.trip).byId[Trip.rowOf(v)] || {}).nazev || "")} · ${v.zaplatil ? osoba(v.zaplatil) : "neuvedeno kdo"}${v.za_koho && v.za_koho.length ? " → " + v.za_koho.map(esc).join(", ") : ""}</div></div><b>${Trip.money(+v.castka || 0, v.mena || S.trip.meta.mena)}</b></div>`;
function bindExp(){ document.querySelectorAll("[data-exp]").forEach(x => x.onclick = () => canEdit() && editExp(x.dataset.exp)); }
const rowOpts = () => Trip.budget(S.trip).rows.map(r => [r.id, Trip.SKUPINY[r.skupina].split(" ")[0] + " " + r.nazev]);
const katOf = id => (Trip.budget(S.trip).byId[id] || {kat: "jine"}).kat;

/** Řádek rozpočtu: výdaje, které do něj patří. */
function openRow(id){
  const r = Trip.budget(S.trip).byId[id], l = S.trip.vydaje.filter(v => (Trip.budget(S.trip).byId[Trip.rowOf(v)] ? Trip.rowOf(v) : "ostatni-jine") === id); if(!r) return;
  openSheet(`<h3>${esc(r.nazev)}</h3><p>Plán <b>${r.maPlan ? Trip.money(r.plan, S.trip.meta.mena) : "–"}</b> · skutečnost <b>${Trip.money(r.skut, S.trip.meta.mena)}</b>${bezK(r.skutBez)}</p>${l.map(expRow).join("") || `<p class="muted">Zatím nic.</p>`}${canEdit() ? `<div class="fbtn"><button class="btn pri" id="rA">＋ Výdaj</button><button class="btn" id="rP">Upravit plán</button></div>` : ""}`);
  bindExp(); if($("#rA")){ $("#rA").onclick = () => editExp(null, id); $("#rP").onclick = () => editPlan(id); }
}
async function editPlan(id){
  const r = id ? Trip.budget(S.trip).byId[id] : null, x = id ? S.trip.rozpocet.find(y => y.id === id) : null, own = !id || r.vlastni;
  const val = {nazev: r ? r.nazev : "", skupina: r ? r.skupina : "ostatni", plan: x ? x.plan : null, mena: (x && x.mena) || S.trip.meta.mena};
  const f = await form(r ? `Plán – ${r.nazev}` : "Vlastní řádek rozpočtu", [...(own ? [{k: "nazev", label: "Název", req: true}, {k: "skupina", label: "Skupina", type: "sel", opts: Object.entries(Trip.SKUPINY)}] : []), {k: "plan", label: "Plánovaná částka", type: "num"}, {k: "mena", label: "Měna", type: "sel", opts: MENY()}], val, {actions: r && r.vlastni && !r.pocet ? [["del", "Smazat řádek", "bad"]] : []});
  if(!f) return; if(f.act === "del"){ if(await confirmDel(r.nazev)) await edit({op: "del", col: "rozpocet", id, popis: `smazán řádek rozpočtu ${r.nazev}`}); return; }
  const v = {...val, ...f.set}; if(!has(f.set)) return;
  await edit({op: "set", col: "rozpocet", id: id || Trip.newId("r"), novy: !x, set: {...(own ? {nazev: v.nazev, skupina: v.skupina} : {}), plan: v.plan, mena: v.mena}, popis: `plán ${v.nazev}: ${v.plan == null ? "zrušen" : Trip.money(v.plan, v.mena)}`});
}
async function editKurz(c){
  const M = S.trip.meta.mena, f = await form(`Kurz ${c}`, [{k: "k", label: `1 ${M} = kolik ${c}`, type: "num", req: true, hint: "podle banky nebo ČNB; použije se jen pro přepočet v tabulce"}], {k: (S.trip.meta.kurzy || {})[c]});
  if(!f || f.set.k == null) return; if(!(f.set.k > 0)) return toast("Kurz musí být větší než nula."); await edit({op: "kurz", mena: c, kurz: f.set.k, popis: `kurz 1 ${M} = ${Trip.money(f.set.k)} ${c}`});
}
async function editExp(id, row){
  const x = id ? S.trip.vydaje.find(v => v.id === id) : null; if(id && !x) return; const td = Trip.today(), m = S.trip.meta;
  const val = x ? {...x, radek: Trip.rowOf(x), mena: x.mena || m.mena, zaplatil: x.zaplatil || ""} : {datum: td, mena: localStorage.getItem("cesty_mena|" + currentKey()) || m.mena, radek: row || "jidlo", zaplatil: localStorage.getItem("cesty_platil|" + currentKey()) || "", za_koho: []};
  const f = await form(x ? "Upravit výdaj" : "Nový výdaj", [{k: "castka", label: "Částka", type: "num", req: true}, {k: "mena", label: "Měna", type: "sel", opts: [...new Set([...MENY(), val.mena])]}, {k: "popis", label: "Popis", req: true}, {k: "radek", label: "Řádek rozpočtu", type: "sel", opts: rowOpts()}, {k: "datum", label: "Datum", type: "date"},
    {k: "zaplatil", label: "Zaplatil(a)", type: "sel", opts: [["", "— neuvedeno —"], ...m.cestovatele]}, {k: "za_koho", label: "Za koho (nic = všichni)", type: "multi", opts: m.cestovatele}], val, {actions: x ? [["del", "Smazat", "bad"]] : []});
  if(!f) return; if(f.act === "del"){ if(await confirmDel(`${x.popis} ${Trip.money(x.castka, x.mena)}`)) await edit({op: "del", col: "vydaje", id, popis: `smazán výdaj ${x.popis} ${Trip.money(x.castka, x.mena)}`}); return; }
  const v = {...val, ...f.set}, set = x ? f.set : {datum: v.datum, popis: v.popis, castka: v.castka, mena: v.mena, radek: v.radek, zaplatil: v.zaplatil, za_koho: v.za_koho, zdroj: "rucne"}; if(!has(set)) return; if(set.radek) set.kategorie = katOf(set.radek);
  localStorage.setItem("cesty_mena|" + currentKey(), v.mena); localStorage.setItem("cesty_platil|" + currentKey(), v.zaplatil || "");
  await edit({op: "set", col: "vydaje", id: x ? id : Trip.newId("v"), novy: !x, set, popis: `${x ? "upraven" : "přidán"} výdaj ${v.popis} ${Trip.money(v.castka, v.mena)}`});
}

/* ===================== import: kontrola před uložením ===================== */
const sig = (d, n, c, p) => [d, Math.round(Math.abs(n) * 100), c, String(p || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 14)].join("|");
/** Tabulka k odsouhlasení. rows = [{datum, popis, n, mena, ne (důvod nezaškrtnutí)}]; záporné = výdaj, pokud soubor obsahuje obě znaménka. */
function review(title, rows, zdroj, note = "", back){
  const m = S.trip.meta, neg = rows.some(r => r.n < 0), have = new Set(S.trip.vydaje.map(v => sig(v.datum, +v.castka, v.mena || m.mena, v.popis)));
  rows = rows.map(r => ({...r, ne: r.ne || (neg && r.n > 0 ? "příjem" : have.has(sig(r.datum, r.n, r.mena, r.popis)) ? "už je zapsáno" : "")}));
  const opts = rowOpts(), cur = [...new Set([...MENY(), ...rows.map(r => r.mena)])];
  openSheet(`<h3>${esc(title)}</h3><p class="muted small">Nalezeno ${rows.length}. ${esc(note)} Zkontroluj částky; uloží se jen zaškrtnuté.</p>
    <div class="fld"><label for="iZ">Zaplatil(a)</label><select id="iZ"><option value="">— neuvedeno —</option>${m.cestovatele.map(p => `<option ${localStorage.getItem("cesty_platil|" + currentKey()) === p ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
    <label class="chk"><input type="checkbox" id="iAll"> vybrat vše</label>
    <div class="imp">${rows.map((r, i) => `<div class="ir" data-i="${i}"><input type="checkbox" class="ic" ${r.ne ? "" : "checked"} aria-label="uložit"><input class="ip1" value="${esc(r.popis)}" aria-label="popis"><input class="ia" inputmode="decimal" value="${esc(String(Math.abs(r.n)).replace(".", ","))}" aria-label="částka"><select class="im" aria-label="měna">${cur.map(c => `<option ${c === r.mena ? "selected" : ""}>${esc(c)}</option>`).join("")}</select><input type="date" class="idt" value="${esc(r.datum)}" aria-label="datum"><select class="iq" aria-label="řádek">${opts.map(([k, t]) => `<option value="${esc(k)}" ${k === Imp.guess(r.popis) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>${r.ne ? `<small class="warn">${esc(r.ne)}</small>` : ""}</div>`).join("")}</div>
    <p id="iS" class="b"></p><p class="ferr" id="iE" role="alert"></p><div class="fbtn stick"><button class="btn pri" id="iOk">Uložit</button>${back ? `<button class="btn" id="iB">Změnit sloupce</button>` : ""}<button class="btn" id="iX">Zrušit</button></div>`);
  const read = () => [...document.querySelectorAll(".ir")].filter(x => x.querySelector(".ic").checked).map(x => { const g = c => x.querySelector(c).value.trim(), src = rows[+x.dataset.i], raw = g(".ia"), n = raw === String(Math.abs(src.n)).replace(".", ",") ? Math.abs(src.n) : num(raw); return {popis: g(".ip1"), castka: n, mena: g(".im"), datum: g(".idt"), radek: g(".iq")}; });
  const total = () => { const l = read(), s = {}; for(const r of l) s[r.mena] = (s[r.mena] || 0) + Math.round((r.castka || 0) * 100); $("#iS").textContent = `Vybráno ${l.length}: ` + (Object.entries(s).map(([c, x]) => Trip.money(x / 100, c)).join(" · ") || "0"); };
  $("#sheet").oninput = e => { if(!$("#iS")) return; if(e.target.id === "iAll") document.querySelectorAll(".ic").forEach(c => c.checked = e.target.checked); total(); }; total();
  $("#iX").onclick = closeSheet; if(back) $("#iB").onclick = back;
  $("#iOk").onclick = async () => {
    const l = read(), z = $("#iZ").value; if(!l.length) return $("#iE").textContent = "Nic není vybráno."; if(l.some(r => !(r.castka > 0))) return $("#iE").textContent = "Některá vybraná částka není platné číslo.";
    if(l.some(r => !r.datum) && !confirmNoDate.ok){ confirmNoDate.ok = true; return $("#iE").textContent = "Některé výdaje nemají datum. Doplň ho, nebo ulož bez něj dalším klepnutím na Uložit."; } confirmNoDate.ok = false;
    if(z) localStorage.setItem("cesty_platil|" + currentKey(), z); const sum = $("#iS").textContent.replace(/^Vybráno /, ""); closeSheet();
    await edit({op: "bulk", col: "vydaje", zaznamy: l.map(r => ({id: Trip.newId("v"), set: {...r, kategorie: katOf(r.radek), zaplatil: z || null, za_koho: [], zdroj}})), popis: `import výdajů (${zdroj}) ${sum}`}); toast(`Přidáno výdajů: ${l.length}`);
  };
}
const confirmNoDate = {ok: false};
async function importCsv(file){
  if(file.size > 5e6) return toast("Soubor je moc velký."); let c; try{ c = Imp.readCsv(Imp.decode(await file.arrayBuffer())); }catch(e){ return toast("CSV nejde přečíst: " + e.message, 5000); } if(!c.body.length) return toast("V souboru nejsou žádné řádky.");
  const m = S.trip.meta;
  const go = map => {
    let bad = 0; const rows = c.body.map(r => {
      const a = Imp.amount(r[map.castka]); if(isNaN(a.n) || !a.n){ bad++; return null; } const d = Imp.date(r[map.datum], m.od), storno = r.some(x => /^(reverted|failed|declined|cancelled|zamítnut|zrušen|storno)/i.test(x));
      return {datum: d, popis: map.popis >= 0 ? r[map.popis] || "" : "", n: a.n, mena: (map.mena >= 0 && Imp.cur(r[map.mena])) || a.mena || m.mena, ne: storno ? "zrušená platba" : d && (d < m.od || d > m.do) ? "mimo termín cesty" : ""}; }).filter(Boolean);
    if(!rows.length){ toast("Ve zvoleném sloupci nejsou částky.", 4000); return pick(map); }
    review("Import CSV", rows, "csv", bad ? `Přeskočeno řádků bez částky: ${bad}.` : "", () => pick(map));
  };
  const pick = async map => { const o = [["-1", "— není —"], ...c.head.map((h, i) => [String(i), h || "Sloupec " + (i + 1)])], v = Object.fromEntries(Object.entries(map).map(([k, x]) => [k, String(x)]));
    const f = await form("Sloupce v CSV", [["datum", "Datum"], ["popis", "Popis / obchodník"], ["castka", "Částka"], ["mena", "Měna"]].map(([k, label]) => ({k, label, type: "sel", opts: o})), v, {save: "Pokračovat"}); if(!f) return; const n = Object.fromEntries(Object.entries({...v, ...f.set}).map(([k, x]) => [k, +x])); if(n.castka < 0){ toast("Vyber sloupec s částkou."); return pick(n); } go(n); };
  if(c.map.castka >= 0 && c.map.datum >= 0) go(c.map); else pick(c.map);
}
async function importShot(files){
  if(!files.length) return; openSheet(`<h3>Čtu screenshot…</h3><p id="oP" class="muted">Připravuji čtečku (při prvním použití se stáhne asi 6 MB).</p><p class="muted small">Obrázek zůstává v telefonu.</p>`); const rows = [];
  try{ for(let i = 0; i < files.length; i++){ const tx = await Imp.ocr(files[i], p => { if($("#oP")) $("#oP").textContent = `Obrázek ${i + 1} z ${files.length}: ${Math.round(p * 100)} %`; }); rows.push(...Imp.parseShot(tx, S.trip.meta.od, S.trip.meta.mena)); } }
  catch(e){ if($("#oP")){ closeSheet(); toast("Screenshot nejde přečíst: " + (e.message || e), 6000); } return; }
  if(!$("#oP")) return;                                      // uživatel čtení mezitím zavřel
  if(!rows.length){ closeSheet(); return toast("Na obrázku jsem nenašel žádné částky – zapiš výdaj ručně nebo zkus CSV.", 6000); }
  const seen = new Set(); review("Výdaje ze screenshotu", rows.filter(r => { const k = sig(r.datum, r.n, r.mena, r.popis); if(files.length > 1 && seen.has(k)) return false; seen.add(k); return true; }), "screenshot", rows.some(r => r.bezMeny) ? `U částek bez měny je doplněna ${S.trip.meta.mena}.` : "");
}
