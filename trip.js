/* trip.js – formát cesty (SCHEMA_cesta.md, schema 1): načtení, pomocné výpočty, odkazy do navigací.
 * Žádné UI, žádný přístup k síti. Používá app.js; při změně formátu upravit i 03_skripty/kontrola_cesty.py.
 */
"use strict";

const Trip = (() => {
  const TYPY = {
    pamatka:    {ico: "🏛️", txt: "Památka",    clr: "#7b5ea7"},
    priroda:    {ico: "🌳", txt: "Příroda",    clr: "#2e8b57"},
    restaurace: {ico: "🍽️", txt: "Restaurace", clr: "#d9534f"},
    kavarna:    {ico: "☕", txt: "Kavárna",    clr: "#a0522d"},
    obchod:     {ico: "🛒", txt: "Obchod",     clr: "#e08e0b"},
    ubytovani:  {ico: "🛏️", txt: "Ubytování",  clr: "#1f6fb2"},
    parkovani:  {ico: "🅿️", txt: "Parkování",  clr: "#5b6b7a"},
    doprava:    {ico: "🚉", txt: "Doprava",    clr: "#3c4f63"},
    zabava:     {ico: "🎡", txt: "Zábava",     clr: "#c2185b"},
    jine:       {ico: "📍", txt: "Jiné",       clr: "#6c757d"},
  };
  const BL = {
    dedikovane:  {txt: "100% bez lepku",  cls: "bl1"},
    bl_menu:     {txt: "BL menu",         cls: "bl2"},
    na_pozadani: {txt: "BL na požádání",  cls: "bl3"},
    obchod:      {txt: "BL sortiment",    cls: "bl2"},
  };
  const ZPUSOB = {pesky: "🚶", auto: "🚗", mhd: "🚇", vlak: "🚆", kolo: "🚲", lod: "⛴️", let: "✈️", taxi: "🚕"};
  const DOPRAVA = {let: "✈️", vlak: "🚆", bus: "🚌", auto: "🚗", lod: "⛴️", pujcovna: "🔑", jine: "🧭"};
  const DNY = ["ne", "po", "út", "st", "čt", "pá", "so"];
  const DAY_CLR = ["#0f6e6a", "#d9534f", "#1f6fb2", "#e08e0b", "#7b5ea7", "#2e8b57", "#c2185b", "#5b6b7a"];

  /** Dnešní datum RRRR-MM-DD v místním čase. */
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const parseD = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
  const fmtD = (s, withDay = true) => { if(!s) return ""; const d = parseD(s); return (withDay ? DNY[d.getDay()] + " " : "") + d.getDate() + ". " + (d.getMonth() + 1) + "."; };
  const fmtRange = (a, b) => { if(!a) return ""; const A = parseD(a), B = parseD(b || a);
    return A.getFullYear() === B.getFullYear() ? `${A.getDate()}. ${A.getMonth() + 1}. – ${B.getDate()}. ${B.getMonth() + 1}. ${B.getFullYear()}` : `${fmtD(a, false)}${A.getFullYear()} – ${fmtD(b, false)}${B.getFullYear()}`; };
  const days = (a, b) => Math.round((parseD(b) - parseD(a)) / 864e5) + 1;

  /** Doplní chybějící pole a indexy, ať se s cestou dobře pracuje. Vstupní objekt nemění. */
  function normalize(raw){
    const t = JSON.parse(JSON.stringify(raw));
    t.meta = t.meta || {}; for(const k of ["mista", "dny", "ubytovani", "doprava", "baleni", "vydaje", "k_overeni"]) t[k] = Array.isArray(t[k]) ? t[k] : [];
    t.meta.osoby = (t.meta.cestovatele || []).map(c => typeof c === "string" ? {jmeno: c} : c);
    t.meta.cestovatele = t.meta.osoby.map(o => o.jmeno);
    t.byId = Object.fromEntries(t.mista.map(p => [p.id, p]));
    t.ubytById = Object.fromEntries(t.ubytovani.map(u => [u.id, u]));
    for(const d of t.dny) d.polozky = d.polozky || [];
    return t;
  }

  /** Skupina v seznamu cest podle stavu a data: probiha / budouci / archiv. */
  function phase(t){
    const m = t.meta, d = today();
    if(m.stav === "zrusena" || m.stav === "archiv") return "archiv";
    if(m.od <= d && d <= m.do) return "probiha";
    if(m.do < d) return "archiv";
    return "budouci";
  }

  const hasPos = p => p && typeof p.lat === "number" && typeof p.lon === "number";
  const ll = p => `${p.lat},${p.lon}`, lonlat = p => `${p.lon},${p.lat}`;

  const links = {
    mapy:   p => `https://mapy.com/fnc/v1/showmap?mapset=basic&center=${lonlat(p)}&zoom=17&marker=true`,
    google: p => `https://www.google.com/maps/search/?api=1&query=${ll(p)}`,
    waze:   p => `https://waze.com/ul?ll=${ll(p)}&navigate=yes`,
    /** Trasa přes body (min. 2). Google: max. 9 mezibodů; Mapy.com: max. 15. */
    routeGoogle(pts, mode = "driving"){
      if(pts.length < 2) return null;
      const w = pts.slice(1, -1).slice(0, 9).map(ll).join("|");
      return `https://www.google.com/maps/dir/?api=1&origin=${ll(pts[0])}&destination=${ll(pts[pts.length - 1])}` + (w ? `&waypoints=${encodeURIComponent(w)}` : "") + `&travelmode=${mode}`;
    },
    routeMapy(pts, type = "car_fast"){
      if(pts.length < 2) return null;
      const w = pts.slice(1, -1).slice(0, 15).map(lonlat).join(";");
      return `https://mapy.com/fnc/v1/route?mapset=basic&start=${lonlat(pts[0])}&end=${lonlat(pts[pts.length - 1])}` + (w ? `&waypoints=${w}` : "") + `&routeType=${type}`;
    },
  };

  /** Místa dne v pořadí programu (jen se souřadnicemi, bez opakování po sobě).
   *  Let rozdělí den na úseky (odlet doma / přílet v cíli) – vrací úsek s nejvíce místy, aby trasa nevedla přes letadlo. */
  function dayPoints(t, den){
    const segs = [[]];
    for(const it of den.polozky){
      const p = t.byId[it.misto], cur = segs[segs.length - 1];
      if(hasPos(p) && cur[cur.length - 1] !== p) cur.push(p);
      if(it.doprava && it.doprava.zpusob === "let") segs.push([]);
    }
    return segs.reduce((a, b) => b.length > a.length ? b : a, []);
  }
  /** Body pro přiblížení mapy bez odlehlých (např. letiště doma): vzdálenější než maxKm od mediánu se vynechají. */
  function focusPoints(pts, maxKm = 600){
    if(pts.length < 3) return pts;
    const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const mlat = med(pts.map(p => p[0])), mlon = med(pts.map(p => p[1]));
    const km = p => Math.hypot((p[0] - mlat) * 111, (p[1] - mlon) * 111 * Math.cos(mlat * Math.PI / 180));
    const f = pts.filter(p => km(p) <= maxKm);
    return f.length ? f : pts;
  }
  /** Převažující způsob dopravy dne → režim trasy. */
  function dayMode(den){
    const c = {}; for(const it of den.polozky) if(it.doprava) c[it.doprava.zpusob] = (c[it.doprava.zpusob] || 0) + 1;
    const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    const z = c.auto ? "auto" : top ? top[0] : "pesky";   // jakmile se ten den jede autem, trasa pro auto
    return {google: z === "auto" || z === "taxi" ? "driving" : z === "mhd" || z === "vlak" ? "transit" : z === "kolo" ? "bicycling" : "walking",
            mapy: z === "auto" || z === "taxi" ? "car_fast" : z === "kolo" ? "bike_road" : "foot_fast"};
  }

  /** Součty výdajů: celkem podle měny, kdo kolik zaplatil, kdo kolik má platit (podíly). */
  function expenses(t){
    const lidi = t.meta.cestovatele, sum = {}, paid = {}, owe = {};
    for(const v of t.vydaje){
      const cur = v.mena || t.meta.mena || "";
      sum[cur] = (sum[cur] || 0) + (+v.castka || 0);
      const k = (v.zaplatil || "?") + "|" + cur; paid[k] = (paid[k] || 0) + (+v.castka || 0);
      const za = v.za_koho && v.za_koho.length ? v.za_koho : lidi;
      for(const p of za){ const k2 = p + "|" + cur; owe[k2] = (owe[k2] || 0) + (+v.castka || 0) / za.length; }
    }
    return {sum, paid, owe};
  }

  /** Návrh seznamu na balení ze šablony podle aktivit a cestovatelů (položky, které v seznamu ještě nejsou). */
  function packingFromTemplate(t, tpl){
    const keys = ["vzdy", ...(t.meta.aktivity || [])], have = new Set(t.baleni.map(b => (b.polozka + "|" + (b.kdo || "")).toLowerCase())), out = [];
    let n = t.baleni.length;
    for(const k of keys) for(const it of tpl[k] || []){
      const kdo = it.na_osobu && t.meta.cestovatele.length ? t.meta.cestovatele : ["vsichni"];
      for(const who of kdo){
        const key = (it.polozka + "|" + who).toLowerCase(); if(have.has(key)) continue; have.add(key);
        out.push({id: "b" + (++n), kategorie: it.kategorie, polozka: it.polozka, kdo: who, zabaleno: false, zdroj: "sablona"});
      }
    }
    return out;
  }

  /** Věk osoby k datu (narozeni "RRRR" nebo "RRRR-MM"); null, když narození chybí. */
  function age(o, at){
    if(!o || !o.narozeni) return null;
    const [y, m] = String(o.narozeni).split("-").map(Number), d = parseD(at);
    let a = d.getFullYear() - y; if(m && d.getMonth() + 1 < m) a--; return a;
  }

  const money =(n, cur) => (Math.round(n * 100) / 100).toLocaleString("cs-CZ", {maximumFractionDigits: 2}) + (cur ? " " + cur : "");

  return {TYPY, BL, ZPUSOB, DOPRAVA, DAY_CLR, today, fmtD, fmtRange, days, normalize, phase, hasPos, links, dayPoints, focusPoints,dayMode, expenses, packingFromTemplate, money, age};
})();
