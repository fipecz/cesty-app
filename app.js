/* app.js – UI aplikace Cesty (seznam cest, itinerář, mapa, místa, ubytování a doprava, balení, výdaje, info).
 * Data z Google Disku (DriveStore) nebo z lokálních souborů (vývoj, úpravy jen jako náhled).
 * Úpravy, ukládání a tažení jsou v edit.js, záložka Výdaje ve vydaje.js.
 */
"use strict";
const APP_VERSION = "0.4.2";
const CFG = window.CESTY_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const TABS = [["itin", "Itinerář"], ["mapa", "Mapa"], ["mista", "Místa"], ["ubyt", "Ubytování a doprava"], ["baleni", "Balení"], ["vydaje", "Výdaje"], ["info", "Info"]];

/* Zdroj dat: na localhostu výchozí lokální soubory, jinde Google Disk; volba v Nastavení se pamatuje. */
const IS_DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const STORES = {drive: () => new DriveStore(CFG), local: () => new LocalStore(localBase(), CFG.LOCAL_DIRS || ["cesty/"])};
const S = {store: STORES[localStorage.getItem("cesty_src") || (IS_DEV ? "local" : "drive")](), trips: [], trip: null, tab: "itin", q: "", mapSel: new Set(), mapRest: false, mapWide: null, mapBl: false, rec: null, onClose: null, drag: false, dirty: false, shown: "", placeType: "", map: null, needLogin: false};

function toast(msg, ms = 2500){ const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), ms); }
function status(s){ $("#bStatus").textContent = s || ""; }

/* ===================== data ===================== */
async function loadCached(){
  const ns = S.store.kind, recs = (await Cache.allTrips().catch(() => [])).filter(r => (r.ns || "local") === ns);
  S.trips = [];
  for(const r of recs) try{ r.ns = ns; r.ops = (await Cache.get(opsKey(r)).catch(() => null)) || []; r.sent = (await Cache.get(sentKey(r)).catch(() => null)) || []; rebuild(r); S.trips.push(r); }catch(e){}
}
/** Načte cesty; quiet = tichá kontrola na pozadí (jiný telefon mohl něco změnit). */
async function sync(quiet){
  if(S.store.kind === "drive" && !S.store.hasToken()){ if(quiet === true) return; S.needLogin = true; route(); saveStatus(); return; }
  if(sync.on) return; sync.on = true;
  if(quiet !== true) status("načítám…");
  let news = "";
  try{
    const ns = S.store.kind, list = await S.store.listTrips(), out = [], errs = [];
    const old = Object.fromEntries(S.trips.map(r => [r.key, r]));
    for(const f of list){
      const prev = old[f.key];
      try{
        if(prev && ((f.md5 && prev.md5 === f.md5) || (ns === "local" && prev.ops.length))){ prev.canEdit = f.canEdit; prev.dir = f.dir; out.push(prev); continue; }   // beze změny – nestahovat znovu
        const text = await S.store.readTrip(f), rec = prev || {key: f.key, ns, ops: []}, seen = prev ? new Set(prev.t.zmeny.map(z => z.id)) : null;
        const lost = lostOps(rec, text); if(lost.length){ rec.ops = [...lost, ...rec.ops]; await Cache.set(opsKey(rec), rec.ops).catch(() => {}); }   // změnu přepsal jiný telefon → znovu do fronty
        const t0 = rec.text; rec.text = text; try{ rebuild(rec); }catch(e){ rec.text = t0; throw e; }
        Object.assign(rec, {folder: f.folder, md5: f.md5, dir: f.dir, canEdit: f.canEdit}); await saveLocal(rec); out.push(rec);
        if(seen){ const n = rec.t.zmeny.filter(z => !seen.has(z.id) && z.kdo !== me()); if(n.length) news = `${rec.t.meta.nazev}: ${n.length}× změna od ${[...new Set(n.map(z => z.kdo))].join(", ")} – viz Info › Změny`; }
      }catch(e){ if(e instanceof AuthError) throw e; errs.push(f.folder + ": " + e.message); if(prev) out.push(prev); }   // při chybě nechat uloženou kopii
    }
    for(const k of Object.keys(old)) if(!out.some(r => r.key === k)){ if(old[k].ops.length) out.push(old[k]); else await Cache.forgetTrip(k).catch(() => {}); }
    S.trips = out; S.needLogin = false; if(quiet !== true) status("");
    if(errs.length) toast("Některé cesty nejdou načíst: " + errs.join("; "), 6000); else if(news) toast(news, 6000);
  }catch(e){
    if(e instanceof AuthError){ S.needLogin = true; status(""); }
    else if(quiet !== true){ status("offline"); toast("Nepodařilo se načíst – zobrazuji uloženou kopii."); }
  }
  sync.on = false;
  if(S.trip && S.trips.includes(S.rec)) refresh(); else if(quiet === true && !S.trip) refresh(); else route();   // otevřený formulář se nezavírá
  if(pendingCount()) planFlush(300);
}
/** Překreslí aktuální pohled a zachová posun stránky; při otevřeném formuláři nebo tažení počká. */
function refresh(){
  if(S.drag || !$("#sheet").classList.contains("hidden")){ S.dirty = true; return; }
  S.dirty = false; const y = scrollY, p = $(".dpanel"), py = p ? p.scrollTop : 0;
  if(!S.trip) return renderList();
  if(S.tab === "mapa" && S.map){ renderMapPanel(); drawMap(true); } else renderTrip();
  scrollTo(0, y); if($(".dpanel")) $(".dpanel").scrollTop = py;
}
async function login(){
  try{ await S.store.signIn(); toast("Přihlášeno: " + S.store.user); await sync(); }
  catch(e){ toast(e.message, 5000); }
}

