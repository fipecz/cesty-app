/* app.js – UI aplikace Cesty (seznam cest, itinerář, mapa, místa, ubytování a doprava, balení, výdaje, info).
 * Čtení z Google Disku (DriveStore) nebo z lokálních souborů (vývoj). Úpravy přibudou ve fázi 3.
 */
"use strict";
const APP_VERSION = "0.2.0";
const CFG = window.CESTY_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const TABS = [["itin", "Itinerář"], ["mapa", "Mapa"], ["mista", "Místa"], ["ubyt", "Ubytování a doprava"], ["baleni", "Balení"], ["vydaje", "Výdaje"], ["info", "Info"]];

/* Zdroj dat: na localhostu výchozí lokální soubory, jinde Google Disk; volba v Nastavení se pamatuje. */
const IS_DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const STORES = {drive: () => new DriveStore(CFG), local: () => new LocalStore(localBase(), CFG.LOCAL_DIRS || ["cesty/"])};
const S = {store: STORES[localStorage.getItem("cesty_src") || (IS_DEV ? "local" : "drive")](), trips: [], trip: null, tab: "itin", q: "", mapDay: "", mapBl: false, placeType: "", map: null, needLogin: false};

function toast(msg, ms = 2500){ const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), ms); }
function status(s){ $("#bStatus").textContent = s || ""; }

/* ===================== data ===================== */
async function loadCached(){
  const ns = S.store.kind, recs = (await Cache.allTrips().catch(() => [])).filter(r => (r.ns || "local") === ns);
  S.trips = recs.map(r => { try{ return {...r, t: Trip.normalize(JSON.parse(r.text))}; }catch(e){ return null; } }).filter(Boolean);
}
async function sync(){
  if(S.store.kind === "drive" && !S.store.hasToken()){ S.needLogin = true; route(); return; }
  status("načítám…");
  try{
    const ns = S.store.kind, list = await S.store.listTrips(), out = [], errs = [];
    const old = Object.fromEntries(S.trips.map(r => [r.key, r]));
    for(const f of list){
      try{
        const prev = old[f.key];
        if(prev && f.md5 && prev.md5 === f.md5){ out.push(prev); continue; }   // beze změny – nestahovat znovu
        const text = await S.store.readTrip(f), t = Trip.normalize(JSON.parse(text));
        const rec = {key: f.key, ns, folder: f.folder, md5: f.md5, text, fetched: Date.now()}; await Cache.putTrip(rec); out.push({...rec, t});
      }catch(e){ if(e instanceof AuthError) throw e; errs.push(f.folder + ": " + e.message); }
    }
    for(const k of Object.keys(old)) if(!out.some(r => r.key === k)) await Cache.forgetTrip(k).catch(() => {});
    S.trips = out; S.needLogin = false; status("");
    if(errs.length) toast("Některé cesty nejdou načíst: " + errs.join("; "), 6000);
  }catch(e){
    if(e instanceof AuthError){ S.needLogin = true; status(""); }
    else { status("offline"); toast("Nepodařilo se načíst – zobrazuji uloženou kopii."); }
  }
  route();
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
    <p class="muted small">Cesty se čtou ze souborů cesta.json na Google Disku, které jsou tvoje nebo ti je někdo nasdílel. Aplikace na Disk zatím nic nezapisuje.</p>
    <p class="muted small">Cesty ${APP_VERSION}</p>`;
  $("#sheet").classList.remove("hidden"); $("#scrim").classList.remove("hidden");
  const b = id => document.getElementById(id);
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
  if(!key){ S.trip = null; return renderList(); }
  const rec = S.trips.find(r => r.key === key);
  if(!rec){ S.trip = null; return renderList(); }
  S.trip = rec.t; S.tab = h.get("tab") || "itin";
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
      <div class="tm">${m.cestovatele.map(esc).join(", ")}${bl ? ` · <span class="bl bl2">BL míst ${bl}</span>` : ""}</div></a>`; };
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

