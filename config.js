/* config.js – nastavení aplikace Cesty.
 * CLIENT_ID     OAuth Client ID (Google Cloud projekt „Cesty“, typ Web) – doplní se ve fázi nasazení; není tajné.
 * MAPY_API_KEY  klíč Mapy.com (developer.mapy.com, omezený na doménu aplikace); prázdný = podklad OpenStreetMap.
 * LOCAL_DIRS    složky s cestami pro lokální vývoj (relativně ke kořeni projektu 23_Cesty).
 */
window.CESTY_CONFIG = {
  CLIENT_ID: "",
  SCOPE: "https://www.googleapis.com/auth/drive",
  MAPY_API_KEY: "",
  LOCAL_DIRS: ["cesty/", "06_test/cesty/"],
};