/* ===================== nastavení ===================== */
function openSettings(){
  const d = S.store.kind === "drive";
  $("#sheet").innerHTML = `<div class="grip"></div><h3>Nastavení</h3>
    <p><b>Zdroj dat:</b> ${esc(S.store.label)}</p>
    ${d ? (S.store.hasToken() ? `<button class="btn" id="sOut">Odhlásit</button>` : `<button class="btn pri" id="sIn">Přihlásit ke Google Disku</button>`) : ""}
    ${IS_DEV || !d ? `<p><button class="btn" id="sSrc">Přepnout na ${d ? "lokální soubory (vývoj)" : "Google Disk"}</button></p>` : ""}
    <p><b>Kdo upravuje v tomto telefonu:</b></p><div class="chips">${LIDE.map(k => `<button data-kdo="${esc(k)}" class="${k === me() ? "on" : ""}">${esc(k)}</button>`).join("")}</div>
    <p class="muted small">Cesty jsou soubory cesta.json na Google Disku, které jsou tvoje nebo ti je někdo nasdílel. Úpravy se ukládají na Disk, předchozí verze zůstává ve složce kos. Bez signálu změny počkají v telefonu.</p>
    <div class="fbtn"><button class="btn" id="sHelp">Nápověda</button></div><p class="muted small">Cesty ${APP_VERSION}</p>`;
  $("#sheet").classList.remove("hidden"); $("#scrim").classList.remove("hidden");
  $("#sheet").querySelectorAll("[data-kdo]").forEach(x => x.onclick = () => { localStorage.setItem("cesty_kdo", x.dataset.kdo); openSettings(); });
  const b = id => document.getElementById(id);
  b("sHelp").onclick = openHelp;
  if(b("sIn")) b("sIn").onclick = () => { closeSheet(); login(); };
  if(b("sOut")) b("sOut").onclick = () => { S.store.signOut(); closeSheet(); toast("Odhlášeno"); route(); };
  if(b("sSrc")) b("sSrc").onclick = async () => { localStorage.setItem("cesty_src", d ? "local" : "drive"); S.store = STORES[d ? "local" : "drive"](); closeSheet(); await loadCached(); route(); sync(); };
}

/* ===================== routing ===================== */
function go(hash){ if(location.hash === hash) route(); else location.hash = hash; }
function route(){
  const h = new URLSearchParams(location.hash.slice(1));
  const key = h.get("t");
  closeSheet();
  if(!key){ S.trip = S.rec = null; S.shown = ""; return renderList(); }
  const rec = S.trips.find(r => r.key === key);
  if(!rec){ S.trip = S.rec = null; return renderList(); }
  if(S.rec !== rec) S.mapSel = new Set(); S.rec = rec; S.trip = rec.t; S.tab = h.get("tab") || "itin";
  renderTrip();
}

/* ===================== seznam cest ===================== */
function renderList(){
  destroyMap();
  $("#bBack").classList.add("hidden"); $("#tabs").classList.add("hidden");
  $("#bTitle").textContent = "Cesty"; $("#bSub").textContent = "";
  const q = S.q.trim().toLowerCase();
  const items = S.trips.filter(r => !q || [r.t.meta.nazev, r.t.meta.popis, ...(r.t.meta.zeme || []), ...r.t.meta.cestovatele].join(" ").toLowerCase().includes(q));
  const grp = {probiha: [], budouci: [], archiv: []};
  for(const r of items) grp[Trip.phase(r.t)].push(r);
  grp.probiha.sort((a, b) => a.t.meta.od.localeCompare(b.t.meta.od));
  grp.budouci.sort((a, b) => a.t.meta.od.localeCompare(b.t.meta.od));
  grp.archiv.sort((a, b) => b.t.meta.od.localeCompare(a.t.meta.od));
  const card = r => { const m = r.t.meta, n = Trip.days(m.od, m.do), bl = r.t.mista.filter(p => p.bezlepek).length;
    return `<a class="card trip" href="#t=${encodeURIComponent(r.key)}">
      <div class="tn">${esc(m.nazev)}</div>
      <div class="tm">${esc(Trip.fmtRange(m.od, m.do))} · ${n} ${n === 1 ? "den" : n < 5 ? "dny" : "dní"}${m.stav === "zrusena" ? " · zrušená" : ""}</div>
      <div class="tm">${m.cestovatele.map(osoba).join(" ")}${bl ? ` · <span class="bl bl2">BL míst ${bl}</span>` : ""}</div></a>`; };
  const sec = (k, title) => grp[k].length ? `<h2>${title} <small>${grp[k].length}</small></h2>${grp[k].map(card).join("")}` : "";
  $("#view").innerHTML = `<div class="pad">
    ${S.needLogin ? `<div class="card login"><b>Přihlas se ke Google Disku</b><div class="muted small">Cesty se načtou ze sdílených složek.${S.trips.length ? " Teď vidíš uloženou kopii." : ""}</div><button class="btn pri" id="bLogin">Přihlásit</button></div>` : ""}
    <input id="q" type="search" placeholder="Hledat cestu, zemi, cestovatele…" value="${esc(S.q)}">
    ${sec("probiha", "Probíhá")}${sec("budouci", "Nadcházející")}${sec("archiv", "Archiv")}
    ${!items.length ? `<p class="empty">${S.trips.length ? "Nic nenalezeno." : "Zatím žádné cesty. Naplánuj první v chatu s Claude."}</p>` : ""}
    <p class="foot">Cesty ${APP_VERSION} · ${esc(S.store.label)}</p></div>`;
  if($("#bLogin")) $("#bLogin").onclick = login;
  const qi = $("#q"); qi.oninput = () => { S.q = qi.value; const pos = qi.selectionStart; renderList(); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos); };
}

/* ===================== cesta ===================== */
function renderTrip(){
  const t = S.trip, m = t.meta;
  $("#bBack").classList.remove("hidden");
  $("#bTitle").textContent = m.nazev; $("#bSub").textContent = Trip.fmtRange(m.od, m.do);
  const nav = $("#tabs"); nav.classList.remove("hidden");
  nav.innerHTML = TABS.map(([k, txt]) => `<button data-tab="${k}" class="${k === S.tab ? "on" : ""}">${txt}</button>`).join("");
  nav.querySelector(".on") && nav.querySelector(".on").scrollIntoView({inline: "center", block: "nearest"});
  if(S.tab !== "mapa") destroyMap();
  ({itin: renderItin, mapa: renderMap, mista: renderPlaces, ubyt: renderStay, baleni: renderPack, vydaje: renderExp, info: renderInfo}[S.tab] || renderItin)();
}
const tripHash = (tab, extra = "") => `#t=${encodeURIComponent(currentKey())}&tab=${tab}${extra}`;
function currentKey(){ return new URLSearchParams(location.hash.slice(1)).get("t"); }

