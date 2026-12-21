/* config.js – nastavení aplikace Cesty.
 * CLIENT_ID     OAuth Client ID (Google Cloud projekt „Cesty“, typ Web) – doplní se ve fázi nasazení; není tajné.
 * MAPY_API_KEY  klíč Mapy.com (developer.mapy.com, omezený na doménu aplikace); prázdný = podklad OpenStreetMap.
 * OSOBY         prefixy osob, které v aplikaci upravují (jen písmena – repozitář je veřejný).
 * LOCAL_DIRS    složky s cestami pro lokální vývoj (relativně ke kořeni projektu 23_Cesty).
 */
window.CESTY_CONFIG = {
  CLIENT_ID: "140471939581-ph68gj8hpgcrpfivi3b4a841ms71n1f9.apps.googleusercontent.com",
  SCOPE: "https://www.googleapis.com/auth/drive",
  MAPY_API_KEY: "",
  OSOBY: ["M", "A", "P"],
  LOCAL_DIRS: ["cesty/", "06_test/cesty/"],
};
