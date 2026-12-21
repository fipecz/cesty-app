/* edit.js – úpravy v aplikaci Cesty: fronta změn a ukládání, formuláře, přesouvání tažením, fotky míst.
 *
 * Tok změny:  formulář / tažení → edit(op) → fronta v telefonu (IndexedDB, přežije zavření i výpadek signálu)
 *             → flush() → DriveStore.save(): vezme verzi z Disku, nanese změny, zálohuje do kos/, zapíše.
 * Používá trip.js (operace), store.js (Disk) a funkce z app.js (S, $, esc, toast, refresh).
 */
"use strict";

/* ===================== kdo upravuje (M / A / P) ===================== */
const LIDE = (window.CESTY_CONFIG || {}).OSOBY || ["M", "A", "P"];
const me = () => localStorage.getItem("cesty_kdo") || "";
/** Prefix autora poslední změny (nebo přidání) u bodu, místa, výdaje… */
function who(o){ const k = o && (o.zmenil || o.pridal); return k && k !== "Claude" ? `<span class="kdo k${esc(String(k).slice(0, 1))}" title="${esc((o.zmenil ? "změnil(a) " : "přidal(a) ") + k + (o.zmeneno ? " " + fmtTime(o.zmeneno) : ""))}">${esc(k)}</span>` : ""; }
/** Jméno cestovatele s barevným písmenem (M, A, P); ostatní jména beze změny. */
function osoba(n){ const k = String(n || "").slice(0, 1).toUpperCase(); return (LIDE.includes(k) ? `<span class="kdo k${esc(k)}">${esc(k)}</span>` : "") + esc(n); }
function fmtTime(iso){ const d = new Date(iso); return isNaN(d) ? "" : `${d.getDate()}. ${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
async function askWho(){
  const k = await ask("Kdo upravuje v tomto telefonu?", "Písmeno se zobrazí u každé tvé změny. Později ho změníš v ⚙ Nastavení.", LIDE.map(x => [x, x]));
  if(k) localStorage.setItem("cesty_kdo", k);
  return k;
}

/* ===================== fronta změn a ukládání ===================== */
const opsKey = rec => "ops|" + rec.ns + "|" + rec.key;
/* Kontrola po uložení: Disk neumí zápis zamknout, takže dva telefony ve stejný okamžik se mohou přepsat. Telefon si proto hodinu
 * pamatuje odeslané změny (rec.sent) a když v nové verzi z Disku chybí, vrátí je do fronty. Podle uid se žádná neprovede dvakrát. */
const sentKey = rec => "sent|" + rec.ns + "|" + rec.key, SENT_MS = 36e5;
const sentOps = rec => (rec.sent || []).filter(s => Date.now() - s.kdy < SENT_MS).map(s => s.op);
function lostOps(rec, text){ const l = sentOps(rec); if(!l.length) return []; const have = new Set([...(JSON.parse(text).zmeny || []).map(z => z.id), ...(rec.ops || []).map(o => o.uid)]); return l.filter(o => !have.has(o.uid)); }
const canEdit = () => !!(S.rec && S.rec.canEdit !== false);
/** Znovu sestaví zobrazenou cestu = uložený text + čekající změny. */
function rebuild(rec){
  const r = rec.ops && rec.ops.length ? Trip.applyOps(rec.text, rec.ops) : null;
  rec.t = Trip.normalize(r ? r.t : JSON.parse(rec.text)); if(S.rec === rec) S.trip = rec.t; return r;
}
async function saveLocal(rec){ await Cache.putTrip({key: rec.key, ns: rec.ns, folder: rec.folder, md5: rec.md5, dir: rec.dir, canEdit: rec.canEdit, text: rec.text, fetched: Date.now()}); }

/** Přidá změnu(y), hned je ukáže a naplánuje uložení. */
async function edit(ops){
  if(!canEdit()){ toast("Tuto cestu máš sdílenou jen pro čtení."); return false; }
  const rec = S.rec, kdo = me() || await askWho(); if(!kdo) return false;
  ops = (Array.isArray(ops) ? ops : [ops]).map(o => ({...o, uid: Trip.newId("z"), kdo, cas: new Date().toISOString()}));
  rec.ops = [...(rec.ops || []), ...ops];
  const r = rebuild(rec), bad = r ? r.failed.filter(o => ops.includes(o)) : [];
  if(bad.length){ rec.ops = rec.ops.filter(o => !bad.includes(o)); rebuild(rec); toast("Změnu nejde provést: " + bad[0].popis); }
  try{ await Cache.set(opsKey(rec), rec.ops); }catch(e){ toast("Změnu nejde uložit do telefonu – nezavírej aplikaci, dokud se neuloží na Disk.", 6000); }
  refresh(); planFlush(ops.some(o => /^del/.test(o.op)) ? 800 : 2500);
  return !bad.length;
}
function planFlush(ms = 2500){ clearTimeout(planFlush.h); planFlush.h = setTimeout(flushAll, ms); saveStatus(); }
const pendingCount = () => S.trips.reduce((n, r) => n + ((r.ops || []).length), 0);
function saveStatus(txt){
  const n = pendingCount();
  status(txt || (!n ? "" : S.store.kind === "local" ? "náhled – neukládá se" : S.store.hasToken() ? `ukládám ${n}…` : `neuloženo ${n} – ⟳`));
}
/** Uloží na Disk čekající změny všech cest. */
async function flushAll(){
  if(S.store.kind !== "drive" || flushAll.on) return;
  const todo = S.trips.filter(r => r.ops && r.ops.length); if(!todo.length) return saveStatus();
  if(!S.store.hasToken()){ S.needLogin = true; saveStatus(); return; }
  flushAll.on = true; let err = null, again = false, saved = false;
  for(const rec of todo){
    try{
      const batch = [...rec.ops]; let failed = [];
      const bk = "bak|" + rec.key, last = await Cache.get(bk).catch(() => 0), del = batch.some(o => /^del/.test(o.op));
      // záloha: vždy před přepsáním cizí verze a před mazáním; u vlastních po sobě jdoucích změn nejvýš jednou za 10 minut
      const res = await S.store.save(rec, text => { const r = Trip.applyOps(text, [...sentOps(rec).filter(o => !batch.some(b => b.uid === o.uid)), ...batch]); failed = r.failed.filter(o => batch.includes(o)); return r.text; }, foreign => foreign || del || !last || Date.now() - last > 6e5);
      if(res.bak) await Cache.set(bk, Date.now()).catch(() => {});
      rec.text = res.text; rec.md5 = res.md5; rec.ops = rec.ops.filter(o => !batch.includes(o));
      const ok = batch.filter(o => !failed.includes(o)), ids = new Set(ok.map(o => o.uid));
      rec.sent = [...(rec.sent || []).filter(s => Date.now() - s.kdy < SENT_MS && !ids.has(s.op.uid)), ...ok.map(op => ({op, kdy: Date.now()}))];
      await Cache.set(sentKey(rec), rec.sent).catch(() => {}); saved = true;
      await saveLocal(rec); await Cache.set(opsKey(rec), rec.ops); rebuild(rec);
      if(failed.length) toast("Neprovedeno (někdo mezitím změnil totéž): " + failed.map(o => o.popis).join("; "), 7000);
      else if(res.foreign) toast("Uloženo a sloučeno se změnami ostatních.");
      if(rec.ops.length) again = true;
    }catch(e){ err = e; if(e instanceof AuthError){ S.needLogin = true; break; } }
  }
  flushAll.on = false; refresh();
  if(saved){ clearTimeout(flushAll.chk); flushAll.chk = setTimeout(() => sync(true), 2500 + Math.random() * 2500); }   // ověřit, že zápis nikdo nepřepsal (náhodný odstup, ať se telefony znovu nestřetnou)
  if(err){ saveStatus(`neuloženo ${pendingCount()} – ⟳`); if(!(err instanceof AuthError)){ toast("Neuloženo, změny čekají v telefonu: " + err.message, 5000); clearTimeout(planFlush.h); planFlush.h = setTimeout(flushAll, 30000); } else toast("Pro uložení se přihlas (⟳). Změny čekají v telefonu.", 5000); }
  else { saveStatus("uloženo ✓"); setTimeout(() => { if(!pendingCount()) status(""); }, 2500); if(again) planFlush(500); }
}

/* ===================== spodní panel: dotaz a formulář ===================== */
function openSheet(html, onClose){ if(S.onClose){ const f = S.onClose; S.onClose = null; f(); } $("#sheet").innerHTML = `<div class="grip"></div>` + html; $("#sheet").classList.remove("hidden"); $("#scrim").classList.remove("hidden"); $("#sheet").scrollTop = 0; S.onClose = onClose || null; }
/** Dotaz s tlačítky [[hodnota, text, třída]]; zavření = null. */
function ask(title, text, buttons){
  return new Promise(res => {
    openSheet(`<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}<div class="fbtn">${buttons.map(([v, t, c], i) => `<button class="btn ${c || (i ? "" : "pri")}" data-v="${esc(v)}">${esc(t)}</button>`).join("")}</div>`, () => res(null));
    $("#sheet").querySelectorAll("[data-v]").forEach(b => b.onclick = () => { S.onClose = null; closeSheet(); res(b.dataset.v); });
  });
}
const confirmDel = (what, note = "") => ask("Smazat?", what + (note ? " – " + note : "") + " Předchozí verze zůstane v záloze (kos).", [["ano", "Smazat", "bad"], ["ne", "Zrušit"]]).then(v => v === "ano");
/** Číslo zapsané česky i anglicky („1 234,50“, „1,234.50“); NaN když to číslo není. */
function num(s){
  s = String(s == null ? "" : s).replace(/[\s\u00a0\u202f']/g, "").replace(/[−–]/g, "-"); if(!/^[+-]?[\d.,]+$/.test(s)) return NaN;
  const c = s.lastIndexOf(","), d = s.lastIndexOf(".");
  if(c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if(c >= 0) s = (s.match(/,/g).length > 1 || /^[+-]?[1-9]\d{0,2},\d{3}$/.test(s)) && !/^[+-]?0,/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if(d >= 0 && s.match(/\./g).length > 1) s = s.replace(/\./g, "");
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : NaN;
}
/** Formulář. f = {k, label, type, opts, req, hint}; vrací {set (jen změněná pole), act (stisknuté vedlejší tlačítko)} nebo null.
 *  type: text (výchozí) · area · num · date · time · dt · sel · bool · multi · pos (souřadnice) */
function form(title, fields, val = {}, {actions = [], top = "", ready, save = "Uložit"} = {}){
  const inp = f => {
    const v = val[f.k], id = "f_" + f.k, a = `id="${id}" name="${f.k}"`;
    if(f.type === "area") return `<textarea ${a} rows="3">${esc(v)}</textarea>`;
    if(f.type === "sel") return `<select ${a}>${f.opts.map(o => Array.isArray(o) ? o : [o, o]).map(([k, t]) => `<option value="${esc(k)}" ${String(v == null ? "" : v) === String(k) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
    if(f.type === "bool") return `<input type="checkbox" ${a} ${v ? "checked" : ""}>`;
    if(f.type === "multi") return `<span class="multi">${f.opts.map(o => `<label><input type="checkbox" name="${f.k}" value="${esc(o)}" ${(v || []).includes(o) ? "checked" : ""}> ${esc(o)}</label>`).join("")}</span>`;
    const t = {date: "date", time: "time", dt: "datetime-local"}[f.type] || "text";
    const shown = f.type === "pos" ? (v ? `${v.lat}, ${v.lon}` : "") : f.type === "num" ? (v == null ? "" : String(v).replace(".", ",")) : v;
    return `<input type="${t}" ${f.type === "num" ? 'inputmode="decimal"' : ""} ${a} value="${esc(shown)}" autocomplete="off">`;
  };
  return new Promise(res => {
    openSheet(`<h3>${esc(title)}</h3>${top}<form id="frm" novalidate>${fields.map(f => `<div class="fld ${f.type === "bool" ? "fb" : ""}"><label for="f_${f.k}">${esc(f.label)}${f.req ? " *" : ""}</label>${inp(f)}${f.hint ? `<small class="muted">${esc(f.hint)}</small>` : ""}</div>`).join("")}
      <p class="ferr" id="ferr" role="alert"></p><div class="fbtn"><button class="btn pri" type="submit">${esc(save)}</button><button class="btn" type="button" id="fX">Zrušit</button>${actions.map(([k, t, c]) => `<button class="btn ${c || ""}" type="button" data-act="${k}">${esc(t)}</button>`).join("")}</div></form>`, () => res(null));
    const el = $("#frm"), end = v => { S.onClose = null; closeSheet(); res(v); };
    const read = () => {
      const set = {};
      for(const f of fields){
        let v; const e = el.elements[f.k];
        if(f.type === "bool") v = e.checked;
        else if(f.type === "multi"){ v = [...el.querySelectorAll(`[name="${f.k}"]:checked`)].map(x => x.value); if(JSON.stringify(v) !== JSON.stringify(val[f.k] || [])) set[f.k] = v; continue; }
        else v = e.value.trim();
        if(f.req && !v) throw new Error("Doplň: " + f.label);
        if(f.type === "num" && v && e.value === e.defaultValue && typeof val[f.k] === "number") continue;   // nezměněné číslo nepřevádět znovu
        if(f.type === "num" && v){ const n = num(v); if(isNaN(n)) throw new Error(f.label + ": není číslo."); v = n; }
        if(f.type === "pos"){ const p = v ? Trip.parsePos(v) : null; if(v && !p) throw new Error("Souřadnice zadej jako „49.0685, 17.4597“ nebo vlož odkaz z Map."); if(JSON.stringify(p) !== JSON.stringify(val[f.k] || null)) set[f.k] = p; continue; }
        const old = val[f.k]; if(v === "" ? old != null && old !== "" : f.type === "bool" ? v !== !!old : v !== old) set[f.k] = v === "" ? null : v;
      }
      return set;
    };
    el.onsubmit = e => { e.preventDefault(); try{ end({set: read()}); }catch(x){ $("#ferr").textContent = x.message; $("#ferr").scrollIntoView({block: "center"}); } };
    $("#fX").onclick = () => end(null);
    el.querySelectorAll("[data-act]").forEach(b => b.onclick = () => end({act: b.dataset.act, set: {}}));
    if(ready) ready(el);
  });
}
const has = o => Object.keys(o).length > 0;

/* ===================== místa ===================== */
const dayOpts = (none = "— mimo program —") => [["", none], ...S.trip.dny.map((d, i) => [d.datum, `Den ${i + 1} · ${Trip.fmtD(d.datum)}${d.nazev ? " · " + d.nazev : ""}`])];
const dayName = datum => { const i = S.trip.dny.findIndex(d => d.datum === datum); return i < 0 ? "mimo program" : `Den ${i + 1}`; };
const itemName = it => it ? it.nazev || (S.trip.byId[it.misto] || {}).nazev || "bod" : "bod";

/** Přidání (id = null) nebo úprava místa. pre = předvyplnění {pos, den}. */
async function editPlace(id, pre = {}){
  const p = id ? S.trip.byId[id] : null; if(id && !p) return; const b = (p && p.bezlepek) || {};
  const val = p ? {...p, pos: Trip.hasPos(p) ? {lat: p.lat, lon: p.lon} : null, bl: b.uroven || "", blp: b.poznamka, blz: b.zdroj, blo: b.overeno} : {typ: "pamatka", bl: "", pos: null, den: pre.den || ""};
  const fields = [
    {k: "nazev", label: "Název", req: true}, {k: "typ", label: "Typ", type: "sel", opts: Object.entries(Trip.TYPY).map(([k, v]) => [k, v.ico + " " + v.txt])},
    ...(p ? [] : [{k: "den", label: "Zařadit do dne", type: "sel", opts: dayOpts()}, {k: "cas", label: "Čas", type: "time"}]),
    {k: "pos", label: "Souřadnice", type: "pos", hint: "„šířka, délka“ nebo odkaz z Google Maps / Mapy.com (ne zkrácený)"},
    {k: "adresa", label: "Adresa"}, {k: "oteviraci_doba", label: "Otevírací doba"}, {k: "cena", label: "Cena / vstupné"}, {k: "telefon", label: "Telefon"}, {k: "web", label: "Web"}, {k: "poznamka", label: "Poznámka", type: "area"},
    {k: "bl", label: "Bezlepek", type: "sel", opts: [["", "— neuvedeno —"], ...Object.entries(Trip.BL).map(([k, v]) => [k, v.txt])]}, {k: "blp", label: "Bezlepek – poznámka"}, {k: "blz", label: "Bezlepek – zdroj"}, {k: "blo", label: "Bezlepek – ověřeno dne", type: "date"},
  ];
  const top = `<div class="find"><input type="search" id="gq" placeholder="Najít místo na mapě (název, město)…"><button type="button" class="btn" id="gb">Najít</button></div><div id="gr"></div>`;
  const r = await form(p ? "Upravit místo" : "Nové místo", fields, val, {top, actions: p ? [["del", "Smazat místo", "bad"]] : [], ready: el => {
    if(pre.pos) el.elements.pos.value = `${pre.pos.lat}, ${pre.pos.lon}`;
    $("#gq").onkeydown = e => { if(e.key === "Enter"){ e.preventDefault(); $("#gb").click(); } };
    $("#gb").onclick = async () => {
      const q = $("#gq").value.trim(); if(!q) return; $("#gr").textContent = "Hledám…";
      try{
        const res = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({q, format: "jsonv2", limit: 6, "accept-language": "cs", countrycodes: (S.trip.meta.zeme || []).join(",").toLowerCase()}));
        const l = await res.json(); $("#gr").innerHTML = l.length ? l.map((x, i) => `<button type="button" class="gres" data-g="${i}">${esc(x.display_name)}</button>`).join("") + `<small class="muted">Data © OpenStreetMap</small>` : `<p class="muted">Nic nenalezeno – vlož souřadnice ručně.</p>`;
        $("#gr").querySelectorAll("[data-g]").forEach(bt => bt.onclick = () => { const x = l[+bt.dataset.g], f = el.elements; if(!f.nazev.value) f.nazev.value = x.name || q; f.pos.value = `${(+x.lat).toFixed(6)}, ${(+x.lon).toFixed(6)}`; if(!f.adresa.value) f.adresa.value = x.display_name; $("#gr").innerHTML = ""; });
      }catch(e){ $("#gr").innerHTML = `<p class="muted">Hledání teď nefunguje (offline?).</p>`; }
    };
  }});
  if(!r) return;
  if(r.act === "del"){
    if(S.trip.dny.some(d => d.polozky.some(x => x.misto === id)) || S.trip.ubytovani.some(u => u.misto === id)) return toast("Místo je v programu nebo v ubytování – nejdřív ho odtud odeber.", 4000);
    if(await confirmDel(p.nazev)) await edit({op: "del", col: "mista", id, popis: `smazáno místo ${p.nazev}`});
    return;
  }
  const {pos, bl, blp, blz, blo, den, cas, ...set} = r.set;
  if("pos" in r.set){ set.lat = pos ? pos.lat : null; set.lon = pos ? pos.lon : null; }
  if("bl" in r.set || "blp" in r.set || "blz" in r.set || "blo" in r.set){
    const n = {...b}, g = {uroven: bl, poznamka: blp, zdroj: blz, overeno: blo};
    for(const k in g) if(g[k] !== undefined){ if(g[k] === null) delete n[k]; else n[k] = g[k]; }
    set.bezlepek = n.uroven ? n : null;
  }
  if(p){ if(has(set)) await edit({op: "set", col: "mista", id, set, popis: `upraveno místo ${set.nazev || p.nazev}`}); return; }
  if(!set.typ) set.typ = val.typ;
  const nid = Trip.newId(set.nazev), d = den === undefined ? val.den : den, ops = [{op: "set", col: "mista", id: nid, novy: true, set, popis: `přidáno místo ${set.nazev}`}];
  if(d) ops.push({op: "item", id: Trip.newId("b"), novy: true, den: d, set: {misto: nid, ...(cas ? {cas} : {})}, popis: `${set.nazev} → ${dayName(d)}`});
  await edit(ops);
}

/** Přidání nebo úprava bodu programu. */
async function editItem(id, den){
  const f = id ? Trip.findItem(S.trip, id) : null; if(id && !f) return; const it = f ? f.it : {}, dop = it.doprava || {};
  const val = {...it, misto: it.misto || "", dz: dop.zpusob || "", dm: dop.min, dk: dop.km, dp: dop.poznamka, den: f ? f.d.datum : den};
  const places = [...S.trip.mista].sort((a, b) => a.nazev.localeCompare(b.nazev, "cs"));
  const r = await form(f ? "Upravit bod programu" : "Přidat bod do programu", [
    {k: "misto", label: "Místo", type: "sel", opts: [["", "— bez místa (jen název) —"], ...places.map(p => [p.id, (Trip.TYPY[p.typ] || Trip.TYPY.jine).ico + " " + p.nazev])]},
    {k: "nazev", label: "Vlastní název", hint: "nepovinné, když je vybrané místo"},
    {k: "den", label: "Den", type: "sel", opts: dayOpts().slice(1)}, {k: "cas", label: "Čas", type: "time"}, {k: "trvani_min", label: "Trvání (min)", type: "num"}, {k: "poznamka", label: "Poznámka", type: "area"}, {k: "hotovo", label: "Hotovo", type: "bool"},
    {k: "dz", label: "Přejezd k dalšímu bodu", type: "sel", opts: [["", "—"], ...Object.entries({pesky: "pěšky", auto: "auto", mhd: "MHD", vlak: "vlak", kolo: "kolo", lod: "loď", let: "let", taxi: "taxi"}).map(([k, t]) => [k, Trip.ZPUSOB[k] + " " + t])]},
    {k: "dm", label: "Přejezd – minut", type: "num"}, {k: "dk", label: "Přejezd – km", type: "num"}, {k: "dp", label: "Přejezd – poznámka"},
  ], val, {actions: f ? [["del", "Odebrat z programu", "bad"]] : [["nove", "＋ Úplně nové místo"]]});
  if(!r) return;
  if(r.act === "nove") return editPlace(null, {den});
  if(r.act === "del"){ if(await confirmDel(itemName(it), "bod zmizí z programu, místo v seznamu zůstane.")) await edit({op: "delItem", id, popis: `${itemName(it)} odebráno z programu (${dayName(f.d.datum)})`}); return; }
  const {dz, dm, dk, dp, den: nd, ...set} = r.set, name = set.nazev || (S.trip.byId[set.misto || it.misto] || {}).nazev || it.nazev;
  if(!name) return toast("Vyber místo nebo napiš název.");
  if(["dz", "dm", "dk", "dp"].some(k => k in r.set)){
    const n = {...dop}; delete n.overit; const g = {zpusob: dz, min: dm, km: dk, poznamka: dp};
    for(const k in g) if(g[k] !== undefined){ if(g[k] === null) delete n[k]; else n[k] = g[k]; }
    set.doprava = n.zpusob ? n : null;
  }
  if(!f){ await edit({op: "item", id: Trip.newId("b"), novy: true, den: nd || den, set, popis: `přidáno ${name} (${dayName(nd || den)})`}); return; }
  const ops = []; if(has(set)) ops.push({op: "item", id, set, popis: `upraven bod ${name}`});
  if(nd) ops.push({op: "move", id, den: nd, pred: null, popis: `${name}: ${dayName(f.d.datum)} → ${dayName(nd)}`});
  if(ops.length) await edit(ops);
}
async function editDay(datum){
  const d = S.trip.dny.find(x => x.datum === datum); if(!d) return;
  const r = await form(`${dayName(datum)} · ${Trip.fmtD(datum)}`, [{k: "nazev", label: "Název dne"}, {k: "poznamka", label: "Poznámka", type: "area"},
    {k: "ubytovani", label: "Kde se spí", type: "sel", opts: [["", "—"], ...S.trip.ubytovani.map(u => [u.id, (S.trip.byId[u.misto] || {}).nazev || u.id])]},
    {k: "na", label: "Přesunout program na den", type: "sel", opts: [["", "— nechat —"], ...dayOpts().slice(1).filter(o => o[0] !== datum)]}], {...d, na: "", ubytovani: d.ubytovani || ""}, {actions: [["sort", "Seřadit podle času"]]});
  if(!r) return;
  if(r.act === "sort") return edit({op: "sortDay", den: datum, popis: `${dayName(datum)} seřazen podle času`});
  const {na, ...set} = r.set; if(has(set)) await edit({op: "day", den: datum, set, popis: `upraven ${dayName(datum)}`}); if(na) await moveDay(datum, na);
}

/* ===================== přesuny ===================== */
async function moveItem(id, den, pred){
  const f = Trip.findItem(S.trip, id); if(!f) return; const a = f.d.polozky;
  if(f.d.datum === den && (pred === id || (a[f.i + 1] ? a[f.i + 1].id : null) === (pred || null))) return;   // stejné místo
  await edit({op: "move", id, den, pred: pred || null, popis: f.d.datum === den ? `${itemName(f.it)}: změna pořadí (${dayName(den)})` : `${itemName(f.it)}: ${dayName(f.d.datum)} → ${dayName(den)}`});
}
async function moveDay(z, na){
  if(!z || !na || z === na) return;
  const fix = Trip.fixedTransport(S.trip, z, na);
  if(fix.length && (await ask("Přesunout den i s pevnou dopravou?", "V dotčených dnech je rezervovaná doprava, její termín se nepřesune: " + fix.map(x => `${Trip.fmtD(x.odjezd.slice(0, 10))} ${x.odkud || ""} → ${x.kam || ""}`).join("; ") + ".", [["ano", "Přesto přesunout"], ["ne", "Zrušit"]])) !== "ano") return refresh();
  await edit({op: "moveDay", z, na, popis: `program ${dayName(z)} (${Trip.fmtD(z)}) přesunut na ${Trip.fmtD(na)}`});
}
/** Tažení za úchyt ⠿ prstem i myší. Úchyt má data-h="item|day|place"; bod data-item, místo mimo program data-upl, den data-den ("" = mimo program). */
function initDrag(){
  let D = null;
  const clear = () => document.querySelectorAll(".dropin").forEach(x => x.classList.remove("dropin"));
  const rowsOf = g => [...g.querySelectorAll("[data-item]")].filter(x => x.closest("[data-den]") === g && x !== D.el);
  const move = () => {
    D.ghost.style.transform = `translate(${D.x + 12}px,${D.y - 18}px)`; clear();
    const at = document.elementFromPoint(D.x, D.y), g = at && at.closest("[data-den]"); D.den = null; D.pred = null; D.line.remove();
    if(!g || (D.kind === "day" && !g.dataset.den)) return;
    D.den = g.dataset.den; g.classList.add("dropin"); if(D.kind === "day" || !D.den) return;
    const rows = rowsOf(g), nx = rows.find(r => { const b = r.getBoundingClientRect(); return b.height && D.y < b.top + b.height / 2; }); D.pred = nx ? nx.dataset.item : null;
    if(nx) nx.before(D.line); else if(rows.length) rows[rows.length - 1].after(D.line); else (g.querySelector("[data-list]") || g).append(D.line);
  };
  const scroll = () => {   // posouvání stránky / panelu u okraje
    if(!D) return; const box = D.box, r = box ? box.getBoundingClientRect() : {top: 110, bottom: innerHeight}, k = D.y < r.top + 50 ? -9 : D.y > r.bottom - 60 ? 9 : 0;
    if(k){ if(box) box.scrollTop += k; else scrollBy(0, k); move(); } D.raf = requestAnimationFrame(scroll);
  };
  const end = ok => {
    if(!D) return; const d = D; D = null; cancelAnimationFrame(d.raf); d.ghost.remove(); d.line.remove(); clear(); d.el.classList.remove("dragged"); document.body.classList.remove("dragging", "dragday"); S.drag = false;
    if(ok && d.den !== null){
      if(d.kind === "day"){ if(d.den !== d.id) return moveDay(d.id, d.den); }
      else if(d.kind === "place"){ if(d.den) return edit({op: "item", id: Trip.newId("b"), novy: true, den: d.den, pred: d.pred, set: {misto: d.id}, popis: `${(S.trip.byId[d.id] || {}).nazev} → ${dayName(d.den)}`}); }
      else if(d.den) return moveItem(d.id, d.den, d.pred);
      else { const f = Trip.findItem(S.trip, d.id); if(f) return edit({op: "delItem", id: d.id, popis: `${itemName(f.it)} vyřazeno z programu (${dayName(f.d.datum)})`}); }
    }
    if(S.dirty) refresh();
  };
  document.addEventListener("pointerdown", e => {
    const h = e.target.closest("[data-h]"); if(!h || D || e.button > 0) return; e.preventDefault();
    const kind = h.dataset.h, el = h.closest(kind === "day" ? "[data-den]" : kind === "place" ? "[data-upl]" : "[data-item]"); if(!el) return;
    const ghost = document.createElement("div"); ghost.className = "ghost"; ghost.textContent = h.dataset.t || "přesun"; document.body.append(ghost);
    const line = document.createElement("div"); line.className = "dropline";
    D = {kind, el, id: kind === "day" ? el.dataset.den : kind === "place" ? el.dataset.upl : el.dataset.item, ghost, line, x: e.clientX, y: e.clientY, den: null, pred: null, box: h.closest(".dpanel"), pid: e.pointerId};
    S.drag = true; el.classList.add("dragged"); document.body.classList.add("dragging");
    if(kind === "day" && !D.box){ document.body.classList.add("dragday"); scrollBy(0, el.getBoundingClientRect().top - e.clientY + 20); }   // sbalí programy, ať jsou vidět všechny dny
    move(); D.raf = requestAnimationFrame(scroll);
  });
  document.addEventListener("pointermove", e => { if(D && e.pointerId === D.pid){ D.x = e.clientX; D.y = e.clientY; move(); } });
  document.addEventListener("pointerup", e => { if(D && e.pointerId === D.pid) end(true); });
  document.addEventListener("pointercancel", e => { if(D && e.pointerId === D.pid) end(false); });
  document.addEventListener("keydown", e => { if(e.key === "Escape"){ if(D) end(false); else if(!$("#sheet").classList.contains("hidden")) closeSheet(); } });
  document.addEventListener("click", e => { if(e.target.closest("[data-h]")){ e.preventDefault(); e.stopPropagation(); } }, true);
}
const grab = (kind, title) => canEdit() ? `<span class="grab" data-h="${kind}" data-t="${esc(title)}" title="Přesunout tažením" aria-hidden="true">⠿</span>` : "";

/* ===================== fotky míst ===================== */
/** Malé foto místa: mista[].foto = {url, zdroj, autor} (web) nebo {drive, soubor} (vlastní ve foto/ na Disku); bez fotky ikona typu. */
function thumb(p, cls = ""){
  const ty = Trip.TYPY[p.typ] || Trip.TYPY.jine, f = p.foto, ico = `<span class="th ${cls}" style="--tc:${ty.clr}">${ty.ico}`;
  if(f && /^https:\/\//.test(f.url || "")) return `${ico}<img src="${esc(f.url)}" alt="" loading="lazy" ${/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(f.url) ? 'crossorigin="anonymous"' : 'referrerpolicy="no-referrer"'}></span>`;
  if(f && f.soubor) return `${ico}<img data-foto="${esc(p.id)}" alt=""></span>`;
  return ico + "</span>";
}
const blobUrls = {};
/** Vlastní fotka podle odkazu: id místa, nebo „den|soubor“ u fotky dne. */
function fotoOf(id){ if(!S.trip) return null; if(!id.includes("|")) return (S.trip.byId[id] || {}).foto || null; const [den, s] = id.split("|"), d = S.trip.dny.find(x => x.datum === den); return d && (d.fotky || []).find(f => f.soubor === s) || null; }
/** Dotáhne vlastní fotky z telefonu (cache) nebo z Disku a odstraní nenačtené obrázky (zůstane ikona). */
function loadThumbs(root = document){
  root.querySelectorAll(".th img, img[data-foto]").forEach(async im => {
    im.onerror = () => { if(im.crossOrigin){ const u = im.src; im.removeAttribute("crossorigin"); im.src = ""; im.src = u; } else im.remove(); };   /* server bez CORS: zobrazit aspoň bez offline kopie */
    const id = im.dataset.foto; if(!id || im.src) return;
    const rec = S.rec, f = fotoOf(id); if(!f) return; const k = rec.key + "|" + f.soubor;
    try{
      if(!blobUrls[k]){ let b = await Cache.getPhoto(k).catch(() => null); if(!b){ b = await S.store.photo(rec, f); await Cache.putPhoto(k, b).catch(() => {}); } blobUrls[k] = URL.createObjectURL(b); }
      im.src = blobUrls[k]; im.removeAttribute("data-wait");
    }catch(e){ im.remove(); }
  });
}
/** Fotky z cesty ke dni: zmenší, nahraje do foto/ na Disku a připojí ke dni. */
async function addDayPhotos(den, files){
  if(!files.length) return; if(S.store.kind !== "drive" || !S.store.hasToken()) return toast("Fotky se ukládají na Disk – nejdřív se přihlas (⟳).", 4000);
  if(!me() && !await askWho()) return; const rec = S.rec, ops = [];
  for(let i = 0; i < files.length; i++) try{
    toast(`Nahrávám fotku ${i + 1} z ${files.length}…`, 60000); const b = await resizeImage(files[i], 1600), soubor = `${den}_${Date.now().toString(36)}${i}.jpg`, f = await S.store.uploadPhoto(rec, soubor, b);
    await Cache.putPhoto(rec.key + "|" + soubor, b).catch(() => {}); ops.push({op: "foto", den, foto: {drive: f.id, soubor}, popis: `fotka: ${dayName(den)}`});
  }catch(e){ toast("Fotku nejde nahrát: " + e.message, 5000); }
  if(ops.length && S.rec === rec){ await edit(ops); toast(`Přidáno fotek: ${ops.length}`); }
}
function openPhoto(den, soubor){
  openSheet(`<img class="full" data-foto="${esc(den + "|" + soubor)}" alt="Fotka, ${esc(dayName(den))}"><div class="fbtn"><button class="btn pri" id="gX">Zavřít</button>${canEdit() ? `<button class="btn bad" id="gD">Odebrat</button>` : ""}</div>`); loadThumbs($("#sheet"));
  $("#gX").onclick = closeSheet; if($("#gD")) $("#gD").onclick = async () => { if(await confirmDel("Fotka zmizí z cesty", "soubor na Disku zůstane.")) edit({op: "delFoto", den, soubor, popis: `odebrána fotka: ${dayName(den)}`}); };
}
async function resizeImage(blob, max, quality = 0.82){
  const bmp = await createImageBitmap(blob, {imageOrientation: "from-image"}), sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bmp.width * sc)); c.height = Math.max(1, Math.round(bmp.height * sc));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Obrázek nejde převést")), "image/jpeg", quality));
}
const plain = h => { const d = new DOMParser().parseFromString(String(h || ""), "text/html"); return d.body.textContent.trim().slice(0, 80); };
/** Výběr fotky: vlastní z telefonu, nebo z Wikimedia Commons (v okolí souřadnic a podle názvu). */
function editPhoto(id){
  const p = S.trip.byId[id]; if(!p) return;
  openSheet(`<h3>Foto · ${esc(p.nazev)}</h3><div class="fbtn"><label class="btn pri">Vlastní fotka<input type="file" id="phF" accept="image/*" hidden></label>${p.foto ? `<button class="btn bad" id="phD">Odebrat fotku</button>` : ""}</div>
    <div class="find"><input type="search" id="phQ" value="${esc(p.nazev.replace(/\s*\(.*?\)/g, ""))}"><button class="btn" id="phB">Hledat</button></div><div id="phR" class="phg"></div><p class="muted small">Volné fotky z Wikimedia Commons. Zkontroluj, že je na fotce opravdu toto místo.</p>`);
  const save = (foto, t) => { closeSheet(); return edit({op: "set", col: "mista", id, set: {foto}, popis: `${t}: ${p.nazev}`}); };
  if($("#phD")) $("#phD").onclick = () => save(null, "odebrána fotka");
  $("#phF").onchange = async e => {
    const file = e.target.files[0]; if(!file) return;
    if(S.store.kind !== "drive" || !S.store.hasToken()) return toast("Vlastní fotka se ukládá na Disk – nejdřív se přihlas (⟳).", 4000);
    try{ toast("Nahrávám fotku…", 20000); const b = await resizeImage(file, 900), name = `misto-${id}_${Date.now().toString(36)}.jpg`, f = await S.store.uploadPhoto(S.rec, name, b); await Cache.putPhoto(S.rec.key + "|" + name, b).catch(() => {}); toast("Fotka nahrána"); await save({drive: f.id, soubor: name}, "foto místa"); }
    catch(x){ toast("Fotku nejde nahrát: " + x.message, 5000); }
  };
  const find = async () => {
    const q = $("#phQ").value.trim(), box = $("#phR"); box.textContent = "Hledám…";
    const api = par => fetch("https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({action: "query", format: "json", origin: "*", prop: "imageinfo", iiprop: "url|extmetadata|mime", iiurlwidth: 330, iiextmetadatafilter: "Artist|LicenseShortName", ...par})).then(r => r.json()).then(j => Object.values((j.query && j.query.pages) || {}).sort((a, b) => a.index - b.index));
    try{
      const jobs = [q ? api({generator: "search", gsrnamespace: 6, gsrlimit: 12, gsrsearch: q}) : [], Trip.hasPos(p) ? api({generator: "geosearch", ggsnamespace: 6, ggslimit: 12, ggsradius: 400, ggscoord: p.lat + "|" + p.lon}) : []];
      const seen = new Set(), l = (await Promise.all(jobs)).flat().filter(x => { const i = x.imageinfo && x.imageinfo[0]; if(!i || !/^image\/(jpeg|png|webp)/.test(i.mime) || !i.thumburl || seen.has(x.title)) return false; seen.add(x.title); return true; });
      if(!document.body.contains(box)) return;
      box.innerHTML = l.length ? l.map((x, i) => `<button data-i="${i}" title="${esc(x.title.replace(/^File:/, ""))}"><img src="${esc(x.imageinfo[0].thumburl)}" alt="${esc(x.title)}" loading="lazy" crossorigin="anonymous"></button>`).join("") : `<p class="muted">Nic nenalezeno – zkus jiný název nebo nahraj vlastní fotku.</p>`;
      box.querySelectorAll("[data-i]").forEach(b => b.onclick = () => { const i = l[+b.dataset.i].imageinfo[0], m = i.extmetadata || {}; save({url: i.thumburl.split("?")[0], zdroj: i.descriptionurl, autor: [plain((m.Artist || {}).value), plain((m.LicenseShortName || {}).value)].filter(Boolean).join(", ")}, "foto místa"); });
    }catch(e){ box.innerHTML = `<p class="muted">Hledání fotek teď nefunguje (offline?).</p>`; }
  };
  $("#phB").onclick = find; $("#phQ").onkeydown = e => { if(e.key === "Enter") find(); }; find();
}

/* ===================== ostatní záznamy (ubytování, doprava, balení, info) ===================== */
/** Obecné přidání / úprava / smazání záznamu v kolekci. */
async function editRec(col, id, title, fields, defs, nameOf, extra){
  const x = id ? S.trip[col].find(y => y.id === id) : null; if(id && !x) return;
  const r = await form((x ? "Upravit – " : "Přidat – ") + title, fields, x || defs, {actions: x ? [["del", "Smazat", "bad"]] : []}); if(!r) return;
  const nm = o => String(nameOf(o) || title);
  if(r.act === "del"){ if(await confirmDel(nm(x))) await edit({op: "del", col, id, popis: `smazáno (${title}): ${nm(x)}`}); return; }
  const set = x ? r.set : {...Object.fromEntries(Object.entries(defs || {}).filter(([, v]) => v !== "" && v != null)), ...r.set}; if(extra) extra(set, x); if(!has(set)) return;
  await edit({op: "set", col, id: x ? id : Trip.newId(col.slice(0, 2)), novy: !x, set, popis: `${x ? "upraveno" : "přidáno"} (${title}): ${nm({...x, ...set})}`});
}
const MENY = () => [...new Set([S.trip.meta.mena, "CZK", "EUR", ...Object.keys(S.trip.meta.kurzy || {}), "USD", "GBP", "PLN", "HUF", "GEL"].filter(Boolean))];
function editStay(id){
  const pl = S.trip.mista.filter(p => p.typ === "ubytovani"); if(!pl.length) return toast("Nejdřív v Místech přidej místo typu Ubytování.", 4000);
  return editRec("ubytovani", id, "ubytování", [{k: "misto", label: "Místo", type: "sel", opts: pl.map(p => [p.id, p.nazev])}, {k: "od", label: "Od", type: "date", req: true}, {k: "do", label: "Do", type: "date", req: true}, {k: "checkin", label: "Check-in", type: "time"}, {k: "checkout", label: "Check-out", type: "time"},
    {k: "rezervace", label: "Rezervace"}, {k: "kontakt", label: "Telefon"}, {k: "cena", label: "Cena", type: "num"}, {k: "mena", label: "Měna", type: "sel", opts: ["", ...MENY()]}, {k: "zaplaceno", label: "Zaplaceno", type: "bool"}, {k: "poznamka", label: "Poznámka", type: "area"}],
    {misto: pl[0].id, od: S.trip.meta.od, do: S.trip.meta.do, mena: S.trip.meta.mena}, o => (S.trip.byId[o.misto] || {}).nazev);
}
function editTransport(id){
  return editRec("doprava", id, "doprava", [{k: "typ", label: "Typ", type: "sel", opts: [["let", "✈️ let"], ["vlak", "🚆 vlak"], ["bus", "🚌 bus"], ["auto", "🚗 auto"], ["lod", "⛴️ loď"], ["pujcovna", "🔑 půjčovna"], ["jine", "🧭 jiné"]]}, {k: "odkud", label: "Odkud"}, {k: "kam", label: "Kam"}, {k: "odjezd", label: "Odjezd", type: "dt"}, {k: "prijezd", label: "Příjezd", type: "dt"},
    {k: "cislo", label: "Číslo spoje"}, {k: "rezervace", label: "Rezervace"}, {k: "cena", label: "Cena", type: "num"}, {k: "mena", label: "Měna", type: "sel", opts: ["", ...MENY()]}, {k: "poznamka", label: "Poznámka", type: "area"}], {typ: "auto", mena: S.trip.meta.mena}, o => `${o.odkud || ""} → ${o.kam || ""}`);
}
function editPack(id, komu){
  const kat = [...new Set([...S.trip.baleni.map(b => b.kategorie || "Ostatní"), "Ostatní"])];
  return editRec("baleni", id, "balení", [{k: "polozka", label: "Položka", req: true}, {k: "kategorie", label: "Kategorie", type: "sel", opts: kat}, {k: "kdo", label: "Kdo", type: "sel", opts: [["kazdy", "každý zvlášť"], ["vsichni", "společná věc – stačí jednou"], ...S.trip.meta.cestovatele]}, {k: "pocet", label: "Počet", type: "num"}], {kategorie: kat[0], kdo: komu || "kazdy", zdroj: "uzivatel"}, o => o.polozka);
}