function blBadge(p){ return p && p.bezlepek ? `<span class="bl ${Trip.BL[p.bezlepek.uroven] ? Trip.BL[p.bezlepek.uroven].cls : ""}${p.bezlepek.overeno ? "" : " blq"}">${esc((Trip.BL[p.bezlepek.uroven] || {txt: "BL"}).txt)}${p.bezlepek.overeno ? "" : " – neověřeno"}</span>` : ""; }
function typIco(p){ return (Trip.TYPY[p && p.typ] || Trip.TYPY.jine).ico; }
function navBtns(p){
  if(!Trip.hasPos(p)) return `<span class="muted">bez souřadnic</span>`;
  return `<a class="nb mapy" href="${Trip.links.mapy(p)}" target="_blank" rel="noopener">Mapy.com</a><a class="nb google" href="${Trip.links.google(p)}" target="_blank" rel="noopener">Google</a><a class="nb waze" href="${Trip.links.waze(p)}" target="_blank" rel="noopener">Waze</a>`;
}

/* ---------- Itinerář ---------- */
function renderItin(){
  const t = S.trip, dnes = Trip.today();
  const html = t.dny.map((d, i) => {
    const pts = Trip.dayPoints(t, d), mode = Trip.dayMode(d), u = t.ubytById[d.ubytovani], up = u && t.byId[u.misto];
    const items = d.polozky.map((it, j) => {
      const p = t.byId[it.misto], late = it.cas && d.polozky.slice(0, j).some(x => x.cas > it.cas), name = it.nazev && p ? `${esc(it.nazev)} <span class="muted">· ${esc(p.nazev)}</span>` : esc(it.nazev || (p ? p.nazev : "?"));
      const dop = it.doprava ? `<div class="hop">${Trip.ZPUSOB[it.doprava.zpusob] || "→"} ${it.doprava.min ? it.doprava.min + " min" : ""}${it.doprava.km ? " · " + it.doprava.km + " km" : ""}${it.doprava.poznamka ? " · " + esc(it.doprava.poznamka) : ""}${it.doprava.overit ? ` <span class="warn">⚠️ po přesunu ověřit</span>` : ""}</div>` : "";
      return `<li class="it${it.hotovo ? " done" : ""}" data-item="${esc(it.id)}" data-open="${esc(it.id)}">${grab("item", itemName(it))}
        <div class="tc">${esc(it.cas || "")}${late ? `<span class="warn" title="Čas nenavazuje na pořadí">⚠️</span>` : ""}</div>
        <div class="ib"><div class="in">${who(it)}<span class="ti">${typIco(p)}</span>${name} ${blBadge(p)}</div>
        ${it.poznamka ? `<div class="ip">${esc(it.poznamka)}</div>` : ""}${it.trvani_min ? `<div class="muted small">⏱ ${it.trvani_min} min</div>` : ""}</div>${canEdit() ? `<button class="ico2" data-ei="${esc(it.id)}" aria-label="Upravit bod">✏️</button>` : ""}</li>${dop}`;
    }).join("");
    return `<section class="day${d.datum === dnes ? " today" : ""}" id="den-${esc(d.datum)}" data-den="${esc(d.datum)}">
      <div class="dh" style="--dc:${Trip.DAY_CLR[i % Trip.DAY_CLR.length]}">${grab("day", `Den ${i + 1}`)}<div class="dt"><b>Den ${i + 1}</b> · ${esc(Trip.fmtD(d.datum))}${d.datum === dnes ? " · <em>dnes</em>" : ""}<div class="dn">${who(d)}${esc(d.nazev || "")}</div></div>${canEdit() ? `<button class="ico2" data-day="${esc(d.datum)}" aria-label="Upravit den">✏️</button>` : ""}</div>
      ${d.poznamka ? `<p class="ip">${esc(d.poznamka)}</p>` : ""}
      <ol class="items" data-list>${items || `<li class="muted">Bez programu</li>`}</ol>
      <div class="dact">
        ${pts.length >= 2 ? `<a class="nb google" href="${Trip.links.routeGoogle(pts, mode.google)}" target="_blank" rel="noopener">Trasa Google</a><a class="nb mapy" href="${Trip.links.routeMapy(pts, mode.mapy)}" target="_blank" rel="noopener">Trasa Mapy.com</a>` : ""}
        <a class="nb" href="${tripHash("mapa", "&den=" + d.datum)}">Na mapě</a>${canEdit() ? `<button class="nb" data-add="${esc(d.datum)}">＋ Bod</button><label class="nb">📷 Fotky<input type="file" accept="image/*" multiple hidden data-fup="${esc(d.datum)}"></label>` : ""}
      </div>
      ${up ? `<div class="stay" data-place="${esc(up.id)}">🛏️ ${esc(up.nazev)}</div>` : ""}${(d.fotky || []).length ? `<div class="fots">${d.fotky.map(f => `<button data-fo="${esc(d.datum + "|" + f.soubor)}"><img data-foto="${esc(d.datum + "|" + f.soubor)}" alt="Fotka z cesty"></button>`).join("")}</div>` : ""}
    </section>`;
  }).join("");
  $("#view").innerHTML = `<div class="pad">${html || `<p class="empty">Itinerář je prázdný.</p>`}</div>`;
  bindPlaces(); loadThumbs($("#view"));
  document.querySelectorAll("[data-fup]").forEach(x => x.onchange = () => addDayPhotos(x.dataset.fup, [...x.files]));
  document.querySelectorAll("[data-fo]").forEach(x => x.onclick = () => openPhoto(...x.dataset.fo.split("|")));
  const sk = currentKey() + "|itin"; if(S.shown !== sk){ S.shown = sk; const td = document.getElementById("den-" + dnes); if(td) td.scrollIntoView({block: "start"}); }   // na dnešek jen při otevření
}

