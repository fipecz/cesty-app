/* store.js – data aplikace Cesty.
 *
 *  Cache       – offline kopie v telefonu (IndexedDB): seznam cest a texty cesta.json.
 *  LocalStore  – čtení z lokálního serveru (vývoj na PC; kořen serveru = složka 23_Cesty).
 *  DriveStore  – Google Drive API v3: vyhledání souborů cesta.json, uložení se zálohou do kos/, kontrola souběhu (md5Checksum), fotky.
 *
 *  Rozhraní úložiště: listTrips() → [{key, folder, md5, canEdit}], readTrip(f) → text cesta.json, photo(rec, foto) → Blob;
 *                     DriveStore navíc save(rec, build) a uploadPhoto(rec, name, blob).
 *  Soubory na Disku se nikdy nemažou.
 */
"use strict";

const Cache = (() => {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const rq = indexedDB.open("cesty", 2);
    rq.onupgradeneeded = () => { const d = rq.result, has = n => d.objectStoreNames.contains(n);   // v2: + fotky; stávající data zůstanou
      if(!has("trips")) d.createObjectStore("trips", {keyPath: "key"}); if(!has("kv")) d.createObjectStore("kv"); if(!has("photos")) d.createObjectStore("photos"); };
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
    getPhoto: k => run("photos", "readonly", st => st.get(k)),
    putPhoto: (k, blob) => run("photos", "readwrite", st => st.put(blob, k)),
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
        if(n.endsWith("/") && !n.startsWith("_") && !n.startsWith(".")) out.push({key: dir + n, folder: n.replace(/\/$/, ""), path: dir + n + "cesta.json", md5: null, canEdit: true});
    return out;
  }
  async readTrip(f){
    const r = await fetch(this.base + f.path.split("/").map(encodeURIComponent).join("/"), {cache: "no-store"});
    if(!r.ok) throw new Error(`${f.folder}: cesta.json → ${r.status}`);
    return r.text();
  }
  async photo(rec, foto){
    const r = await fetch(this.base + (rec.key + "foto/" + foto.soubor).split("/").map(encodeURIComponent).join("/"));
    if(!r.ok) throw new Error("foto → " + r.status);
    return r.blob();
  }
}

/* ===================== DriveStore (Google Disk) ===================== */
class AuthError extends Error { constructor(m){ super(m || "Je potřeba se přihlásit ke Google Disku."); this.name = "AuthError"; } }
const DRIVE = "https://www.googleapis.com/drive/v3", UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
const qs = s => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Cesty = soubory „cesta.json“, ke kterým má účet přístup (vlastní i sdílené). Spolucestující vidí jen cesty, které mu někdo nasdílel.
 *  Vynechává se ukázka ve složce 06_test. Přihlášení Google Identity Services, token jen v paměti. */