function blBadge(p){ return p && p.bezlepek ? `<span class="bl ${Trip.BL[p.bezlepek.uroven] ? Trip.BL[p.bezlepek.uroven].cls : ""}">${esc((Trip.BL[p.bezlepek.uroven] || {txt: "BL"}).txt)}</span>` : ""; }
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
    const items = d.polozky.map(it => {
      const p = t.byId[it.misto], name = it.nazev && p ? `${esc(it.nazev)} <span class="muted">· ${esc(p.nazev)}</span>` : esc(it.nazev || (p ? p.nazev : "?"));
      const dop = it.doprava ? `<div class="hop">${Trip.ZPUSOB[it.doprava.zpusob] || "→"} ${it.doprava.min ? it.doprava.min + " min" : ""}${it.doprava.km ? " · " + it.doprava.km + " km" : ""}${it.doprava.poznamka ? " · " + esc(it.doprava.poznamka) : ""}</div>` : "";
      return `<li class="it${it.hotovo ? " done" : ""}" ${p ? `data-place="${esc(p.id)}"` : ""}>
        <div class="tc">${esc(it.cas || "")}</div>
        <div class="ib"><div class="in"><span class="ti">${typIco(p)}</span>${name} ${blBadge(p)}</div>
        ${it.poznamka ? `<div class="ip">${esc(it.poznamka)}</div>` : ""}${it.trvani_min ? `<div class="muted small">⏱ ${it.trvani_min} min</div>` : ""}</div></li>${dop}`;
    }).join("");
    return `<section class="day${d.datum === dnes ? " today" : ""}" id="den-${esc(d.datum)}">
      <div class="dh" style="--dc:${Trip.DAY_CLR[i % Trip.DAY_CLR.length]}"><b>Den ${i + 1}</b> · ${esc(Trip.fmtD(d.datum))}${d.datum === dnes ? " · <em>dnes</em>" : ""}<div class="dn">${esc(d.nazev || "")}</div></div>
      ${d.poznamka ? `<p class="ip">${esc(d.poznamka)}</p>` : ""}
      <ol class="items">${items || `<li class="muted">Bez programu</li>`}</ol>
      <div class="dact">
        ${pts.length >= 2 ? `<a class="nb google" href="${Trip.links.routeGoogle(pts, mode.google)}" target="_blank" rel="noopener">Trasa Google</a><a class="nb mapy" href="${Trip.links.routeMapy(pts, mode.mapy)}" target="_blank" rel="noopener">Trasa Mapy.com</a>` : ""}
        <a class="nb" href="${tripHash("mapa", "&den=" + d.datum)}">Na mapě</a>
      </div>
      ${up ? `<div class="stay" data-place="${esc(up.id)}">🛏️ ${esc(up.nazev)}</div>` : ""}
    </section>`;
  }).join("");
  $("#view").innerHTML = `<div class="pad">${html || `<p class="empty">Itinerář je prázdný.</p>`}</div>`;
  bindPlaces();
  const td = document.getElementById("den-" + dnes); if(td) td.scrollIntoView({block: "start"});
}