/* ---------- Mapa ---------- */
function destroyMap(){ if(S.map){ S.map.remove(); S.map = null; } }
function renderMap(){
  const t = S.trip, h = new URLSearchParams(location.hash.slice(1)), ed = canEdit();
  if(h.has("den")){ S.mapSel = new Set([h.get("den")]); history.replaceState(null, "", tripHash("mapa")); }
  if(S.mapWide === null) S.mapWide = innerWidth >= 760;          // na počítači rovnou panel s body, na telefonu úzký pruh dnů
  $("#view").innerHTML = `<div class="mapwrap"><div class="mapbar">
      <label class="chk"><input type="checkbox" id="mBl" ${S.mapBl ? "checked" : ""}> jen bezlepek</label>
      <label class="chk"><input type="checkbox" id="mRest" ${S.mapRest ? "checked" : ""}> místa mimo program</label>
      ${ed ? `<span class="muted small hint">Nové místo: podrž prst (pravé tlačítko) v mapě</span>` : ""}
    </div><div class="maprow"><div id="map"></div><aside class="dpanel" id="dpanel" aria-label="Dny"></aside></div></div>`;
  $("#mBl").onchange = e => { S.mapBl = e.target.checked; drawMap(); };
  $("#mRest").onchange = e => { S.mapRest = e.target.checked; drawMap(); };
  renderMapPanel();
  if(!window.L){ $("#map").innerHTML = `<p class="empty">Mapa se nenačetla (offline při prvním spuštění?).</p>`; return; }
  destroyMap();
  S.map = L.map("map", {zoomControl: true});
  if(CFG.MAPY_API_KEY){
    L.tileLayer(`https://api.mapy.com/v1/maptiles/basic/256/{z}/{x}/{y}?apikey=${encodeURIComponent(CFG.MAPY_API_KEY)}`,
      {minZoom: 0, maxZoom: 19, attribution: '<a href="https://api.mapy.com/copyright" target="_blank">&copy; Seznam.cz a.s. a další</a>'}).addTo(S.map);
  }else{
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>'}).addTo(S.map);
  }
  S.mapLayer = L.layerGroup().addTo(S.map);
  if(ed) S.map.on("contextmenu", e => editPlace(null, {pos: {lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6)}, den: S.mapSel.size === 1 ? [...S.mapSel][0] : ""}));
  drawMap();
}
const dayOn = d => !S.mapSel.size || S.mapSel.has(d.datum);
const dayClr = i => Trip.DAY_CLR[i % Trip.DAY_CLR.length];
/** Pravý panel mapy: výběr dnů (nic nevybráno = všechny barevně); široký ukazuje i body, které jde přetáhnout mezi dny. */
function renderMapPanel(){
  const t = S.trip, box = $("#dpanel"), w = S.mapWide; if(!box) return; box.classList.toggle("wide", w);
  box.innerHTML = `<div class="dptop"><button class="btn sm" id="dpW" aria-expanded="${w}" title="${w ? "Zúžit panel" : "Zobrazit body dnů"}">${w ? "»" : "« body"}</button><button class="btn sm ${S.mapSel.size ? "" : "pri"}" id="dpA">Vše</button></div>
    ${t.dny.map((d, i) => { const on = dayOn(d), td = d.datum === Trip.today(); return `<section class="dpd ${on ? "" : "off"} ${S.mapSel.has(d.datum) ? "sel" : ""}" data-den="${esc(d.datum)}" style="--dc:${dayClr(i)}">
      <div class="dph">${grab("day", `Den ${i + 1}`)}<button data-sel="${esc(d.datum)}" aria-pressed="${S.mapSel.has(d.datum)}"><i></i><span><b>${w ? "Den " : ""}${i + 1}</b> ${esc(w ? Trip.fmtD(d.datum) : Trip.fmtD(d.datum).replace(/ (\d+)\. (\d+)\./, " $1.$2."))}${td ? " ●" : ""}${w && d.nazev ? `<small>${esc(d.nazev)}</small>` : ""}</span></button></div>
      ${w ? `<ol data-list>${d.polozky.map((it, n) => `<li data-item="${esc(it.id)}">${grab("item", itemName(it))}<button data-open="${esc(it.id)}"><em>${n + 1}</em>${who(it)}${esc(itemName(it))}</button></li>`).join("") || `<li class="muted none">bez programu</li>`}</ol>` : ""}</section>`; }).join("")}`;
  $("#dpW").onclick = () => { S.mapWide = !S.mapWide; renderMapPanel(); setTimeout(() => S.map && S.map.invalidateSize(), 60); };
  $("#dpA").onclick = () => { S.mapSel.clear(); renderMapPanel(); drawMap(); };
  box.querySelectorAll("[data-sel]").forEach(b => b.onclick = () => { const d = b.dataset.sel, y = box.scrollTop; S.mapSel.has(d) ? S.mapSel.delete(d) : S.mapSel.add(d); renderMapPanel(); $("#dpanel").scrollTop = y; drawMap(); });
  box.querySelectorAll("[data-open]").forEach(b => b.onclick = () => openItem(b.dataset.open));
}
const OFF_CLR = "#c8cdd0";   // světle šedá pro nevybrané dny, místa i trasy
/** Špendlík: barva = den, číslo = pořadí v programu dne; šedý = nevybraný den; zelený obrys = bezlepek. */
function pin(p, label, clr, off){
  const s = off ? 20 : 30;
  return L.divIcon({className: "pin" + (off ? " poff" : p.bezlepek ? " pbl" : ""), html: `<span style="background:${off ? OFF_CLR : clr}">${off ? "" : label ? `<b>${label}</b>` : (Trip.TYPY[p.typ] || Trip.TYPY.jine).ico}</span>`, iconSize: [s, s], iconAnchor: [s / 2, s / 2], popupAnchor: [0, -s / 2]});
}
/** keep = po úpravě nechat výřez mapy, jak je. */
function drawMap(keep){
  if(!S.map) return;
  const t = S.trip, lay = S.mapLayer; lay.clearLayers();
  const bounds = [], best = {};
  const add = (p, label, clr, off, info, itemId) => {
    if(!Trip.hasPos(p) || (S.mapBl && !p.bezlepek)) return;
    const mk = L.marker([p.lat, p.lon], {icon: pin(p, label, clr, off), zIndexOffset: off ? -1000 : 0, opacity: off ? .9 : 1, alt: p.nazev}).addTo(lay);
    mk.bindPopup(`<b>${esc(p.nazev)}</b> ${blBadge(p)}<br><span class="muted">${esc((Trip.TYPY[p.typ] || Trip.TYPY.jine).txt)}${info ? " · " + esc(info) : ""}</span>${p.adresa ? "<br>" + esc(p.adresa) : ""}<div class="pnav">${navBtns(p)}</div><a href="#" class="more" ${itemId ? `data-item-open="${esc(itemId)}"` : `data-place="${esc(p.id)}"`}>Detail a úpravy…</a>`);
    if(!off) bounds.push([p.lat, p.lon]);
  };
  // jedno místo může být ve více dnech: přednost má vybraný den, pak dřívější
  t.dny.forEach((d, i) => d.polozky.forEach((it, n) => { const p = t.byId[it.misto]; if(!p) return; const on = dayOn(d), b = best[p.id]; if(!b || (on && !b.on)) best[p.id] = {p, on, n: n + 1, i, it, dny: b ? [...b.dny, i + 1] : [i + 1]}; else if(!b.dny.includes(i + 1)) b.dny.push(i + 1); }));
  if(!S.mapBl) for(const on of [false, true]) t.dny.forEach((d, i) => {   // nejdřív šedé, barevné nad ně
    if(dayOn(d) !== on) return; const pts = Trip.dayPoints(t, d);
    if(pts.length >= 2) L.polyline(pts.map(p => [p.lat, p.lon]), on ? {color: dayClr(i), weight: 4, opacity: .8} : {color: OFF_CLR, weight: 3, opacity: .9, dashArray: "4 6", interactive: false}).addTo(lay);
  });
  for(const b of Object.values(best)) add(b.p, String(b.n), dayClr(b.i), !b.on, "den " + [...new Set(b.dny)].join(", "), b.it.id);
  if(S.mapRest || S.mapBl) t.mista.filter(p => !best[p.id]).forEach(p => add(p, "", "#fff", S.mapSel.size > 0, "mimo program"));
  if(!keep){ if(bounds.length) S.map.fitBounds(Trip.focusPoints(bounds), {padding: [30, 30], maxZoom: 16}); else if(!S.map._loaded) S.map.setView([49.8, 15.5], 6); }
  setTimeout(() => S.map && S.map.invalidateSize(), 50);
}