class DriveStore {
  constructor(cfg){
    this.cfg = cfg; this.kind = "drive"; this.canWrite = true;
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

  async api(path, {method = "GET", params = {}, body, headers = {}, base = DRIVE, as = "json"} = {}){
    if(!this.hasToken()) throw new AuthError();
    const url = new URL(base + path);
    for(const [k, v] of Object.entries({supportsAllDrives: true, ...params})) if(v !== undefined && v !== null) url.searchParams.set(k, v);
    const read = method === "GET";                       // zápis se po výpadku sám neopakuje (řeší fronta změn)
    for(let attempt = 0; ; attempt++){
      let r;
      try{ r = await fetch(url, {method, body, headers: {...headers, Authorization: "Bearer " + this.token}}); }
      catch(e){ if(read && attempt < 2){ await sleep(800 * (attempt + 1)); continue; } throw new Error("Bez připojení k internetu."); }
      if(r.status === 401){ this.token = null; throw new AuthError("Přihlášení vypršelo – přihlas se znovu."); }
      if((r.status === 429 || (read && r.status >= 500)) && attempt < 3){ await sleep(700 * 2 ** attempt); continue; }
      if(!r.ok){ let msg = r.status + ""; try{ const j = await r.json(); msg += " – " + ((j.error && j.error.message) || ""); }catch(e){} throw new Error("Google Disk: " + msg); }
      return as === "json" ? r.json() : as === "blob" ? r.blob() : r.text();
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
    const files = await this.listAll("name='cesta.json' and trashed=false", "id,name,parents,md5Checksum,modifiedTime,capabilities(canEdit)");
    const out = [];
    for(const f of files){
      const dir = await this.folder(f.parents && f.parents[0]); if(!dir) continue;
      const up = await this.folder(dir.parent), up2 = up && await this.folder(up.parent);
      if(up2 && up2.name === "06_test") continue;                     // ukázka pro vývoj
      out.push({key: f.id, folder: dir.name, id: f.id, dir: f.parents[0], md5: f.md5Checksum || f.modifiedTime, canEdit: !(f.capabilities && f.capabilities.canEdit === false)});
    }
    return out;
  }
  readTrip(f){ return this.api("/files/" + (f.id || f.key), {params: {alt: "media"}, as: "text"}); }

  /* ---------- zápis ---------- */
  async sub(dir, name){
    const f = await this.listAll(`'${qs(dir)}' in parents and name='${qs(name)}' and mimeType='${FOLDER}' and trashed=false`, "id,name");
    if(f[0]) return f[0].id;
    return (await this.api("/files", {method: "POST", params: {fields: "id"}, headers: {"Content-Type": "application/json"}, body: JSON.stringify({name, mimeType: FOLDER, parents: [dir]})})).id;
  }
  async state(id){ const m = await this.api("/files/" + id, {params: {fields: "id,md5Checksum,modifiedTime,parents"}}); return {md5: m.md5Checksum || m.modifiedTime, dir: m.parents && m.parents[0]}; }
  /** Záloha aktuální verze z Disku do kos/cesta_RRRRMMDD-HHMM.json (UTC, při shodě _a, _b…). */
  async backup(id, dir){
    const kos = await this.sub(dir, "kos"), base = "cesta_" + new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    const have = new Set((await this.listAll(`'${qs(kos)}' in parents and name contains '${qs(base)}' and trashed=false`, "name")).map(f => f.name));
    let name = base + ".json"; for(let i = 0; have.has(name); i++) name = base + "_" + (i < 26 ? String.fromCharCode(97 + i) : i) + ".json";
    await this.api(`/files/${id}/copy`, {method: "POST", params: {fields: "id"}, headers: {"Content-Type": "application/json"}, body: JSON.stringify({name, parents: [kos]})});
    return name;
  }
  /** Uloží cestu. Vždy vychází z verze, která je PRÁVĚ na Disku: build(text) na ni nanese čekající změny a vrátí nový text.
   *  Těsně před zápisem se znovu ověří, že soubor mezitím nikdo nezměnil; když ano, postup se zopakuje nad novou verzí.
   *  needBackup(cizi) rozhodne o záloze (cizi = na Disku je verze, kterou tento telefon nezapsal). */
  async save(rec, build, needBackup){
    for(let i = 0; i < 5; i++){
      const st = await this.state(rec.key), foreign = st.md5 !== rec.md5;
      const text = foreign ? await this.readTrip(rec) : rec.text, next = build(text);
      if(next === null) return {text, md5: st.md5, foreign};           // změny už na Disku jsou
      const bak = needBackup(foreign) ? await this.backup(rec.key, st.dir || rec.dir) : null;
      if((await this.state(rec.key)).md5 !== st.md5) continue;         // někdo byl rychlejší → znovu
      const up = await this.api("/files/" + rec.key, {base: UPLOAD, method: "PATCH", params: {uploadType: "media", fields: "id,md5Checksum,modifiedTime"},
        headers: {"Content-Type": "application/json; charset=utf-8"}, body: new Blob([next], {type: "application/json"})});
      return {text: next, md5: up.md5Checksum || up.modifiedTime, foreign, bak};
    }
    throw new Error("Cestu teď ukládá někdo jiný – zkusím to znovu.");
  }
  async uploadPhoto(rec, name, blob){
    const foto = await this.sub((await this.state(rec.key)).dir || rec.dir, "foto");
    const b = "ce" + Math.random().toString(36).slice(2), meta = {name, parents: [foto], mimeType: "image/jpeg"};
    const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: image/jpeg\r\n\r\n`, blob, `\r\n--${b}--`]);
    return this.api("/files", {base: UPLOAD, method: "POST", params: {uploadType: "multipart", fields: "id,name"}, headers: {"Content-Type": "multipart/related; boundary=" + b}, body});
  }
  photo(rec, foto){ return this.api("/files/" + foto.drive, {params: {alt: "media"}, as: "blob"}); }
}

/** Kořen projektu vůči umístění aplikace (03_skripty/mobil/ → ../../). */
function localBase(){ return new URL("../../", location.href).href; }
