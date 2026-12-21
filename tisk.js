/* tisk.js – výstupy z cesty: tisková sestava A4 (PDF přes tisk prohlížeče), sdílení itineráře jako text, nápověda v aplikaci.
 *
 * Verze ke sdílení (výchozí) nikdy neobsahuje rezervace, kontakty ani ceny ubytování a dopravy; rezervační kódy se navíc
 * odstraní i z volných textů (popis, poznámky). Složka doklady/ se do výstupu nedostane nikdy.
 */
"use strict";

const Tisk = (() => {
  /** Kódy rezervací z polí „rezervace“ (např. ABC123) – hledají se pak i v poznámkách. */
  function codes(t){
    const s = new Set();
    for(const x of [...t.doprava, ...t.ubytovani]) for(const m of String(x.rezervace || "").matchAll(/[A-Z0-9][A-Z0-9-]{4,}/g)) if(/[A-Z]/.test(m[0]) || /\d{5}/.test(m[0])) s.add(m[0]);
    return [...s];
  }
  /** Vrátí funkci, která z textu odstraní kódy, telefony ubytování a kontaktní údaje. */
  function cleaner(t, hide){
    if(!hide) return s => String(s == null ? "" : s);
    const bad = [...codes(t), ...t.ubytovani.map(u => u.kontakt).filter(k => k && String(k).length > 4)];
    return s => { let x = String(s == null ? "" : s); for(const b of bad) x = x.split(b).join("•••"); return x.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "•••"); };
  }
  const dt = s => s ? `${Trip.fmtD(s.slice(0, 10))} ${s.slice(11, 16)}` : "";

  /** HTML sestavy. o = {hide, mista, ubyt, baleni, vydaje, poznamky} */
  function html(t, o){
    const c = cleaner(t, o.hide), e = s => esc(c(s)), m = t.meta;
    const bl = p => p && p.bezlepek ? ` <b class="pb${p.bezlepek.overeno ? "" : " pn"}">${esc((Trip.BL[p.bezlepek.uroven] || {txt: "BL"}).txt)}${p.bezlepek.overeno ? "" : " (neověřeno)"}</b>` : "";
    const day = (d, i) => { const u = t.ubytById[d.ubytovani], up = u && t.byId[u.misto];
      return `<section class="pd"><h2 style="--dc:${Trip.DAY_CLR[i % Trip.DAY_CLR.length]}">Den ${i + 1} · ${esc(Trip.fmtD(d.datum))}${d.nazev ? " – " + e(d.nazev) : ""}</h2>${d.poznamka ? `<p>${e(d.poznamka)}</p>` : ""}
        <table>${d.polozky.map(it => { const p = t.byId[it.misto], x = it.doprava; return `<tr><td class="pt">${esc(it.cas || "")}</td><td><b>${e(it.nazev || (p || {}).nazev)}</b>${it.nazev && p ? ` · ${e(p.nazev)}` : ""}${bl(p)}${p && p.adresa ? `<div>${e(p.adresa)}</div>` : ""}${it.poznamka ? `<div>${e(it.poznamka)}</div>` : ""}${x ? `<div class="px">→ ${Trip.ZPUSOB[x.zpusob] || ""} ${[x.min && x.min + " min", x.km && x.km + " km", x.poznamka && e(x.poznamka), x.overit && "ověřit"].filter(Boolean).join(" · ")}</div>` : ""}</td></tr>`; }).join("")}</table>${up ? `<p class="ps">🛏️ ${e(up.nazev)}</p>` : ""}</section>`; };
    const stay = u => { const p = t.byId[u.misto] || {}; return `<tr><td>${esc(Trip.fmtD(u.od))} – ${esc(Trip.fmtD(u.do))}</td><td><b>${e(p.nazev || u.misto)}</b>${p.adresa ? "<div>" + e(p.adresa) + "</div>" : ""} <span>${[u.checkin && "check-in " + u.checkin, u.checkout && "check-out " + u.checkout].filter(Boolean).map(esc).join(" · ")}</span>${o.hide ? "" : `<div>${[u.rezervace && "Rezervace: " + u.rezervace, u.kontakt && "Tel.: " + u.kontakt, u.cena != null && Trip.money(u.cena, u.mena || m.mena)].filter(Boolean).map(esc).join(" · ")}</div>`}</td></tr>`; };
    const tr = x => `<tr><td>${esc(dt(x.odjezd))}</td><td>${Trip.DOPRAVA[x.typ] || ""} <b>${e(x.odkud)} → ${e(x.kam)}</b>${x.cislo ? " · " + e(x.cislo) : ""}${x.prijezd ? " · příjezd " + esc(dt(x.prijezd)) : ""}${o.hide ? "" : `<div>${[x.rezervace && "Rezervace: " + x.rezervace, x.cena != null && Trip.money(x.cena, x.mena || m.mena)].filter(Boolean).map(esc).join(" · ")}</div>`}</td></tr>`;
    const blp = t.mista.filter(p => p.bezlepek), kat = {}; for(const b of t.baleni) (kat[b.kategorie || "Ostatní"] = kat[b.kategorie || "Ostatní"] || []).push(b);
    const B = o.vydaje && !o.hide ? Trip.budget(t) : null, z = n => n ? Trip.money(n) : "–", bez = x => Object.entries(x).map(([k, n]) => ` + ${Trip.money(n, k)}`).join("");
    return `<header><h1>${e(m.nazev)}</h1><p>${esc(Trip.fmtRange(m.od, m.do))} · ${m.cestovatele.map(esc).join(", ")}</p>${m.popis ? `<p>${e(m.popis)}</p>` : ""}</header>
      ${t.dny.map(day).join("")}
      ${o.ubyt ? `<section><h2>Doprava a ubytování</h2><table>${[...t.doprava].sort((a, b) => String(a.odjezd).localeCompare(String(b.odjezd))).map(tr).join("")}${t.ubytovani.map(stay).join("")}</table></section>` : ""}
      ${o.mista && blp.length ? `<section><h2>Bezlepková místa</h2><table>${blp.map(p => `<tr><td>${(Trip.TYPY[p.typ] || Trip.TYPY.jine).ico}</td><td><b>${e(p.nazev)}</b>${bl(p)}${p.adresa ? "<div>" + e(p.adresa) + "</div>" : ""}${p.bezlepek.poznamka ? "<div>" + e(p.bezlepek.poznamka) + "</div>" : ""}</td></tr>`).join("")}</table></section>` : ""}
      ${o.baleni && t.baleni.length ? `<section><h2>Balení</h2><div class="pk">${Object.entries(kat).map(([k, l]) => `<div><h3>${e(k)}</h3>${l.map(b => `<div>${b.kdo === "kazdy" ? t.meta.cestovatele.map(n => ((b.sbalil || {})[n] ? "☑" : "☐") + e(n[0])).join(" ") : b.zabaleno ? "☑" : "☐"} ${e(b.polozka)}${b.pocet > 1 ? " ×" + b.pocet : ""}${b.kdo && b.kdo !== "vsichni" && b.kdo !== "kazdy" ? " (" + e(b.kdo) + ")" : ""}</div>`).join("")}</div>`).join("")}</div></section>` : ""}
      ${B ? `<section><h2>Rozpočet (${esc(m.mena || "")})</h2><table class="pr"><tr><th></th><th>Plán</th><th>Skutečnost</th></tr>${B.skupiny.map(g => `<tr><th>${g.nazev}</th><th>${z(g.plan)}${bez(g.planBez)}</th><th>${z(g.skut)}${bez(g.skutBez)}</th></tr>${g.rows.filter(r => r.maPlan || r.pocet).map(r => `<tr><td>${e(r.nazev)}</td><td>${z(r.plan)}${bez(r.planBez)}</td><td>${z(r.skut)}${bez(r.skutBez)}</td></tr>`).join("")}`).join("")}<tr><th>Celkem</th><th>${z(B.celkem.plan)}${bez(B.celkem.planBez)}</th><th>${z(B.celkem.skut)}${bez(B.celkem.skutBez)}</th></tr></table></section>` : ""}
      ${o.poznamky && t.poznamky ? `<section><h2>Poznámky</h2><p class="pre">${e(t.poznamky)}</p></section>` : ""}
      <footer>Stav k ${esc(Trip.fmtD(Trip.today(), false))} ${Trip.today().slice(0, 4)}${o.hide ? " · bez rezervací a cen" : " · OBSAHUJE REZERVACE – nesdílet"}</footer>`;
  }
  /** Itinerář jako prostý text (zpráva) – vždy bez rezervací a cen. */
  function text(t, den){
    const c = cleaner(t, true), l = [`${t.meta.nazev} (${Trip.fmtRange(t.meta.od, t.meta.do)})`];
    t.dny.forEach((d, i) => { if(den && d.datum !== den) return; l.push("", `Den ${i + 1} – ${Trip.fmtD(d.datum)}${d.nazev ? ": " + d.nazev : ""}`);
      for(const it of d.polozky){ const p = t.byId[it.misto]; l.push(`${it.cas ? it.cas + " " : "• "}${it.nazev || (p || {}).nazev || ""}${it.nazev && p ? " – " + p.nazev : ""}`); } });
    return c(l.join("\n"));
  }
  function print(t, o){
    let box = $("#tisk"); if(!box){ box = document.createElement("div"); box.id = "tisk"; document.body.append(box); }
    box.innerHTML = html(t, o); const old = document.title; document.title = `${t.id}_${Trip.today()}${o.hide ? "" : "_s-rezervacemi"}`;   // název souboru PDF
    const end = () => { document.title = old; box.innerHTML = ""; window.removeEventListener("afterprint", end); }; window.addEventListener("afterprint", end);
    setTimeout(() => window.print(), 100);
  }
  async function open(){
    const t = S.trip, r = await form("PDF a sdílení", [{k: "hide", label: "Verze ke sdílení – bez rezervací, kontaktů a cen", type: "bool"}, {k: "ubyt", label: "Doprava a ubytování", type: "bool"}, {k: "mista", label: "Bezlepková místa", type: "bool"}, {k: "baleni", label: "Balení", type: "bool"}, {k: "vydaje", label: "Rozpočet (jen verze s cenami)", type: "bool"}, {k: "poznamky", label: "Poznámky", type: "bool"}],
      {hide: true, ubyt: true, mista: true, baleni: false, vydaje: false, poznamky: true}, {save: "Vytvořit PDF", actions: [["text", "Sdílet jako text"]], top: `<p class="muted small">Otevře se tisk – jako tiskárnu zvol „Uložit jako PDF“.</p>`});
    if(!r) return; if(r.act === "text") return share();
    print(t, {hide: true, ubyt: true, mista: true, baleni: false, vydaje: false, poznamky: true, ...r.set});
  }
  async function share(den){
    const x = text(S.trip, den); try{ if(navigator.share) await navigator.share({title: S.trip.meta.nazev, text: x}); else { await navigator.clipboard.writeText(x); toast("Itinerář je zkopírovaný – vlož ho do zprávy."); } }catch(e){ if(e.name !== "AbortError") toast("Sdílení se nepovedlo."); }
  }
  return {html, text, print, open, share, codes};
})();