/* ---------- Místa ---------- */
function renderPlaces(){
  const t = S.trip, used = new Set(t.mista.map(p => p.typ)), ed = canEdit();
  const ok = p => !S.placeType || (S.placeType === "_bl" ? p.bezlepek : p.typ === S.placeType);
  const chips = [["", "Vše"], ["_bl", "🌾 Bezlepek"], ...Object.entries(Trip.TYPY).filter(([k]) => used.has(k)).map(([k, v]) => [k, v.ico + " " + v.txt])];
  const row = (p, it) => `<div class="pl" ${it ? `data-item="${esc(it.id)}" data-open="${esc(it.id)}"` : `data-upl="${esc(p.id)}" data-place="${esc(p.id)}"`}>${grab(it ? "item" : "place", p.nazev)}${thumb(p)}<div class="ib"><div class="in">${who(it && it.zmeneno > (p.zmeneno || "") ? it : p)}${esc(p.nazev)} ${blBadge(p)}</div>
      <div class="muted small">${[it && it.cas, (Trip.TYPY[p.typ] || Trip.TYPY.jine).txt, p.adresa].filter(Boolean).map(esc).join(" · ")}</div>${p.bezlepek && p.bezlepek.poznamka ? `<div class="ip">${esc(p.bezlepek.poznamka)}</div>` : ""}</div>${ed ? `<button class="ico2" data-ep="${esc(p.id)}" aria-label="Upravit místo">✏️</button>` : ""}</div>`;
  const {days, rest} = Trip.placesByDay(t), hid = S.placeClosed = S.placeClosed || new Set();
  const grp = (key, head, clr, body, n) => `<section class="day pg ${hid.has(key) ? "shut" : ""}" data-den="${esc(key)}"><div class="dh" style="--dc:${clr}">${key ? grab("day", head.replace(/<.*/, "")) : ""}<button class="dt fold" data-fold="${esc(key)}" aria-expanded="${!hid.has(key)}"><b>${head}</b> <small class="muted">${n}</small></button></div><div data-list>${body}</div></section>`;
  $("#view").innerHTML = `<div class="pad"><div class="chips">${chips.map(([k, txt]) => `<button data-pt="${k}" class="${S.placeType === k ? "on" : ""}">${txt}</button>`).join("")}</div>
    ${ed ? `<div class="fbtn top"><button class="btn pri" id="pAdd">＋ Nové místo</button></div>` : ""}
    ${days.map(({den, i, radky}) => { const l = radky.filter(r => ok(r.p)), u = t.ubytById[den.ubytovani], up = u && t.byId[u.misto]; if(S.placeType && !l.length) return "";
      return grp(den.datum, `Den ${i + 1} <span>· ${esc(Trip.fmtD(den.datum))}${den.nazev ? " · " + esc(den.nazev) : ""}</span>`, dayClr(i), (l.map(r => row(r.p, r.it)).join("") || `<p class="muted none">Bez míst${ed ? " – přetáhni sem bod" : ""}</p>`) + (up && !S.placeType ? `<div class="stay" data-place="${esc(up.id)}">🛏️ ${esc(up.nazev)}</div>` : ""), l.length); }).join("")}
    ${(() => { const l = rest.filter(ok); return l.length || !S.placeType ? grp("", "Mimo program", "#9aa3a8", l.map(p => row(p)).join("") || `<p class="muted none">Všechna místa jsou v programu.</p>`, l.length) : ""; })()}</div>`;
  document.querySelectorAll("[data-pt]").forEach(b => b.onclick = () => { S.placeType = b.dataset.pt; renderPlaces(); });
  document.querySelectorAll("[data-fold]").forEach(b => b.onclick = () => { const k = b.dataset.fold; hid.has(k) ? hid.delete(k) : hid.add(k); b.closest(".pg").classList.toggle("shut"); b.setAttribute("aria-expanded", !hid.has(k)); });
  if($("#pAdd")) $("#pAdd").onclick = () => editPlace(null);
  bindPlaces(); loadThumbs($("#view"));
}

/* ---------- Ubytování a doprava ---------- */
const edBtn = (k, id) => canEdit() ? `<button class="${id ? "ico2" : "btn sm"}" data-ed="${k}" data-id="${esc(id)}" aria-label="${id ? "Upravit" : "Přidat"}">${id ? "✏️" : "＋ Přidat"}</button>` : "";
function renderStay(){
  const t = S.trip;
  const stays = t.ubytovani.map(u => { const p = t.byId[u.misto] || {nazev: u.misto};
    return `<div class="card"><div class="in">${who(u)}🛏️ <b>${esc(p.nazev)}</b>${edBtn("stay", u.id)}</div>
      <div>${esc(Trip.fmtD(u.od))} ${esc(u.checkin || "")} → ${esc(Trip.fmtD(u.do))} ${esc(u.checkout || "")}</div>
      ${u.rezervace ? `<div class="muted small">Rezervace: ${esc(u.rezervace)}</div>` : ""}${u.kontakt ? `<div class="small">☎ <a href="tel:${esc(u.kontakt.replace(/\s/g, ""))}">${esc(u.kontakt)}</a></div>` : ""}
      ${u.cena != null ? `<div class="small">${esc(Trip.money(u.cena, u.mena || t.meta.mena))} · ${u.zaplaceno ? "zaplaceno" : "<b>nezaplaceno</b>"}</div>` : ""}
      ${u.poznamka ? `<div class="ip">${esc(u.poznamka)}</div>` : ""}<div class="pnav">${navBtns(p)}</div></div>`; }).join("");
  const dt = s => s ? `${Trip.fmtD(s.slice(0, 10))} ${s.slice(11, 16)}` : "";
  const trans = [...t.doprava].sort((a, b) => String(a.odjezd).localeCompare(String(b.odjezd))).map(x => `<div class="card">
      <div class="in">${Trip.DOPRAVA[x.typ] || "🧭"} <b>${esc(x.odkud || "")} → ${esc(x.kam || "")}</b>${edBtn("trans", x.id)}</div>
      <div>${esc(dt(x.odjezd))}${x.prijezd ? " – " + esc(dt(x.prijezd)) : ""}${x.cislo ? " · " + esc(x.cislo) : ""}</div>
      ${x.rezervace ? `<div class="muted small">Rezervace: ${esc(x.rezervace)}</div>` : ""}${x.poznamka ? `<div class="ip">${esc(x.poznamka)}</div>` : ""}</div>`).join("");
  $("#view").innerHTML = `<div class="pad"><h2>Ubytování ${edBtn("stay", "")}</h2>${stays || `<p class="empty">Bez ubytování.</p>`}<h2>Doprava ${edBtn("trans", "")}</h2>${trans || `<p class="empty">Bez dopravy.</p>`}</div>`;
  document.querySelectorAll("[data-ed]").forEach(b => b.onclick = () => (b.dataset.ed === "stay" ? editStay : editTransport)(b.dataset.id || null));
}

