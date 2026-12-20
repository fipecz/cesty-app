/* store.js – data aplikace Cesty.
 *
 *  Cache       – offline kopie v telefonu (IndexedDB): seznam cest a texty cesta.json.
 *  LocalStore  – čtení z lokálního serveru (vývoj na PC; kořen serveru = složka 23_Cesty).
 *  DriveStore  – Google Drive API v3: připraví se ve fázi 3 podle vzoru 26_13_Recepty/03_skripty/mobil/store.js
 *                (vyhledání souborů cesta.json, uložení se zálohou do kos/, kontrola souběhu md5Checksum).
 *
 *  Rozhraní úložiště: listTrips() → [{key, folder, name, md5}], readTrip(f) → text cesta.json.
 *  Na Disku se nikdy nic nemaže.
 */
"use strict";

const Cache = (() => {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const rq = indexedDB.open("cesty", 1);
    rq.onupgradeneeded = () => { const d = rq.result; d.createObjectStore("trips", {keyPath: "key"}); d.createObjectStore("kv"); };
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  }));
  async function run(store, mode, fn){
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), rq = fn(t.objectStore(store));
      t.oncomplete = () => res(rq && "result" in rq ? rq.result : undefined);
      t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  return {
    allTrips: () => run("trips", "readonly", st => st.getAll()),
    putTrip: rec => run("trips", "readwrite", st => st.put(rec)),
    /** Odebere jen offline kopii v telefonu (cesta na Disku zmizela nebo přestala být sdílená). */
    forgetTrip: key => run("trips", "readwrite", st => st.delete(key)),
    get: k => run("kv", "readonly", st => st.get(k)),
    set: (k, v) => run("kv", "readwrite", st => st.put(v, k)),
  };
})();