/* ---------- Mapa ---------- */
function destroyMap(){ if(S.map){ S.map.remove(); S.map = null; } }
function renderMap(){
  const t = S.trip, h = new URLSearchParams(location.hash.slice(1));
  if(h.has("den")) S.mapDay = h.get("den");
  $("#view").innerHTML = `<div class="mapwrap"><div class="mapbar">
      <select id="mDay"><option value="">Všechny dny</option>${t.dny.map((d, i) => `<option value="${esc(d.datum)}" ${S.mapDay === d.datum ? "selected" : ""}>Den ${i + 1} · ${esc(Trip.fmtD(d.datum))}</option>`).join("")}<option value="_vse" ${S.mapDay === "_vse" ? "selected" : ""}>Všechna místa</option></select>
      <label class="chk"><input type="checkbox" id="mBl" ${S.mapBl ? "checked" : ""}> jen bezlepek</label>
    </div><div id="map"></div></div>`;
  $("#mDay").onchange = e => { S.mapDay = e.target.value; drawMap(); };
  $("#mBl").onchange = e => { S.mapBl = e.target.checked; drawMap(); };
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
  drawMap();
}
function pin(p, label){
  const ty = Trip.TYPY[p.typ] || Trip.TYPY.jine;
  return L.divIcon({className: "pin" + (p.bezlepek ? " pbl" : ""), html: `<span style="background:${ty.clr}">${label ? `<b>${label}</b>` : ty.ico}</span>`, iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14]});
}
function drawMap(){
  if(!S.map) return;
  const t = S.trip, lay = S.mapLayer; lay.clearLayers();
  const bounds = [], seen = new Set();
  const addPlace = (p, label) => {
    if(!Trip.hasPos(p) || (S.mapBl && !p.bezlepek)) return;
    const mk = L.marker([p.lat, p.lon], {icon: pin(p, label)}).addTo(lay);
    mk.bindPopup(`<b>${esc(p.nazev)}</b> ${blBadge(p)}<br>${esc((Trip.TYPY[p.typ] || Trip.TYPY.jine).txt)}${p.adresa ? "<br>" + esc(p.adresa) : ""}<div class="pnav">${navBtns(p)}</div><a href="#" class="more" data-place="${esc(p.id)}">Detail…</a>`);
    bounds.push([p.lat, p.lon]); seen.add(p.id);
  };
  if(S.mapDay === "_vse") t.mista.forEach(p => addPlace(p));
  else t.dny.forEach((d, i) => {
    if(S.mapDay && S.mapDay !== d.datum) return;
    const pts = Trip.dayPoints(t, d), clr = Trip.DAY_CLR[i % Trip.DAY_CLR.length];
    if(!S.mapBl && pts.length >= 2) L.polyline(pts.map(p => [p.lat, p.lon]), {color: clr, weight: 4, opacity: .75, dashArray: S.mapDay ? null : "6 6"}).addTo(lay);
    let n = 0; for(const it of d.polozky){ const p = t.byId[it.misto]; if(p && !(S.mapDay ? false : seen.has(p.id))) addPlace(p, S.mapDay ? String(++n) : ""); }
  });
  if(S.mapBl) t.mista.filter(p => p.bezlepek && !seen.has(p.id)).forEach(p => addPlace(p));
  if(bounds.length) S.map.fitBounds(Trip.focusPoints(bounds), {padding: [30, 30], maxZoom: 16}); else S.map.setView([49.8, 15.5], 6);
  setTimeout(() => S.map && S.map.invalidateSize(), 50);
}

/* ---------- Místa ---------- */
function renderPlaces(){
  const t = S.trip, used = new Set(t.mista.map(p => p.typ));
  const list = t.mista.filter(p => !S.placeType || (S.placeType === "_bl" ? p.bezlepek : p.typ === S.placeType));
  const chips = [["", "Vše"], ["_bl", "🌾 Bezlepek"], ...Object.entries(Trip.TYPY).filter(([k]) => used.has(k)).map(([k, v]) => [k, v.ico + " " + v.txt])];
  $("#view").innerHTML = `<div class="pad"><div class="chips">${chips.map(([k, txt]) => `<button data-pt="${k}" class="${S.placeType === k ? "on" : ""}">${txt}</button>`).join("")}</div>
    ${list.map(p => `<div class="card place" data-place="${esc(p.id)}"><div class="in"><span class="ti">${typIco(p)}</span>${esc(p.nazev)} ${blBadge(p)}</div>
      ${p.adresa ? `<div class="muted small">${esc(p.adresa)}</div>` : ""}${p.bezlepek && p.bezlepek.poznamka ? `<div class="ip">${esc(p.bezlepek.poznamka)}</div>` : ""}</div>`).join("") || `<p class="empty">Žádná místa.</p>`}</div>`;
  document.querySelectorAll("[data-pt]").forEach(b => b.onclick = () => { S.placeType = b.dataset.pt; renderPlaces(); });
  bindPlaces();
}