/* ---------- Balení ---------- */
/** Cestovatelé v pořadí M, P, A (ostatní za nimi) – pořadí záložek i zaškrtávátek. */
const packPeople = t => t.meta.cestovatele.map((n, i) => ({n, k: "MPA".indexOf(n[0]) < 0 ? 9 + i : "MPA".indexOf(n[0])})).sort((a, b) => a.k - b.k).map(x => x.n);
/** Společný seznam (3 zaškrtávátka v řádku), nebo záložka jedné osoby. Data a význam „kdo“ viz trip.js. */
function renderPack(){
  const t = S.trip, lide = packPeople(t), me = lide.includes(S.packTab) ? S.packTab : "", all = t.baleni, ed = canEdit();
  const own = n => all.filter(b => b.kdo === "kazdy" || b.kdo === n), has = (b, n) => !!(b.sbalil || {})[n];   // osobní věci jedné osoby
  const cnt = me ? [own(me).filter(b => has(b, me)).length, own(me).length] : [all.filter(b => Trip.packDone(t, b)).length, all.length];
  const box = (b, n) => Trip.packFor(b, n) ? `<button class="pcb k${esc(n[0])} ${has(b, n) ? "on" : ""}" data-chk="${esc(b.id)}" data-os="${esc(n)}" role="checkbox" aria-checked="${has(b, n)}" aria-label="${esc(b.polozka)} – ${esc(n)}" ${ed ? "" : "disabled"}>${has(b, n) ? "✓" : ""}</button>` : `<span class="pcb none" aria-hidden="true">–</span>`;
  const row = b => { const spol = b.kdo === "vsichni" || !b.kdo, jini = me && spol ? lide.filter(n => n !== me && has(b, n)) : [];
    return `<li class="${(me && !spol ? has(b, me) : Trip.packDone(t, b)) ? "done" : ""}"><span class="bt" data-pack="${esc(b.id)}">${esc(b.polozka)}${b.pocet > 1 ? ` ×${b.pocet}` : ""}${!me && spol ? ` <small>stačí jednou</small>` : ""}${jini.length ? ` <small>má ${jini.map(osoba).join(", ")}</small>` : ""}</span>${(me ? [me] : lide).map(n => box(b, n)).join("")}</li>`; };
  const group = (list, head) => { const by = {}; for(const b of list) (by[b.kategorie || "Ostatní"] = by[b.kategorie || "Ostatní"] || []).push(b);
    return Object.entries(by).map(([k, arr]) => `<div class="ph"><h2>${esc(k)}</h2>${head ? lide.map(n => `<b class="kdo k${esc(n[0])}" title="${esc(n)}">${esc(n[0])}</b>`).join("") : ""}</div><ul class="pack">${arr.map(row).join("")}</ul>`).join(""); };
  const spolecne = all.filter(b => b.kdo === "vsichni" || !b.kdo);
  $("#view").innerHTML = `<div class="pad"><div class="ptabs" role="tablist">${["", ...lide].map(n => `<button role="tab" data-ptab="${esc(n)}" aria-selected="${n === me}" class="${n === me ? "on" : ""}">${n ? osoba(n) : "Společný"}</button>`).join("")}</div>
    <p class="muted">Zabaleno ${cnt[0]} z ${cnt[1]}${me ? " osobních věcí" : ""}.</p>${ed ? `<div class="fbtn top"><button class="btn pri" id="bAdd">＋ Položka</button><button class="btn" id="bTpl">Doplnit ze šablony</button></div>` : ""}
    ${!all.length ? `<p class="empty">Seznam je prázdný – požádej Claude o návrh podle šablony.</p>` : me ? group(own(me)) + (spolecne.length ? `<div class="ph"><h2>Společné – stačí, když sbalí jeden</h2></div><ul class="pack">${spolecne.map(row).join("")}</ul>` : "") : group(all, true)}</div>`;
  document.querySelectorAll("[data-ptab]").forEach(b => b.onclick = () => { S.packTab = b.dataset.ptab; renderPack(); });
  if(!ed) return; $("#bAdd").onclick = () => editPack(null, me);
  $("#bTpl").onclick = async () => {
    try{ const l = Trip.packingFromTemplate(t, await (await fetch("baleni_sablona.json")).json()); if(!l.length) return toast("Ze šablony už tu všechno je.");
      if(await ask("Doplnit ze šablony?", `Podle aktivit cesty (${(t.meta.aktivity || []).join(", ") || "žádné"}) chybí ${l.length} položek: ${l.slice(0, 8).map(b => b.polozka).join(", ")}${l.length > 8 ? "…" : ""}`, [["ano", "Přidat"], ["ne", "Zrušit"]]) === "ano") edit({op: "bulk", col: "baleni", zaznamy: l.map(({id, ...set}) => ({id: Trip.newId("b"), set})), popis: `balení: doplněno ${l.length} položek ze šablony`});
    }catch(e){ toast("Šablonu nejde načíst."); }
  };
  document.querySelectorAll("[data-pack]").forEach(b => b.onclick = () => editPack(b.dataset.pack));
  document.querySelectorAll("button[data-chk]").forEach(b => b.onclick = () => { const x = t.baleni.find(y => y.id === b.dataset.chk), n = b.dataset.os, on = !has(x, n); edit({op: "pack", id: x.id, osoba: n, on, popis: `${on ? "zabaleno" : "vybaleno"} (${n}): ${x.polozka}`}); });
}