/** Čte cesty přes lokální server (python -m http.server --bind 127.0.0.1, kořen = 23_Cesty). Jen čtení. */
class LocalStore {
  constructor(base, dirs){ this.base = base; this.dirs = dirs; this.kind = "local"; this.canWrite = false; }
  get label(){ return "Lokální soubory (vývoj)"; }
  async listDir(dir){
    const r = await fetch(this.base + dir, {cache: "no-store"});
    if(!r.ok) return [];
    return [...(await r.text()).matchAll(/href="([^"?#]+)"/gi)].map(m => decodeURIComponent(m[1]));
  }
  async listTrips(){
    const out = [];
    for(const dir of this.dirs)
      for(const n of await this.listDir(dir))
        if(n.endsWith("/") && !n.startsWith("_") && !n.startsWith(".")) out.push({key: dir + n, folder: n.replace(/\/$/, ""), path: dir + n + "cesta.json", md5: null});
    return out;
  }
  async readTrip(f){
    const r = await fetch(this.base + f.path.split("/").map(encodeURIComponent).join("/"), {cache: "no-store"});
    if(!r.ok) throw new Error(`${f.folder}: cesta.json → ${r.status}`);
    return r.text();
  }
}

/* ===================== DriveStore (Google Disk) ===================== */
class AuthError extends Error { constructor(m){ super(m || "Je potřeba se přihlásit ke Google Disku."); this.name = "AuthError"; } }
const DRIVE = "https://www.googleapis.com/drive/v3";
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Cesty = soubory „cesta.json“, ke kterým má účet přístup (vlastní i sdílené). Spolucestující vidí jen cesty, které mu někdo nasdílel.
 *  Vynechává se ukázka ve složce 06_test. Přihlášení Google Identity Services, token jen v paměti. Zatím jen čtení. */
class DriveStore {
  constructor(cfg){
    this.cfg = cfg; this.kind = "drive"; this.canWrite = false;
    this.token = null; this.exp = 0; this.tc = null; this.pending = null; this.folders = {};
    this.user = localStorage.getItem("cesty_user") || "";
  }
  get label(){ return "Google Disk" + (this.user ? " · " + this.user : ""); }
  hasToken(){ return !!this.token && Date.now() < this.exp - 60000; }

  loadGis(){
    if(this.gisP) return this.gisP;
    return this.gisP = new Promise((res, rej) => {
      if(window.google && google.accounts && google.accounts.oauth2) return res();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true;
      s.onload = () => res(); s.onerror = () => { this.gisP = null; rej(new Error("Nepodařilo se načíst přihlášení Google (jsi online?).")); };
      document.head.appendChild(s);
    });
  }
  /** Musí se volat přímo z kliknutí (otevírá okno Google). */
  signIn(){
    if(!this.cfg.CLIENT_ID) return Promise.reject(new Error("V config.js chybí CLIENT_ID (Google Cloud projekt Cesty)."));
    if(!(window.google && google.accounts && google.accounts.oauth2)){ this.loadGis(); return Promise.reject(new Error("Přihlášení se ještě načítá – zkus to za pár sekund znovu.")); }
    if(!this.tc){
      this.tc = google.accounts.oauth2.initTokenClient({
        client_id: this.cfg.CLIENT_ID, scope: this.cfg.SCOPE,
        callback: resp => {
          const p = this.pending; this.pending = null; if(!p) return;
          if(resp.error) return p.rej(new AuthError("Přihlášení se nezdařilo: " + resp.error));
          if(!google.accounts.oauth2.hasGrantedAllScopes(resp, this.cfg.SCOPE)) return p.rej(new AuthError("Bez povolení přístupu k Disku aplikace cesty nenačte."));
          this.token = resp.access_token; this.exp = Date.now() + (+resp.expires_in || 3600) * 1000; p.res();
        },
        error_callback: err => {
          const p = this.pending; this.pending = null; if(!p) return;
          p.rej(new AuthError(err && err.type === "popup_closed" ? "Přihlášení bylo zavřeno." : "Přihlašovací okno se neotevřelo (blokování oken?)."));
        },
      });
    }
    return new Promise((res, rej) => {
      this.pending = {res, rej};
      this.tc.requestAccessToken({prompt: this.user ? "" : "consent", login_hint: this.user || undefined});
    }).then(async () => {
      try{ const a = await this.api("/about", {params: {fields: "user(emailAddress)"}}); this.user = a.user.emailAddress || ""; localStorage.setItem("cesty_user", this.user); }catch(e){}
    });
  }
  signOut(){
    try{ if(this.token && window.google) google.accounts.oauth2.revoke(this.token, () => {}); }catch(e){}
    this.token = null; this.exp = 0; this.user = ""; localStorage.removeItem("cesty_user");
  }

  async api(path, {params = {}, as = "json"} = {}){
    if(!this.hasToken()) throw new AuthError();
    const url = new URL(DRIVE + path);
    for(const [k, v] of Object.entries({supportsAllDrives: true, ...params})) if(v !== undefined && v !== null) url.searchParams.set(k, v);
    for(let attempt = 0; ; attempt++){
      let r;
      try{ r = await fetch(url, {headers: {Authorization: "Bearer " + this.token}}); }
      catch(e){ if(attempt < 2){ await sleep(800 * (attempt + 1)); continue; } throw new Error("Bez připojení k internetu."); }
      if(r.status === 401){ this.token = null; throw new AuthError("Přihlášení vypršelo – přihlas se znovu."); }
      if((r.status === 429 || r.status >= 500) && attempt < 3){ await sleep(700 * 2 ** attempt); continue; }
      if(!r.ok){ let msg = r.status + ""; try{ const j = await r.json(); msg += " – " + ((j.error && j.error.message) || ""); }catch(e){} throw new Error("Google Disk: " + msg); }
      return as === "json" ? r.json() : r.text();
    }
  }
  async listAll(q, fields){
    const out = []; let pageToken;
    do{
      const r = await this.api("/files", {params: {q, fields: `nextPageToken,files(${fields})`, pageSize: 1000, pageToken, includeItemsFromAllDrives: true}});
      out.push(...r.files); pageToken = r.nextPageToken;
    }while(pageToken);
    return out;
  }
  /** Název a nadřazená složka (s pamětí); null, když ke složce účet nemá přístup. */
  async folder(id){
    if(!id) return null;
    if(id in this.folders) return this.folders[id];
    try{ const f = await this.api("/files/" + id, {params: {fields: "id,name,parents"}}); return this.folders[id] = {name: f.name, parent: f.parents && f.parents[0]}; }
    catch(e){ if(e instanceof AuthError) throw e; return this.folders[id] = null; }
  }
  async listTrips(){
    const files = await this.listAll("name='cesta.json' and trashed=false", "id,name,parents,md5Checksum,modifiedTime");
    const out = [];
    for(const f of files){
      const dir = await this.folder(f.parents && f.parents[0]); if(!dir) continue;
      const up = await this.folder(dir.parent), up2 = up && await this.folder(up.parent);
      if(up2 && up2.name === "06_test") continue;                     // ukázka pro vývoj
      out.push({key: f.id, folder: dir.name, id: f.id, md5: f.md5Checksum || f.modifiedTime});
    }
    return out;
  }
  readTrip(f){ return this.api("/files/" + f.id, {params: {alt: "media"}, as: "text"}); }
}

/** Kořen projektu vůči umístění aplikace (03_skripty/mobil/ → ../../). */
function localBase(){ return new URL("../../", location.href).href; }