/* ---------- Ubytování a doprava ---------- */
function renderStay(){
  const t = S.trip;
  const stays = t.ubytovani.map(u => { const p = t.byId[u.misto] || {nazev: u.misto};
    return `<div class="card"><div class="in">🛏️ <b>${esc(p.nazev)}</b></div>
      <div>${esc(Trip.fmtD(u.od))} ${esc(u.checkin || "")} → ${esc(Trip.fmtD(u.do))} ${esc(u.checkout || "")}</div>
      ${u.rezervace ? `<div class="muted small">Rezervace: ${esc(u.rezervace)}</div>` : ""}${u.kontakt ? `<div class="small">☎ <a href="tel:${esc(u.kontakt.replace(/\s/g, ""))}">${esc(u.kontakt)}</a></div>` : ""}
      ${u.cena != null ? `<div class="small">${esc(Trip.money(u.cena, u.mena || t.meta.mena))} · ${u.zaplaceno ? "zaplaceno" : "<b>nezaplaceno</b>"}</div>` : ""}
      ${u.poznamka ? `<div class="ip">${esc(u.poznamka)}</div>` : ""}<div class="pnav">${navBtns(p)}</div></div>`; }).join("");
  const dt = s => s ? `${Trip.fmtD(s.slice(0, 10))} ${s.slice(11, 16)}` : "";
  const trans = [...t.doprava].sort((a, b) => String(a.odjezd).localeCompare(String(b.odjezd))).map(x => `<div class="card">
      <div class="in">${Trip.DOPRAVA[x.typ] || "🧭"} <b>${esc(x.odkud || "")} → ${esc(x.kam || "")}</b></div>
      <div>${esc(dt(x.odjezd))}${x.prijezd ? " – " + esc(dt(x.prijezd)) : ""}${x.cislo ? " · " + esc(x.cislo) : ""}</div>
      ${x.rezervace ? `<div class="muted small">Rezervace: ${esc(x.rezervace)}</div>` : ""}${x.poznamka ? `<div class="ip">${esc(x.poznamka)}</div>` : ""}</div>`).join("");
  $("#view").innerHTML = `<div class="pad"><h2>Ubytování</h2>${stays || `<p class="empty">Bez ubytování.</p>`}<h2>Doprava</h2>${trans || `<p class="empty">Bez dopravy.</p>`}</div>`;
}

/* ---------- Balení ---------- */
function renderPack(){
  const t = S.trip, by = {};
  for(const b of t.baleni) (by[b.kategorie || "Ostatní"] = by[b.kategorie || "Ostatní"] || []).push(b);
  const done = t.baleni.filter(b => b.zabaleno).length;
  $("#view").innerHTML = `<div class="pad"><p class="muted">Zabaleno ${done} z ${t.baleni.length}. Odškrtávání v telefonu přibude s ukládáním (fáze 3).</p>
    ${Object.entries(by).map(([k, arr]) => `<h2>${esc(k)}</h2><ul class="pack">${arr.map(b => `<li class="${b.zabaleno ? "done" : ""}"><span class="cb">${b.zabaleno ? "☑" : "☐"}</span>${esc(b.polozka)}${b.pocet > 1 ? ` ×${b.pocet}` : ""} <span class="who">${esc(b.kdo === "vsichni" ? "všichni" : b.kdo || "")}</span></li>`).join("")}</ul>`).join("") || `<p class="empty">Seznam je prázdný – požádej Claude o návrh podle šablony.</p>`}</div>`;
}

/* ---------- Výdaje ---------- */
function renderExp(){
  const t = S.trip, e = Trip.expenses(t), lidi = t.meta.cestovatele;
  const curs = Object.keys(e.sum);
  const bal = curs.map(c => `<table class="bal"><tr><th>${esc(c)}</th><th>zaplatil</th><th>podíl</th><th>saldo</th></tr>${lidi.map(p => { const pa = e.paid[p + "|" + c] || 0, ow = e.owe[p + "|" + c] || 0, s = pa - ow;
    return `<tr><td>${esc(p)}</td><td>${Trip.money(pa)}</td><td>${Trip.money(ow)}</td><td class="${s >= 0 ? "pos" : "neg"}">${s >= 0 ? "+" : ""}${Trip.money(s)}</td></tr>`; }).join("")}</table>`).join("");
  $("#view").innerHTML = `<div class="pad"><h2>Celkem</h2><p>${curs.map(c => `<b>${Trip.money(e.sum[c], c)}</b>`).join(" · ") || "0"}</p>${bal}
    <h2>Položky</h2>${[...t.vydaje].sort((a, b) => String(b.datum).localeCompare(String(a.datum))).map(v => `<div class="card row"><div><div>${esc(v.popis)}</div><div class="muted small">${esc(Trip.fmtD(v.datum))} · ${esc(v.zaplatil || "")}${v.za_koho && v.za_koho.length ? " → " + v.za_koho.map(esc).join(", ") : ""}</div></div><b>${Trip.money(+v.castka || 0, v.mena || t.meta.mena)}</b></div>`).join("") || `<p class="empty">Zatím žádné výdaje.</p>`}</div>`;
}