/* ---------- Info ---------- */
function renderInfo(){
  const t = S.trip, m = t.meta, lk = "cesty_videno|" + currentKey(), last = localStorage.getItem(lk) || "";
  if(S.shown !== lk){ S.shown = lk; S.lastSeen = last; localStorage.setItem(lk, new Date().toISOString()); } const lastX = S.lastSeen;
  $("#view").innerHTML = `<div class="pad"><div class="card"><div class="tn">${esc(m.nazev)}</div><div>${esc(Trip.fmtRange(m.od, m.do))} · ${esc(m.stav)}</div>
      <div>👥 ${m.osoby.map(o => { const a = Trip.age(o, m.od); return osoba(o.jmeno) + (a != null ? ` <span class="muted">(${a} let)</span>` : ""); }).join(", ")}</div>${m.popis ? `<p>${esc(m.popis)}</p>` : ""}
      ${m.aktivity && m.aktivity.length ? `<div class="muted small">Aktivity: ${m.aktivity.map(esc).join(", ")}</div>` : ""}<div class="fbtn"><button class="btn pri" id="iPdf">📄 PDF a sdílení</button></div>${canEdit() ? `<div class="fbtn"><button class="btn sm" id="iM">Upravit cestu</button><button class="btn sm" id="iC">Jména cestovatelů</button><button class="btn sm" id="iPo">Poznámky</button></div>` : ""}</div>
    ${t.k_overeni.length ? `<h2>K ověření</h2><ul class="chk">${t.k_overeni.map((x, i) => `<li>${canEdit() ? `<button class="cb" data-ov="${i}" aria-label="Ověřeno">☐</button>` : "⚠️"} ${esc(x)}</li>`).join("")}</ul>` : ""}
    ${t.poznamky ? `<h2>Poznámky</h2><div class="card pre">${esc(t.poznamky)}</div>` : ""}
    <h2>Změny</h2>${t.zmeny.length ? `<ul class="log">${[...t.zmeny].reverse().slice(0, 60).map(z => `<li class="${z.cas > lastX && z.kdo !== me() ? "new" : ""}">${who({pridal: z.kdo}) || `<span class="kdo">${esc(z.kdo || "?")}</span>`}<span>${esc(z.popis)}</span><small class="muted">${esc(fmtTime(z.cas))}</small></li>`).join("")}</ul>` : `<p class="muted">Zatím žádné úpravy z aplikace.</p>`}
    <p class="foot">Upraveno ${esc(fmtTime(m.upraveno) || "?")} · ${esc(m.upravil || "")}</p></div>`;
  $("#iPdf").onclick = Tisk.open;
  if(!canEdit()) return;
  $("#iM").onclick = async () => { const f = await form("Upravit cestu", [{k: "nazev", label: "Název", req: true}, {k: "od", label: "Od", type: "date", req: true}, {k: "do", label: "Do", type: "date", req: true, hint: "delší termín přidá dny, program zůstane"}, {k: "popis", label: "Popis", type: "area"}, {k: "stav", label: "Stav", type: "sel", opts: [["planovana", "plánovaná"], ["probiha", "probíhá"], ["archiv", "archiv"], ["zrusena", "zrušená"]]}], m); if(!f || !has(f.set)) return;
    const {od = m.od, do: doo = m.do, ...set} = f.set, ops = [];
    if(od !== m.od || doo !== m.do){
      if(doo < od || Trip.days(od, doo) > 90) return toast("Termín je obráceně nebo delší než 90 dní.", 4000);
      const out = Trip.daysOutside(t, od, doo); if(out.length) return toast(`Mimo nový termín by zůstal program: ${out.map(d => Trip.fmtD(d.datum)).join(", ")}. Nejdřív ho přesuň.`, 6000);
      ops.push({op: "termin", od, do: doo, popis: `termín ${Trip.fmtRange(od, doo)}`});
    }
    if(has(set)) ops.push({op: "meta", set, popis: `upravena cesta${set.stav ? " – stav " + set.stav : ""}`}); edit(ops); };
  document.querySelectorAll("[data-ov]").forEach(b => b.onclick = async () => { const x = t.k_overeni[+b.dataset.ov]; if((await ask("Ověřeno?", x, [["ano", "Ano, odebrat ze seznamu"], ["ne", "Zrušit"]])) === "ano") edit({op: "check", text: x, popis: `ověřeno: ${x.slice(0, 90)}`}); });
  $("#iPo").onclick = async () => { const f = await form("Poznámky", [{k: "poznamky", label: "Text", type: "area"}], {poznamky: t.poznamky}); if(f && has(f.set)) edit({op: "root", set: f.set, popis: "upraveny poznámky"}); };
  $("#iC").onclick = async () => { const l = m.cestovatele, f = await form("Jména cestovatelů", l.map((n, i) => ({k: "c" + i, label: n, req: true, hint: i ? "" : "změní se i v balení a výdajích"})), Object.fromEntries(l.map((n, i) => ["c" + i, n]))); if(!f) return;
    const n = l.map((x, i) => f.set["c" + i] || x); if(new Set(n).size !== n.length) return toast("Jména se nesmí opakovat."); const o = l.map((x, i) => ({op: "rename", z: x, na: n[i], popis: `cestovatel ${x} → ${n[i]}`})).filter(x => x.z !== x.na); if(o.length) edit(o); };
}