/** Stručná nápověda v aplikaci (⚙ Nastavení). */
function openHelp(){
  openSheet(`<h3>Nápověda</h3><div class="help">
    <p><b>Kdo jsem:</b> v ⚙ Nastavení zvol své písmeno. Ukáže se u každé tvé změny.</p>
    <p><b>Přesouvání:</b> chyť ⠿ a táhni – bod mezi dny i celý den. Rezervace a noclehy zůstávají na svém datu.</p>
    <p><b>Mapa:</b> klepni vpravo na den → ostatní zešednou. „« body“ ukáže i místa dnů. Nové místo: podrž prst v mapě.</p>
    <p><b>Místa:</b> klepni na místo → upravit, přesunout, hotovo, foto.</p>
    <p><b>Výdaje:</b> klepni do sloupce Plán a zapiš částku. Skutečnost přidáš přes ＋ Výdaj, 📷 screenshot nebo 📄 CSV; před uložením vše zkontroluješ.</p>
    <p><b>PDF a sdílení:</b> záložka Info. Verze ke sdílení neobsahuje rezervace a ceny.</p>
    <p><b>Bez signálu:</b> upravuj dál, změny počkají v telefonu. „neuloženo“ nahoře → klepni na ⟳ a přihlas se.</p>
    <p><b>Něco se pokazilo:</b> starší verze jsou na Disku ve složce cesty v kos.</p></div><div class="fbtn"><button class="btn pri" id="hX">Zavřít</button></div>`);
  $("#hX").onclick = closeSheet;
}