/* ---------- Info ---------- */
function renderInfo(){
  const t = S.trip, m = t.meta;
  $("#view").innerHTML = `<div class="pad"><div class="card"><div class="tn">${esc(m.nazev)}</div><div>${esc(Trip.fmtRange(m.od, m.do))} · ${esc(m.stav)}</div>
      <div>👥 ${m.osoby.map(o => { const a = Trip.age(o, m.od); return esc(o.jmeno) + (a != null ? ` <span class="muted">(${a} let)</span>` : ""); }).join(", ")}</div>${m.popis ? `<p>${esc(m.popis)}</p>` : ""}
      ${m.aktivity && m.aktivity.length ? `<div class="muted small">Aktivity: ${m.aktivity.map(esc).join(", ")}</div>` : ""}</div>
    ${t.k_overeni.length ? `<h2>K ověření</h2><ul class="chk">${t.k_overeni.map(x => `<li>⚠️ ${esc(x)}</li>`).join("")}</ul>` : ""}
    ${t.poznamky ? `<h2>Poznámky</h2><div class="card pre">${esc(t.poznamky)}</div>` : ""}
    <p class="foot">Upraveno ${esc(m.upraveno || "?")} · ${esc(m.upravil || "")}</p></div>`;
}

/* ===================== detail místa (spodní panel) ===================== */
function bindPlaces(){ document.querySelectorAll("#view [data-place]").forEach(el => el.onclick = e => { if(e.target.closest("a")) return; openPlace(el.dataset.place); }); }
function openPlace(id){
  const t = S.trip, p = t.byId[id]; if(!p) return;
  const ty = Trip.TYPY[p.typ] || Trip.TYPY.jine, b = p.bezlepek;
  const inDays = t.dny.map((d, i) => d.polozky.some(it => it.misto === id) ? `Den ${i + 1} (${Trip.fmtD(d.datum)})` : null).filter(Boolean);
  $("#sheet").innerHTML = `<div class="grip"></div><h3>${ty.ico} ${esc(p.nazev)}</h3><div class="muted">${esc(ty.txt)}${inDays.length ? " · " + esc(inDays.join(", ")) : ""}</div>
    ${b ? `<div class="blbox ${Trip.BL[b.uroven] ? Trip.BL[b.uroven].cls : ""}"><b>🌾 ${esc((Trip.BL[b.uroven] || {txt: b.uroven}).txt)}</b>${b.poznamka ? "<br>" + esc(b.poznamka) : ""}<div class="small">Zdroj: ${esc(b.zdroj || "?")} · ${b.overeno ? "ověřeno " + esc(b.overeno) : "<b>neověřeno</b>"}</div></div>` : ""}
    ${p.adresa ? `<p>📍 ${esc(p.adresa)}</p>` : ""}${p.oteviraci_doba ? `<p>🕘 ${esc(p.oteviraci_doba)}</p>` : ""}${p.cena ? `<p>💶 ${esc(p.cena)}</p>` : ""}
    ${p.telefon ? `<p>☎ <a href="tel:${esc(p.telefon.replace(/\s/g, ""))}">${esc(p.telefon)}</a></p>` : ""}${p.web ? `<p>🌐 <a href="${esc(p.web)}" target="_blank" rel="noopener">${esc(p.web.replace(/^https?:\/\//, ""))}</a></p>` : ""}
    ${p.poznamka ? `<p class="ip">${esc(p.poznamka)}</p>` : ""}<div class="pnav big">${navBtns(p)}</div>`;
  $("#sheet").classList.remove("hidden"); $("#scrim").classList.remove("hidden");
}
function closeSheet(){ $("#sheet").classList.add("hidden"); $("#scrim").classList.add("hidden"); }

/* ===================== start ===================== */
$("#bBack").onclick = () => go("#");
$("#bSync").onclick = () => S.needLogin ? login() : sync();
$("#bSet").onclick = openSettings;
$("#scrim").onclick = closeSheet;
$("#tabs").onclick = e => { const b = e.target.closest("[data-tab]"); if(b) go(tripHash(b.dataset.tab)); };
document.addEventListener("click", e => { const a = e.target.closest("a.more[data-place]"); if(a){ e.preventDefault(); openPlace(a.dataset.place); } });
window.addEventListener("hashchange", route);
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
(async () => { await loadCached(); route(); await sync(); })();