/* ===================== detail místa (spodní panel) ===================== */
function bindPlaces(){
  const v = $("#view"), on = (sel, fn) => v.querySelectorAll(sel).forEach(el => el.onclick = e => { if(e.target.closest("a, [data-h]") || (e.target.closest("[data-ei], [data-ep]") && !el.matches("[data-ei], [data-ep]"))) return; fn(el.dataset); });
  on("[data-place]", d => openPlace(d.place)); on("[data-open]", d => openItem(d.open)); on("[data-add]", d => editItem(null, d.add)); on("[data-day]", d => editDay(d.day)); on("[data-ei]", d => editItem(d.ei)); on("[data-ep]", d => editPlace(d.ep));
}
/** Detail bodu programu; bod bez místa otevře rovnou úpravu. */
function openItem(id){ const f = Trip.findItem(S.trip, id); if(!f) return; if(S.trip.byId[f.it.misto]) openPlace(f.it.misto, id); else if(canEdit()) editItem(id); }
function openPlace(id, itemId){
  const t = S.trip, p = t.byId[id]; if(!p) return;
  const ty = Trip.TYPY[p.typ] || Trip.TYPY.jine, b = p.bezlepek;
  const fi = itemId && Trip.findItem(t, itemId), ed = canEdit();
  const inDays = t.dny.map((d, i) => d.polozky.some(it => it.misto === id) ? `Den ${i + 1} (${Trip.fmtD(d.datum)})` : null).filter(Boolean);
  $("#sheet").innerHTML = `<div class="grip"></div><div class="ph">${thumb(p, "big")}<div><h3>${who(p)}${ty.ico} ${esc(p.nazev)}</h3><div class="muted">${esc(ty.txt)}${inDays.length ? " · " + esc(inDays.join(", ")) : ""}</div></div></div>
    ${ed ? `<div class="fbtn top">${fi ? `<button class="btn ${fi.it.hotovo ? "pri" : ""}" data-do="done">${fi.it.hotovo ? "✓ Hotovo" : "○ Hotovo"}</button><button class="btn" data-do="item">✏️ Bod / přesun</button>` : `<button class="btn" data-do="add">＋ Do programu</button>`}<button class="btn" data-do="place">✏️ Místo</button><button class="btn" data-do="photo">🖼️ Foto</button></div>` : ""}
    ${fi && fi.it.poznamka ? `<p class="ip">${esc(fi.it.poznamka)}</p>` : ""}
    ${b ? `<div class="blbox ${Trip.BL[b.uroven] ? Trip.BL[b.uroven].cls : ""}"><b>🌾 ${esc((Trip.BL[b.uroven] || {txt: b.uroven}).txt)}</b>${b.poznamka ? "<br>" + esc(b.poznamka) : ""}<div class="small">Zdroj: ${esc(b.zdroj || "?")} · ${b.overeno ? "ověřeno " + esc(b.overeno) : "<b>neověřeno</b>"}</div></div>` : ""}
    ${p.adresa ? `<p>📍 ${esc(p.adresa)}</p>` : ""}${p.oteviraci_doba ? `<p>🕘 ${esc(p.oteviraci_doba)}</p>` : ""}${p.cena ? `<p>💶 ${esc(p.cena)}</p>` : ""}
    ${p.telefon ? `<p>☎ <a href="tel:${esc(p.telefon.replace(/\s/g, ""))}">${esc(p.telefon)}</a></p>` : ""}${p.web ? `<p>🌐 <a href="${esc(p.web)}" target="_blank" rel="noopener">${esc(p.web.replace(/^https?:\/\//, ""))}</a></p>` : ""}
    ${p.poznamka ? `<p class="ip">${esc(p.poznamka)}</p>` : ""}<div class="pnav big">${navBtns(p)}</div>${p.foto && /^https:/.test(p.foto.zdroj || "") ? `<p class="muted small">Foto: <a href="${esc(p.foto.zdroj)}" target="_blank" rel="noopener">${esc(p.foto.autor || "zdroj")}</a></p>` : ""}`;
  $("#sheet").classList.remove("hidden"); $("#scrim").classList.remove("hidden"); $("#sheet").scrollTop = 0; loadThumbs($("#sheet"));
  const act = {done: () => { closeSheet(); edit({op: "item", id: itemId, set: {hotovo: !fi.it.hotovo}, popis: `${itemName(fi.it)}: ${fi.it.hotovo ? "vráceno" : "hotovo"}`}); }, item: () => editItem(itemId), place: () => editPlace(id), photo: () => editPhoto(id),
    add: async () => { const r = await form(`${p.nazev} do programu`, [{k: "den", label: "Den", type: "sel", opts: dayOpts().slice(1)}, {k: "cas", label: "Čas", type: "time"}], {den: ""}); if(r) edit({op: "item", id: Trip.newId("b"), novy: true, den: r.set.den || t.dny[0].datum, set: {misto: id, ...(r.set.cas ? {cas: r.set.cas} : {})}, popis: `${p.nazev} → ${dayName(r.set.den || t.dny[0].datum)}`}); }};
  $("#sheet").querySelectorAll("[data-do]").forEach(b => b.onclick = () => act[b.dataset.do]());
}
function closeSheet(){
  $("#sheet").classList.add("hidden"); $("#scrim").classList.add("hidden"); $("#sheet").oninput = null;
  const f = S.onClose; S.onClose = null; if(f) f(); if(S.dirty) setTimeout(() => S.dirty && refresh(), 0);
}

/* ===================== start ===================== */
$("#bBack").onclick = () => go("#");
$("#bSync").onclick = () => S.store.kind === "drive" && !S.store.hasToken() ? login() : sync();
$("#bSet").onclick = openSettings;
$("#scrim").onclick = closeSheet;
$("#tabs").onclick = e => { const b = e.target.closest("[data-tab]"); if(b) go(tripHash(b.dataset.tab)); };
document.addEventListener("click", e => { const a = e.target.closest("a.more"); if(a){ e.preventDefault(); a.dataset.itemOpen ? openItem(a.dataset.itemOpen) : openPlace(a.dataset.place); } });
window.addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
initDrag();
// změny ostatních: při návratu do aplikace a každé 2 minuty, dokud je otevřená; při odchodu se hned uloží vlastní změny
document.addEventListener("visibilitychange", () => { if(document.hidden){ if(pendingCount()) flushAll(); } else if(S.store.kind === "drive") sync(true); });
setInterval(() => { if(!document.hidden && S.store.kind === "drive" && S.store.hasToken()) sync(true); }, 120000);
window.addEventListener("online", () => { if(pendingCount()) planFlush(500); });
/* Nová verze aplikace se zapne sama (sw.js); lišta jen nabídne načtení. Čekající změny jsou uložené v telefonu, neztratí se. */
if("serviceWorker" in navigator){
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if(!had || $("#upd")) return; const d = document.createElement("div"); d.id = "upd"; d.innerHTML = `Je tu nová verze. <button class="btn">Načíst</button>`; document.body.append(d); d.querySelector("button").onclick = () => location.reload();
  });
  navigator.serviceWorker.register("sw.js", {updateViaCache: "none"}).then(reg => document.addEventListener("visibilitychange", () => { if(!document.hidden) reg.update().catch(() => {}); })).catch(() => {});
}
(async () => { await loadCached(); route(); await sync(); })();
