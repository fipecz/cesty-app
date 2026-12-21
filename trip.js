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
  /* Barvy dnů – záměrně bez šedé: šedá na mapě znamená „nevybraný den“. */
  const DAY_CLR = ["#0f6e6a", "#d9534f", "#1f6fb2", "#e08e0b", "#7b5ea7", "#3a9d4e", "#c2185b", "#8d5524", "#00a0d0", "#7a8f00", "#3949ab", "#b23c17"];
  /* Rozpočet: předpřipravené řádky (plán × skutečnost). „kat“ = hodnota vydaje[].kategorie, vazba výdaje na řádek je vydaje[].radek. */
  const SKUPINY = {cesta: "🚗 Cesta", ubytko: "🛏️ Ubytko", ostatni: "🎟️ Ostatní"};
  const RADKY = [
    ["letenky", "cesta", "Letenky", "doprava"], ["auto", "cesta", "Auto / půjčovna", "doprava"], ["benzin", "cesta", "Benzin", "doprava"],
    ["pojisteni", "cesta", "Pojištění", "doprava"], ["parkovani", "cesta", "Parkování, mýto", "doprava"], ["mhd", "cesta", "Vlak, bus, MHD, taxi", "doprava"], ["cesta-jine", "cesta", "Cesta – jiné", "doprava"],
    ["ubytovani", "ubytko", "Ubytování", "ubytovani"], ["ubytko-poplatky", "ubytko", "Poplatky, úklid, kauce", "ubytovani"],
    ["vstupy", "ostatni", "Vstupy", "vstupne"], ["jidlo", "ostatni", "Jídlo", "jidlo"], ["nakupy", "ostatni", "Nákupy", "nakupy"], ["zazitky", "ostatni", "Zážitky", "vstupne"], ["ostatni-jine", "ostatni", "Ostatní – jiné", "jine"],
  ].map(([id, skupina, nazev, kat]) => ({id, skupina, nazev, kat}));
  /** Starší výdaje bez pole radek → řádek podle kategorie. */
  const KAT_RADEK = {doprava: "cesta-jine", ubytovani: "ubytovani", jidlo: "jidlo", vstupne: "vstupy", nakupy: "nakupy", jine: "ostatni-jine"};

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
    t.meta = t.meta || {}; for(const k of ["mista", "dny", "ubytovani", "doprava", "baleni", "vydaje", "k_overeni", "zmeny", "rozpocet"]) t[k] = Array.isArray(t[k]) ? t[k] : [];
    t.meta.osoby = (t.meta.cestovatele || []).map(c => typeof c === "string" ? {jmeno: c} : c);
    t.meta.cestovatele = t.meta.osoby.map(o => o.jmeno);
    t.byId = Object.fromEntries(t.mista.map(p => [p.id, p]));
    t.ubytById = Object.fromEntries(t.ubytovani.map(u => [u.id, u]));
    for(const d of t.dny) d.polozky = d.polozky || [];
    mergePacking(t);
    return t;
  }

  /* ----- balení: jeden společný seznam, každá osoba má své zaškrtnutí -----
   * kdo = "kazdy" (každý zvlášť) | "vsichni" (společná věc, stačí jednou) | <jméno>; sbalil = {<jméno>: true}.
   * zabaleno se z toho dopočítává a zůstává v souboru kvůli starším verzím a skriptům. */
  const names = t => (t.meta.cestovatele || []).map(c => typeof c === "string" ? c : c.jmeno);
  const packFor = (b, n) => b.kdo === "kazdy" || b.kdo === "vsichni" || !b.kdo || b.kdo === n;
  function packDone(t, b){
    const s = b.sbalil || {}, l = names(t);
    if(b.kdo === "kazdy") return l.length > 0 && l.every(n => s[n]);
    if(b.kdo && b.kdo !== "vsichni") return !!s[b.kdo];
    return Object.values(s).some(Boolean);
  }
  /** Převod staršího seznamu (řádek pro každou osobu zvlášť) na společný. Vrací {staré id: {id, jmeno}} pro změny čekající ve frontě. */
  function mergePacking(t){
    const l = names(t), alias = {}, grp = {};
    for(const b of t.baleni || []){
      if(b.zabaleno && !b.sbalil){   // staré zaškrtnutí bez osoby: u společné věci připsat tomu, kdo ji zaškrtl
        const n = l.includes(b.kdo) ? b.kdo : l.find(x => x[0] === b.zmenil) || l[0];
        if(n) b.sbalil = b.kdo === "kazdy" ? Object.fromEntries(l.map(x => [x, true])) : {[n]: true};
      }
      if(l.includes(b.kdo)){ const k = [b.kategorie || "", b.polozka || "", b.pocet || 1].join("|").toLowerCase(); (grp[k] = grp[k] || []).push(b); }
    }
    if(l.length > 1) for(const g of Object.values(grp)){
      if(!l.every(n => g.some(b => b.kdo === n))) continue;   // sloučit jen řádky, které dohromady pokrývají všechny
      const f = g[0], s = {}; for(const b of g){ alias[b.id] = {id: f.id, jmeno: b.kdo}; if(b.sbalil && b.sbalil[b.kdo]) s[b.kdo] = true; }
      f.kdo = "kazdy"; if(Object.keys(s).length) f.sbalil = s; else delete f.sbalil;
      f.zabaleno = packDone(t, f); t.baleni = t.baleni.filter(b => b === f || !g.includes(b));
    }
    return alias;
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

  /** Částka v hlavní měně cesty; null = chybí kurz. meta.kurzy = {"CZK": 25.1} znamená 1 <hlavní měna> = 25,1 CZK. */
  function toMain(t, castka, mena){
    if(!mena || mena === t.meta.mena) return +castka || 0;
    const k = +((t.meta.kurzy || {})[mena]); return k > 0 ? (+castka || 0) / k : null;
  }
  /** Rozpočet plán × skutečnost po řádcích a skupinách. Částky bez kurzu se NEpřičítají, vrací se zvlášť v bezKurzu {mena: částka}. */
  function budget(t){
    const plan = Object.fromEntries(t.rozpocet.map(r => [r.id, r]));
    const rows = [...RADKY.map(r => ({...r})), ...t.rozpocet.filter(r => !RADKY.some(x => x.id === r.id)).map(r => ({id: r.id, skupina: SKUPINY[r.skupina] ? r.skupina : "ostatni", nazev: r.nazev || r.id, kat: "jine", vlastni: true}))];
    const byId = Object.fromEntries(rows.map(r => [r.id, r])), miss = (o, c, x) => { o[c] = (o[c] || 0) + x; };
    for(const r of rows){
      Object.assign(r, {plan: 0, skut: 0, pocet: 0, maPlan: false, planBez: {}, skutBez: {}});
      const p = plan[r.id]; if(p && typeof p.plan === "number"){ r.maPlan = true; const v = toMain(t, p.plan, p.mena); if(v === null) miss(r.planBez, p.mena, p.plan); else r.plan = v; }
    }
    for(const v of t.vydaje){
      const r = byId[v.radek] || byId[KAT_RADEK[v.kategorie]] || byId["ostatni-jine"], x = toMain(t, v.castka, v.mena); r.pocet++;
      if(x === null) miss(r.skutBez, v.mena, +v.castka || 0); else r.skut += x;
    }
    const sum = list => { const o = {plan: 0, skut: 0, planBez: {}, skutBez: {}}; for(const r of list){ o.plan += r.plan; o.skut += r.skut; for(const k of ["planBez", "skutBez"]) for(const [c, x] of Object.entries(r[k])) miss(o[k], c, x); } return o; };
    return {rows, byId, skupiny: Object.keys(SKUPINY).map(k => { const l = rows.filter(r => r.skupina === k); return {id: k, nazev: SKUPINY[k], rows: l, ...sum(l)}; }), celkem: sum(rows)};
  }
  const rowOf = v => v.radek || KAT_RADEK[v.kategorie] || "ostatni-jine";

  /** Návrh seznamu na balení ze šablony podle aktivit a cestovatelů (položky, které v seznamu ještě nejsou). */
  function packingFromTemplate(t, tpl){
    const keys = ["vzdy", ...(t.meta.aktivity || [])], l = names(t), out = [], all = t.baleni.map(b => ({p: String(b.polozka).toLowerCase(), kdo: b.kdo || "vsichni"}));
    let n = t.baleni.length;
    for(const k of keys) for(const it of tpl[k] || []){
      const p = it.polozka.toLowerCase(), ma = all.filter(x => x.p === p); if(ma.some(x => x.kdo === "kazdy" || x.kdo === "vsichni")) continue;
      // osobní věc: jeden řádek „každý zvlášť“; když ji už má jen někdo, doplní se ostatním
      const kdo = !it.na_osobu || !l.length ? (ma.length ? [] : ["vsichni"]) : ma.length ? l.filter(n => !ma.some(x => x.kdo === n)) : l.length > 1 ? ["kazdy"] : l;
      for(const who of kdo){
        all.push({p, kdo: who});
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

  /* ===================== změny (operace) =====================
   * Každá úprava v aplikaci je malá operace {uid, kdo, cas, popis, op, …}. Čeká ve frontě v telefonu a při ukládání se nanese
   * na verzi, která je právě na Disku – úpravy tří lidí se tak slučují po polích, nepřepisuje se celý soubor.
   * Provedené operace jsou v historii zmeny[]; podle uid se stejná operace nikdy neprovede dvakrát. */
  const MAX_ZMEN = 300;
  const findItem = (t, id) => { for(const d of t.dny) { const i = (d.polozky || []).findIndex(x => x.id === id); if(i >= 0) return {d, i, it: d.polozky[i]}; } return null; };
  const put = (o, set) => { for(const [k, v] of Object.entries(set || {})) if(v === null || v === undefined || v === "") delete o[k]; else o[k] = v; };
  const insert = (arr, x, before) => { const i = before ? arr.findIndex(y => y.id === before) : -1; if(i < 0) arr.push(x); else arr.splice(i, 0, x); };
  /** Dvojice položka → následující položka; po přesunu se u změněných dvojic označí údaj o přejezdu k ověření. */
  const pairs = t => { const m = {}; for(const d of t.dny) (d.polozky || []).forEach((x, i, a) => { m[x.id] = a[i + 1] ? a[i + 1].id : ""; }); return m; };

  /** Dny s programem, fotkami nebo noclehem, které by nový termín odřízl. */
  const daysOutside = (t, od, doo) => t.dny.filter(d => (d.datum < od || d.datum > doo) && ((d.polozky || []).length || (d.fotky || []).length || d.ubytovani));

  const OPS = {
    /** Přidání nebo úprava záznamu v kolekci (mista, ubytovani, doprava, baleni, vydaje, rozpocet). */
    set(t, o){
      const c = t[o.col] = t[o.col] || []; let x = c.find(y => y.id === o.id);
      if(!x){ if(!o.novy) return false; x = {id: o.id, pridal: o.kdo}; c.push(x); } else if(!o.tise) x.zmenil = o.kdo;
      put(x, o.set); if(!o.tise) x.zmeneno = o.cas;
      if(o.col === "baleni") x.zabaleno = packDone(t, x);   // po změně „Kdo“ přepočítat
    },
    del(t, o){
      const c = t[o.col] || [], i = c.findIndex(y => y.id === o.id); if(i < 0) return false;
      if(o.col === "mista" && (t.dny.some(d => (d.polozky || []).some(x => x.misto === o.id)) || (t.ubytovani || []).some(u => u.misto === o.id))) return false;
      c.splice(i, 1); if(o.col === "ubytovani") for(const d of t.dny) if(d.ubytovani === o.id) delete d.ubytovani;
    },
    item(t, o){
      const f = findItem(t, o.id);
      if(f){ put(f.it, o.set); if(!o.tise){ f.it.zmenil = o.kdo; f.it.zmeneno = o.cas; } return; }
      const d = o.novy && t.dny.find(x => x.datum === o.den); if(!d) return false;
      const it = {id: o.id, pridal: o.kdo, zmeneno: o.cas}; put(it, o.set); insert(d.polozky = d.polozky || [], it, o.pred);
    },
    /** Přesun bodu do dne o.den před položku o.pred (prázdné = na konec). */
    move(t, o){
      const f = findItem(t, o.id), d = t.dny.find(x => x.datum === o.den); if(!f || !d || o.pred === o.id) return false;
      f.d.polozky.splice(f.i, 1); insert(d.polozky = d.polozky || [], f.it, o.pred); f.it.zmenil = o.kdo; f.it.zmeneno = o.cas;
    },
    /** Vyřadí bod z programu; místo v seznamu míst zůstává. */
    delItem(t, o){ const f = findItem(t, o.id); if(!f) return false; f.d.polozky.splice(f.i, 1); },
    day(t, o){ const d = t.dny.find(x => x.datum === o.den); if(!d) return false; put(d, o.set); d.zmenil = o.kdo; d.zmeneno = o.cas; },
    /** Přesun celého dne: program se přesune na jiné datum a dny mezi nimi se posunou.
     *  Datum, fotky a ubytování (noc) zůstávají na svém místě, protože jsou vázané na rezervace. */
    moveDay(t, o){
      const a = t.dny.findIndex(d => d.datum === o.z), b = t.dny.findIndex(d => d.datum === o.na); if(a < 0 || b < 0 || a === b) return false;
      const prog = t.dny.map(({datum, ubytovani, fotky, ...p}) => p); const [x] = prog.splice(a, 1); x.zmenil = o.kdo; x.zmeneno = o.cas; prog.splice(b, 0, x);
      t.dny = t.dny.map((d, i) => ({datum: d.datum, ...prog[i], ...(d.ubytovani ? {ubytovani: d.ubytovani} : {}), ...(d.fotky ? {fotky: d.fotky} : {})}));
    },
    /** Fotka z cesty ke dni; odebrání smaže jen odkaz, soubor ve foto/ na Disku zůstává. */
    foto(t, o){ const d = t.dny.find(x => x.datum === o.den); if(!d) return false; d.fotky = d.fotky || []; if(!d.fotky.some(f => f.soubor === o.foto.soubor)) d.fotky.push({...o.foto, pridal: o.kdo}); },
    delFoto(t, o){ const d = t.dny.find(x => x.datum === o.den), i = d && d.fotky ? d.fotky.findIndex(f => f.soubor === o.soubor) : -1; if(i < 0) return false; d.fotky.splice(i, 1); if(!d.fotky.length) delete d.fotky; },
    /** Seřadí program dne podle času; položka bez času zůstává za tou, za kterou byla. */
    sortDay(t, o){
      const d = t.dny.find(x => x.datum === o.den); if(!d) return false; let last = "";
      d.polozky = (d.polozky || []).map((x, i) => ({x, i, c: last = x.cas || last})).sort((p, q) => p.c.localeCompare(q.c) || p.i - q.i).map(p => p.x);
    },
    /** Zaškrtnutí v balení za jednu osobu – samostatná operace, aby se telefony navzájem nepřepisovaly. */
    pack(t, o){
      const b = (t.baleni || []).find(x => x.id === o.id); if(!b || !names(t).includes(o.osoba)) return false;
      const s = {...(b.sbalil || {})}; if(o.on) s[o.osoba] = true; else delete s[o.osoba];
      if(Object.keys(s).length) b.sbalil = s; else delete b.sbalil;
      b.zabaleno = packDone(t, b); b.zmenil = o.kdo; b.zmeneno = o.cas;
    },
    /** Hromadné přidání (import výdajů) = jeden řádek v historii. */
    bulk(t, o){ const c = t[o.col] = t[o.col] || []; for(const x of o.zaznamy) if(!c.some(y => y.id === x.id)){ const n = {id: x.id, pridal: o.kdo, zmeneno: o.cas}; put(n, x.set); c.push(n); } },
    root(t, o){ put(t, o.set); },
    meta(t, o){ put(t.meta, o.set); },
    /** Změna termínu: doplní chybějící dny, prázdné dny mimo termín odebere. Den s obsahem mimo termín = změna se neprovede. */
    termin(t, o){
      if(!(o.od <= o.do) || days(o.od, o.do) > 90 || daysOutside(t, o.od, o.do).length) return false;
      const by = Object.fromEntries(t.dny.map(d => [d.datum, d])), out = [], x = parseD(o.od);
      for(let i = days(o.od, o.do); i > 0; i--){ const s = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; out.push(by[s] || {datum: s, nazev: "", polozky: []}); x.setDate(x.getDate() + 1); }
      t.dny = out; t.meta.od = o.od; t.meta.do = o.do;
    },
    kurz(t, o){ const k = {...(t.meta.kurzy || {})}; put(k, {[o.mena]: o.kurz}); t.meta.kurzy = k; },
    check(t, o){ const i = (t.k_overeni || []).indexOf(o.text); if(i < 0) return false; t.k_overeni.splice(i, 1); },
    /** Přejmenuje cestovatele všude (balení, výdaje). */
    rename(t, o){
      const l = t.meta.cestovatele || [], i = l.findIndex(c => (typeof c === "string" ? c : c.jmeno) === o.z);
      if(i < 0 || l.some(c => (typeof c === "string" ? c : c.jmeno) === o.na)) return false;
      if(typeof l[i] === "string") l[i] = o.na; else l[i].jmeno = o.na;
      for(const b of t.baleni || []) { if(b.kdo === o.z) b.kdo = o.na; if(b.sbalil && o.z in b.sbalil){ b.sbalil[o.na] = b.sbalil[o.z]; delete b.sbalil[o.z]; } }
      for(const v of t.vydaje || []){ if(v.zaplatil === o.z) v.zaplatil = o.na; if(v.za_koho) v.za_koho = v.za_koho.map(p => p === o.z ? o.na : p); }
    },
  };
  /** Nanese operace na text cesta.json. Vrací {text, done, failed}; text = null, když není co zapsat. Vstup nemění. */
  function applyOps(text, ops){
    const t = JSON.parse(text), done = [], failed = [];
    if(!t || !t.meta || !Array.isArray(t.dny) || !Array.isArray(t.mista)) throw new Error("Soubor cesta.json má neočekávaný obsah – neukládám.");
    t.zmeny = t.zmeny || []; const have = new Set(t.zmeny.map(z => z.id));
    const alias = mergePacking(t);
    for(let o of ops){
      if(have.has(o.uid)) continue;
      const orig = o;
      if(o.op === "set" && o.col === "baleni" && !o.novy && o.set && "zabaleno" in o.set){   // zaškrtnutí uložené ve frontě starší verzí
        const a = alias[o.id], b = t.baleni.find(x => x.id === (a ? a.id : o.id)), l = names(t);
        o = {...o, op: "pack", id: a ? a.id : o.id, on: !!o.set.zabaleno, osoba: a ? a.jmeno : b && l.includes(b.kdo) ? b.kdo : l.find(n => n[0] === o.kdo) || l[0]};
      }
      const before = pairs(t);
      if(!OPS[o.op] || OPS[o.op](t, o) === false){ failed.push(orig); continue; }
      const after = pairs(t);
      if(o.op !== "moveDay") for(const d of t.dny) for(const x of d.polozky || []) if(x.doprava && x.id in before && before[x.id] !== after[x.id]) x.doprava.overit = true;
      t.zmeny.push({id: o.uid, cas: o.cas, kdo: o.kdo, popis: o.popis}); done.push(orig);
    }
    if(!done.length) return {text: null, done, failed, t};
    t.zmeny = t.zmeny.slice(-MAX_ZMEN);
    const l = done[done.length - 1]; t.meta.upraveno = l.cas; t.meta.upravil = l.kdo;
    return {text: JSON.stringify(t, null, 2) + "\n", done, failed, t};
  }

  /** Místa po dnech: [{den, i, radky:[{it, p}]}] + místa mimo program. */
  function placesByDay(t){
    const used = new Set(), days = t.dny.map((den, i) => ({den, i, radky: den.polozky.filter(it => t.byId[it.misto]).map(it => { used.add(it.misto); return {it, p: t.byId[it.misto]}; })}));
    return {days, rest: t.mista.filter(p => !used.has(p.id))};
  }
  /** Pevná doprava (let, vlak, bus, loď) ve dnech mezi dvěma daty včetně – varování při přesunu dne. */
  function fixedTransport(t, a, b){
    const [x, y] = a < b ? [a, b] : [b, a];
    return t.doprava.filter(d => ["let", "vlak", "bus", "lod"].includes(d.typ) && d.odjezd && d.odjezd.slice(0, 10) >= x && d.odjezd.slice(0, 10) <= y);
  }
  /** Souřadnice z textu „49.1, 17.5“, „49.1N, 17.5E“ nebo z odkazu Google Maps / Mapy.com / Waze. */
  function parsePos(s){
    s = decodeURIComponent(String(s || "").trim().replace(/%(?![0-9a-f]{2})/gi, "%25")); if(!s) return null; let m, r = null;
    const ok = (a, b) => Math.abs(a) <= 90 && Math.abs(b) <= 180 ? {lat: +(+a).toFixed(6), lon: +(+b).toFixed(6)} : null;
    if(/^https?:/i.test(s)){
      if(/mapy\.(cz|com)/i.test(s)){
        const x = s.match(/[?&]x=(-?[\d.]+)/), y = s.match(/[?&]y=(-?[\d.]+)/), c = s.match(/[?&]center=(-?[\d.]+),(-?[\d.]+)/);
        return x && y ? ok(y[1], x[1]) : c ? ok(c[2], c[1]) : null;
      }
      m = s.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) || s.match(/[?&](?:q|query|ll|destination)=(-?[\d.]+),\s*(-?[\d.]+)/) || s.match(/@(-?[\d.]+),(-?[\d.]+)/);
      return m ? ok(m[1], m[2]) : null;
    }
    m = s.match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i);
    if(m) r = ok((/s/i.test(m[2] || "") ? -1 : 1) * m[1], (/w/i.test(m[4] || "") ? -1 : 1) * m[3]);
    return r;
  }
  const slug = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "") || "x";
  const newId = pre => slug(pre) + "-" + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5).padEnd(3, "0");

  const money = (n, cur) => (Math.round(n * 100) / 100).toLocaleString("cs-CZ", {minimumFractionDigits: Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2, maximumFractionDigits: 2}) + (cur ? " " + cur : "");

  return {TYPY, BL, ZPUSOB, DOPRAVA, DAY_CLR, SKUPINY, RADKY, today, fmtD, fmtRange, days, normalize, phase, hasPos, links, dayPoints, focusPoints, dayMode, expenses, packDone, packFor, packingFromTemplate, money, age,
    applyOps, findItem, placesByDay, fixedTransport, parsePos, newId, budget, rowOf, daysOutside};
})();
