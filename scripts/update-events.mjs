// Aggiorna docs/events.json leggendo direttamente l'API di Open Data Hub (Alto Adige).
// Gira ogni notte su GitHub Actions (vedi .github/workflows/update-events.yml).
// Non usa AI: titoli, date, coordinate e link arrivano dall'API.
//
// Fonti:
//   - Open Data Hub (CC0)                     → eventi "odh-…"
//   - data/extra.json   (altre fonti, Trentino, Bellunese, locali)  → copiati se non ancora passati
//   - data/manual.json  (eventi inseriti a mano)                     → copiati sempre, hanno la precedenza
//   - data/overrides.json  {"odh-XXXXXXXX": {"hidden": true} | {"st": "annullato"}}
//
// Uso: node scripts/update-events.mjs            (scrive docs/events.json)
//      node scripts/update-events.mjs --dry      (non scrive, mostra solo il riepilogo)

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { scanSites } from "./scan-sites.mjs";
import { fetchTrentino } from "./trentino.mjs";
import { linkFromSitemaps } from "./apt-sitemap.mjs";
import { fetchBellunese } from "./bellunese.mjs";
import { completeLanguages, alternates } from "./lang-links.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = f => path.join(ROOT, f);
const DRY = process.argv.includes("--dry");
const DAYS = 30;
const ODH = "https://tourism.opendatahub.com/v1/Event";

const REG_GARDENA = "D2633A1EC24E11D18F1B006097B8970B";
const REG_BADIA = "D2633A26C24E11D18F1B006097B8970B";
const CORVARA = [46.5497, 11.8735];
const BBOX = { s: 45.66, n: 47.10, w: 10.37, e: 12.75 };

// ---------- utilità ----------
const readJson = async (f, def) => { try { return JSON.parse(await readFile(P(f), "utf8")); } catch { return def; } };
const today = () => new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Rome" })).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.hypot(x, y) * R; };
const strip = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").trim();
const hhmm = t => (t && /^\d{1,2}:\d{2}/.test(t) && !/^00:00(:00)?$/.test(t)) ? t.slice(0, 5).padStart(5, "0") : "";

async function getJson(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { if (i === tries) throw e; await sleep(2000 * i); }
  }
}
// Stato HTTP di una pagina: 200…399 = ok, 404/410 = non esiste, 0 = errore di rete.
async function pageStatus(url) {
  const opt = m => ({ method: m, redirect: "follow", signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0 (compatible; eventi-dolomiti link check)", "Accept": "text/html,*/*" } });
  try {
    let r = await fetch(url, opt("HEAD"));
    if (r.status === 405 || r.status === 403 || r.status === 501) r = await fetch(url, opt("GET"));
    return r.status;
  } catch { return 0; }
}
const isBroken = st => st === 404 || st === 410;
const T0 = Date.now(), BUDGET_MS = 9 * 60 * 1000; // il controllo dei link si ferma dopo 9 minuti e riprende la notte dopo
const timeLeft = () => Date.now() - T0 < BUDGET_MS;
const log = m => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${m}`);
async function pageOk(url) {
  try {
    const r = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "User-Agent": "Mozilla/5.0 (eventi-dolomiti link check)" } });
    return r.ok;
  } catch { return false; }
}

// Con il parametro "fields" l'API restituisce chiavi piatte ("Detail.it.Title"): le riportiamo a oggetti.
function unflatten(o) {
  const r = {};
  for (const [k, v] of Object.entries(o || {})) {
    const parts = k.split(".");
    let cur = r;
    for (let i = 0; i < parts.length - 1; i++) cur = (cur[parts[i]] = (cur[parts[i]] && typeof cur[parts[i]] === "object") ? cur[parts[i]] : {});
    const last = parts.at(-1);
    cur[last] = (v && typeof v === "object" && !Array.isArray(v) && cur[last] && typeof cur[last] === "object") ? { ...cur[last], ...v } : v;
  }
  return r;
}
// Id: alcuni record hanno 32 caratteri esadecimali, altri il formato con trattini (GUID)
const normId = id => String(id || "").replace(/_REDUCED$/i, "");

// ---------- link ----------
const ltsIt = id => "https://www.suedtirol.info/it/it/esperienze-eventi/eventi-alto-adige/pdp-evento." + id;
const gardena = id => ({
  it: `https://www.valgardena.it/it/dettaglio/base/events/evento/${id}/`,
  de: `https://www.valgardena.it/de/detail/base/events/event/${id}/`,
  en: `https://www.valgardena.it/en/detail/base/events/event/${id}/`,
});
const AB = {
  it: "https://www.altabadia.org/it/eventi-alta-badia/dettaglio/event/",
  de: "https://www.altabadia.org/de/events/veranstaltungen-alta-badia/detail/event/",
  en: "https://www.altabadia.org/en/alta-badia-events/detail/event/",
};
function abSlug(t) {
  let s = String(t || "").toLowerCase().replace(/®/g, "r");
  for (const [a, b] of [["ä", "ae"], ["ö", "oe"], ["ü", "ue"], ["ß", "ss"]]) s = s.split(a).join(b);
  s = s.replace(/['’`]/g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, "-");
  return s.replace(/-+/g, "-").replace(/^-|-$/g, "");
}
// Il link dell'organizzatore vale solo se porta a una pagina dedicata all'evento.
const GENERIC = /^(events?|eventi|veranstaltungen|manifestazioni|news|home|index\.html?|programm[ae]?|wochenprogramm|weekly-program(me)?|weekly-programme|programma-settimanale.*|highlights?|top-events|tutte-le-manifestazioni|alle-veranstaltungen|all-events|eventi-e-esperienze|events-erlebnisse|events-experiences|calendario|kalender|calendar|agenda)$/i;
const BAD_HOST = /(^|\.)(facebook\.com|instagram\.com|forms\.gle|docs\.google\.com|feverup\.com|wa\.me|linktr\.ee|youtube\.com|tiktok\.com)$/i;
function specificUrl(u) {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol) || BAD_HOST.test(url.hostname) || !url.hostname.includes(".")) return false;
    if (/opendatahub/i.test(url.hostname)) return false;
    const seg = url.pathname.split("/").filter(Boolean).filter(s => !/^(it|de|en|ita|deu|eng|it-it|de-de|en-gb)$/i.test(s));
    if (!seg.length) return false;
    const last = decodeURIComponent(seg[seg.length - 1]).replace(/\.(html?|php|aspx)$/i, "");
    if (GENERIC.test(last)) return false;
    // nome dell'evento (parole con trattino) oppure un numero/id
    return /[a-z]{3,}[-_][a-z0-9]{2,}/i.test(last) || /\d{2,}/.test(last);
  } catch { return false; }
}

// ---------- categorie per gli eventi nuovi (quelli già noti tengono le loro) ----------
const CAT_RULES = [
  ["musica", /konzert|concert|musik|music|band|chor|coro|choir|jazz|gospel|orchest|dj\b|party|disco|sound|live/i],
  ["tradizione", /krampus|nikolaus|nicol|tuifl|advent|avvento|krippe|presep|fackel|fiaccol|brauch|tradiz|weihnacht|natale|christkind|kirchtag|sagra/i],
  ["sport", /hockey|ski|sci\b|slalom|weltcup|world cup|coppa|rodel|slitt|langlauf|fondo|lauf|corsa|race|gara|biathlon|snowboard|eislauf|pattin|sprint|tour\b/i],
  ["gusto", /markt|mercat|market|wein|vino|wine|käse|formagg|degust|verkost|kuchl|cucina|kochen|brunch|frühstück|colazione|cena|dinner|aperitiv|glühwein|food|gourmet|gusto|bäck/i],
  ["famiglie", /kinder|bambin|kids|famil|children|kasperl|puppen|burattin|zauber|magic|bastel|laborator/i],
  ["natura", /wander|escurs|hike|schneeschuh|ciaspol|snowshoe|natur|alm\b|malga|sentier|wald|bosco|sunrise|alba|stern|stelle|vollmond/i],
  ["cultura", /theater|teatro|ausstell|mostra|exhib|museum|museo|führung|visita|lesung|lettura|kabarett|cabaret|film|kino|cinema|vortrag|art\b|kunst|arte/i],
];
function cats(text) {
  const out = [];
  const t2 = String(text || "").replace(/apr[eèé]s[- ]?ski/gi, " party "); // après-ski = musica/festa, non sport
  for (const [c, re] of CAT_RULES) if (re.test(t2) && out.length < 3) out.push(c);
  return out.length ? out : ["cultura"];
}

// ---------- valle: quella del punto noto più vicino ----------
let VREF = [];
const PROV_VALLI = { bz: ["badia", "gardena", "siusi", "ega", "pusteria", "aurina", "isarco", "vipiteno", "bolzano", "merano", "venosta", "oltradige"],
  tn: ["fassa", "fiemme", "primiero", "trento", "paganella", "nonsole", "giudicarie", "valsugana", "garda", "vallagarina"],
  bl: ["arabba", "cortina", "agordino", "zoldo", "cadore", "belluno", "comelico"] };
function valley(lat, lon, prov) {
  let best = null, bd = 1e9;
  for (const [a, b, v] of VREF) { if (prov && !PROV_VALLI[prov].includes(v)) continue; const d = km(lat, lon, a, b); if (d < bd) { bd = d; best = v; } }
  return prov ? (bd <= 12 ? best : null) : (best || "bolzano");
}
// provincia dal CAP dell'indirizzo del luogo (38… Trento, 39… Bolzano, 32… Belluno): ogni paese appartiene alla sua provincia
function provFromZip(it) {
  for (const L of ["it", "de", "en"]) { const z = String(it.ContactInfos?.[L]?.ZipCode || "").trim(); if (/^38\d{3}$/.test(z)) return "tn"; if (/^39\d{3}$/.test(z)) return "bz"; if (/^32\d{3}$/.test(z)) return "bl"; }
  return null;
}
function valleyOf(it, lat, lon) {
  const base = valley(lat, lon), pz = provFromZip(it);
  if (!pz || PROV_VALLI[pz].includes(base)) return base;
  return valley(lat, lon, pz) || base; // il CAP dice un'altra provincia e il luogo è vicino al confine: vale la provincia del CAP
}

// ---------- date ----------
function datesOf(ev, from, to) {
  const list = (ev.EventDate || []).map(x => ({
    from: String(x.From || x.from || "").slice(0, 10),
    to: String(x.To || x.to || x.From || "").slice(0, 10),
    s: hhmm(x.Begin || x.begin || ""), e: hhmm(x.End || x.end || ""),
  })).filter(x => x.from);
  const days = [];
  for (const x of list) {
    for (let d = x.from; d <= x.to && days.length < 400; d = addDays(d, 1)) {
      if (d >= from && d <= to) days.push({ d, s: x.s, e: x.e });
      if (x.to.slice(0, 4) - x.from.slice(0, 4) > 1) break;
    }
  }
  const uniq = [...new Map(days.map(x => [x.d + x.s, x])).values()].sort((a, b) => (a.d + a.s).localeCompare(b.d + b.s));
  // Periodo lungo (es. mercatino tutti i giorni): un intervallo invece di 30 date
  const span = list.length ? [list.map(x => x.from).sort()[0], list.map(x => x.to).sort().at(-1)] : null;
  if (uniq.length > 10 && span) return { per: { from: span[0] < from ? from : span[0], to: span[1] } };
  return uniq.length ? { dates: uniq.map(x => { const o = { d: x.d }; if (x.s) o.s = x.s; if (x.e) o.e = x.e; return o; }) } : null;
}

// ---------- scheda completa (dati CC0; immagini solo CC0 / CC-BY con il loro copyright) ----------
function paragraphs(h, max = 3500) {
  const txt = String(h || "")
    .replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const ps = txt.split(/\n+/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = []; let n = 0;
  for (const p of ps) { if (n + p.length > max) break; out.push(p); n += p.length; }
  return out;
}
function contact(ci) {
  if (!ci) return null;
  const o = {};
  if (ci.CompanyName) o.name = String(ci.CompanyName).trim();
  if (ci.Phonenumber) o.tel = String(ci.Phonenumber).trim();
  if (ci.Email) o.mail = String(ci.Email).trim();
  if (ci.Url) { let u = String(ci.Url).trim(); if (!/^https?:/i.test(u)) u = "https://" + u.replace(/^\/+/, ""); u = u.replace(/^http:/i, "https:"); u = u.replace(/^http:/i, "https:"); try { if (new URL(u).hostname.includes(".") && !/opendatahub/i.test(u)) o.web = u; } catch {} }
  const addr = [ci.Address, [ci.ZipCode, ci.City].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  if (addr) o.addr = addr;
  return Object.keys(o).length ? o : null;
}
function buildDetail(it, when) {
  const D = it.Detail || {}, L = ["it", "de", "en"], det = { desc: {}, how: {}, org: {}, info: {}, price: {} };
  for (const l of L) {
    det.desc[l] = paragraphs(D[l]?.BaseText || D.de?.BaseText || D.it?.BaseText);
    const how = paragraphs(D[l]?.GetThereText, 600); if (how.length) det.how[l] = how;
    const org = contact(it.OrganizerInfos?.[l] || it.OrganizerInfos?.de || it.OrganizerInfos?.it); if (org) det.org[l] = org;
    const inf = contact(it.ContactInfos?.[l] || it.ContactInfos?.de || it.ContactInfos?.it); if (inf) det.info[l] = inf;
    const pr = it.EventPrice?.[l] || it.EventPrices?.[l]?.[0] || it.EventPrices?.[l];
    const prTxt = [pr?.Price != null && pr?.Price !== "" ? `${pr.Price} €` : "", strip(pr?.ShortDesc || pr?.Description || pr?.Pricedesc || "")].filter(Boolean).join(" – ");
    if (prTxt) det.price[l] = prTxt;
  }
  det.img = (it.ImageGallery || [])
    .filter(g => g?.ImageUrl && /^(CC0|CC-BY)/i.test(String(g.License || "")))
    .slice(0, 4)
    .map(g => ({ u: String(g.ImageUrl).replace(/^http:/, "https:"), lic: g.License, c: String(g.CopyRight || g.LicenseHolder || "").trim(), alt: g.ImageTitle?.it || g.ImageTitle?.de || "" }));
  det.when = when;
  det.fonte = "LTS / Open Data Hub (CC0)";
  for (const k of ["how", "org", "info", "price"]) if (!Object.keys(det[k]).length) delete det[k];
  if (!det.img.length) delete det.img;
  return det;
}

// ---------- main ----------
setTimeout(() => { log("Tempo scaduto: interrompo (vedi l'ultimo passaggio sopra)"); process.exit(1); }, 32 * 60 * 1000).unref();
async function main() {
  const T = today(), END = addDays(T, DAYS);
  const prev = await readJson("docs/events.json", []);
  const extra = await readJson("data/extra.json", []);
  // eventi dei locali letti ogni mattina dall'AI di Claude (K1, Club Max, Super G, La Baita…): data/locali-ai.json
  for (const e of await readJson("data/locali-ai.json", [])) if (e?.id && !extra.some(x => x.id === e.id)) extra.push(e);
  const manual = await readJson("data/manual.json", []);
  const ovr = await readJson("data/overrides.json", {});
  const cache = await readJson("data/link-cache.json", {});
  VREF = await readJson("data/valli-ref.json", []);
  const prevById = new Map(prev.map(e => [e.id, e]));

  // 1) scarica tutte le pagine
  let fields = ["Id", "Detail.it.Title", "Detail.de.Title", "Detail.en.Title", "Detail.it.BaseText", "Detail.de.BaseText", "Detail.en.BaseText",
    "EventDate", "Latitude", "Longitude", "GpsInfo", "LocationInfo.MunicipalityInfo.Name.it", "LocationInfo.RegionInfo.Id",
    "Detail.it.GetThereText", "Detail.de.GetThereText", "Detail.en.GetThereText",
    "ContactInfos", "OrganizerInfos", "ImageGallery", "EventPrice", "EventPrices", "LicenseInfo.License", "Active"].join(",");
  const items = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const url = `${ODH}?pagesize=200&pagenumber=${page}&begindate=${T}&enddate=${END}&removenullvalues=true&origin=eventi-dolomiti&fields=${fields}`;
    let j;
    try { j = await getJson(url); }
    catch (err) { // se un campo facoltativo non è accettato, riprova senza
      if (page !== 1 || !/HTTP 400/.test(err.message)) throw err;
      fields = fields.replace(",EventPrice,EventPrices", ""); console.log("Campi prezzo non accettati: riprovo senza");
      j = await getJson(url.replace(/fields=[^&]*/, "fields=" + fields));
    }
    pages = j.TotalPages || 1;
    items.push(...(j.Items || []).map(unflatten));
    console.log(`ODH pagina ${page}/${pages}: ${(j.Items || []).length} eventi`);
  }

  // 2) duplicati di titolo Alta Badia (stesso slug nella stessa lingua → -1, -2 …), nell'ordine dell'API
  const abCount = { it: {}, de: {}, en: {} }, abSuffix = new Map();
  for (const it of items) {
    if (it?.LocationInfo?.RegionInfo?.Id !== REG_BADIA) continue;
    const id = normId(it.Id), s = {};
    for (const l of ["it", "de", "en"]) {
      const sl = abSlug(it.Detail?.[l]?.Title || it.Detail?.de?.Title || it.Detail?.it?.Title);
      const n = abCount[l][sl] || 0; abCount[l][sl] = n + 1;
      s[l] = { slug: sl, n };
    }
    abSuffix.set(id, s);
  }

  log(`scaricati ${items.length} record, costruisco gli eventi`);
  // 3) costruisci gli eventi
  const out = [], stats = { odh: 0, nuovi: 0, badia: 0, gardena: 0, org: 0, lts: 0, senzaCoord: 0, nonCC0: 0, abFalliti: 0 };
  const abChecks = [];
  const details = new Map();
  const fonti = [], senzaFonte = [];
  const drop = { inattivo: 0, senzaDate: 0, senzaTitolo: 0 };
  if (items[0]) console.log("Esempio record:", JSON.stringify(items[0]).slice(0, 1500));
  let nItem = 0;
  for (const it of items) {
    if (++nItem % 200 === 0) log(`… ${nItem} record elaborati`);
    if (it.Active === false) { drop.inattivo++; continue; }
    const lic = it.LicenseInfo?.License;
    if (lic && lic !== "CC0") { stats.nonCC0++; continue; }
    const ID = normId(it.Id);
    const id = "odh-" + ID.replace(/-/g, "").slice(0, 8).toUpperCase();
    const lat = +(it.Latitude || it.GpsInfo?.[0]?.Latitude || 0), lon = +(it.Longitude || it.GpsInfo?.[0]?.Longitude || 0);
    if (!lat || !lon || lat < BBOX.s || lat > BBOX.n || lon < BBOX.w || lon > BBOX.e) { stats.senzaCoord++; continue; }
    const when = datesOf(it, T, END);
    if (!when) { drop.senzaDate++; continue; }

    const old = prevById.get(id);
    const D = it.Detail || {};
    const tIt = (D.it?.Title || D.de?.Title || D.en?.Title || "").trim();
    if (!tIt) { drop.senzaTitolo++; continue; }
    const tDe = (D.de?.Title || tIt).trim(), tEn = (D.en?.Title || D.de?.Title || tIt).trim();
    const short = (h, max = 160) => { const s = strip(h); if (!s) return ""; const cut = s.match(/^.{20,}?[.!?](\s|$)/); const r = (cut ? cut[0] : s).trim(); return r.length > max ? r.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : r; };

    const e = {
      id,
      t: { it: tIt, de: tDe, en: tEn },
      v: valleyOf(it, lat, lon),
      p: old?.p || it.LocationInfo?.MunicipalityInfo?.Name?.it || "",
      lat: +lat.toFixed(4), lon: +lon.toFixed(4),
      c: old?.c || cats(`${tIt} ${tDe} ${tEn}`),
      prec: "esatta",
      st: "ok",
      x: old?.x || { it: short(D.it?.BaseText), de: short(D.de?.BaseText), en: short(D.en?.BaseText || D.de?.BaseText) },
      ...when,
    };
    // link
    // nessun rimando a suedtirol.info: senza link specifico la pagina completa è la nostra (docs/e/ID.json)
    const src = { n: "", u: "", lts: ID };
    details.set(id, buildDetail(it, when));
    e.det = 1;
    const reg = it.LocationInfo?.RegionInfo?.Id;
    if (old?.src?.loc && reg !== REG_GARDENA) {
      // link già verificati (a mano o in passato): si tengono
      Object.assign(src, { loc: old.src.loc, n: old.src.n, u: old.src.u });
      if (reg === REG_BADIA) stats.badia++; else stats.org++;
    } else if (reg === REG_GARDENA) {
      src.loc = gardena(ID); src.n = "valgardena.it (Val Gardena)"; src.u = src.loc.it; stats.gardena++;
    } else if (reg === REG_BADIA) {
      abChecks.push({ e, src, s: abSuffix.get(ID) });
    } else {
      const C = it.ContactInfos || {}, loc = {};
      for (const l of ["it", "de", "en"]) { const u = (C[l]?.Url || "").trim().replace(/^http:\/\//i, "https://"); if (u && specificUrl(u)) loc[l] = u; }
      if (Object.keys(loc).length) {
        src.loc = loc; src.n = new URL(Object.values(loc)[0]).hostname.replace(/^www\./, ""); src.u = loc.it || Object.values(loc)[0]; stats.org++;
      } else stats.lts++;
    }
    e.src = src;
    { // fonti: tutti i link che il sistema turistico dà come contatto, anche quelli generici
      const C = it.ContactInfos || {}, seen = new Set();
      for (const l of ["it", "de", "en"]) {
        let u = String(C[l]?.Url || "").trim(); if (!u) continue;
        if (!/^https?:/i.test(u)) u = "https://" + u.replace(/^\/+/, "");
        u = u.replace(/^http:/i, "https:");
        let h; try { h = new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { continue; }
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || seen.has(u)) continue; seen.add(u);
        fonti.push({ h, u, id, t: tIt, v: e.v, p: e.p, spec: specificUrl(u), d: (e.dates?.[0]?.d) || e.per?.from || "", ev: e });
      }
      if (!seen.size) senzaFonte.push({ id, t: tIt, v: e.v, p: e.p });
    }
    if (!old) stats.nuovi++;
    out.push(e);
  }

  log(`eventi costruiti: ${out.length}; link Alta Badia da verificare: ${abChecks.length}`);
  // 4) Alta Badia: verifica i link nuovi (pagina esistente) e salva in cache
  for (const { e, src, s } of abChecks) {
    if (!s) { stats.lts++; continue; }
    const loc = {}; let ok = true;
    for (const l of ["it", "de", "en"]) loc[l] = AB[l] + s[l].slug + (s[l].n ? "-" + s[l].n : "");
    const key = loc.it;
    if ((cache[key] === undefined || cache[key] === false) && timeLeft()) { const st = await pageStatus(key); cache[key] = isBroken(st) ? false : st >= 200 && st < 400 ? true : undefined; await sleep(400); }
    ok = cache[key] === true;
    if (ok) { Object.assign(src, { loc, n: "altabadia.org (Alta Badia)", u: loc.it }); stats.badia++; }
    else { stats.abFalliti++; stats.lts++; }
  }
  stats.odh = out.length;
  log("Alta Badia verificata");

  // 5) altre fonti e inseriti a mano (solo se hanno ancora date future)
  const future = e => e.per ? e.per.to >= T : (e.dates || []).some(d => d.d >= T);
  const keepDates = e => e.per ? e : { ...e, dates: (e.dates || []).filter(d => d.d >= T) };
  const byId = new Map(out.map(e => [e.id, e]));
  // 5a) Trentino: API aperte dei Comuni
  {
    const placesCache = await readJson("data/tn-luoghi.json", {});
    const tEnd = Date.now() + 7 * 60 * 1000;
    const tn = await fetchTrentino({ from: T, to: END, placesCache, log, timeLeft: () => Date.now() < tEnd });
    const keyOf = e => (e.t?.it || "").toLowerCase().replace(/[^a-z0-9]+/g, "") + "|" + (e.dates?.[0]?.d || e.per?.from || "");
    const tnKeys = new Set();
    for (const e of tn.events) {
      const old = prevById.get(e.id);
      e.c = old?.c || cats(`${e.t.it} ${e._typ || ""}`); delete e._typ;
      if (old?.v) e.v = old.v;
      byId.set(e.id, e); details.set(e.id, tn.details.get(e.id)); tnKeys.add(keyOf(e));
    }
    // gli eventi trentini presi prima dai siti turistici (scansione AI) che ora arrivano dal Comune non si ripetono
    for (let i = extra.length - 1; i >= 0; i--) if (tnKeys.has(keyOf(extra[i]))) extra.splice(i, 1);
    // immagini dei Comuni: solo quelle con licenza aperta (CC0 / CC BY / CC BY-SA), con autore e licenza indicati
    try {
      const icache = await readJson("data/tn-immagini.json", {}); const iEnd = Date.now() + 3 * 60 * 1000;
      const OPEN = /(cc0|public domain|pubblico dominio|creative commons attribution(?!.*(non ?commercial|noderiv|non commerciale|no ?deriv))|\bcc[ -]by(?![ -]?(nc|nd))(-sa)?\b)/i;
      const short = l => /cc0|public domain|pubblico dominio/i.test(l) ? "CC0" : ((l.match(/\b(\d\.\d)\b/) || [])[1] ? `CC BY${/share ?alike|-sa\b/i.test(l) ? "-SA" : ""} ${(l.match(/\b(\d\.\d)\b/) || [])[1]}` : "CC BY");
      const jobs = new Map(); // host → [uri]
      for (const [id, d] of tn.details) for (const u of d?._imgRefs || []) { if (icache[u]) continue; let h; try { h = new URL(u).hostname; } catch { continue; } if (!jobs.has(h)) jobs.set(h, []); jobs.get(h).push(u); }
      await Promise.all([...jobs.values()].map(async list => {
        for (const u of list) {
          if (Date.now() > iEnd) return;
          try {
            const r = await fetch(u.split("#")[0], { headers: { "User-Agent": "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0)" }, signal: AbortSignal.timeout(15000) });
            if (r.status === 429) { await sleep(8000); continue; }
            const j = r.ok ? await r.json() : null;
            const lic = [].concat(j?.license || []).join(" "), img = j?.image?.uri;
            icache[u] = j && img && j.is_public !== false && OPEN.test(lic)
              ? { ok: 1, u: String(img).replace(/^http:/, "https:"), lic: short(lic), a: String(j.author || "").trim(), alt: String(j.name || "") }
              : { ok: 0 };
          } catch { icache[u] = { ok: 0, err: 1 }; }
          await sleep(350);
        }
      }));
      let nImg = 0;
      for (const [id, d] of tn.details) {
        const refs = d?._imgRefs || []; delete d._imgRefs; if (!d) continue;
        const img = refs.map(u => icache[u]).filter(x => x?.ok).map(x => ({ u: x.u, lic: x.lic, c: `${x.a && !/^sconosciut|^unknown/i.test(x.a) ? x.a + " – " : ""}${x.lic}`, alt: x.alt }));
        if (img.length) { d.img = img; nImg++; }
      }
      for (const k of Object.keys(icache)) if (icache[k].err) delete icache[k]; // errori: si riprova al prossimo giro
      await writeFile(P("data/tn-immagini.json"), JSON.stringify(icache)).catch(() => {});
      log(`Trentino immagini: ${nImg} eventi con foto a licenza aperta`);
    } catch (err) { log("Trentino immagini: errore " + (err?.message || err)); }
    stats.trentino = tn.events.length; stats.trentinoReport = tn.report;
    await writeFile(P("data/tn-luoghi.json"), JSON.stringify(placesCache, null, 1)).catch(() => {});
  }
  for (const e of extra) if (future(e) && !byId.has(e.id)) byId.set(e.id, keepDates(e));
  for (const e of manual) if (future(e)) byId.set(e.id, keepDates(e)); // il manuale vince
  // 6) annullamenti / nascosti
  const luoghiFix = await readJson("data/luoghi-fix.json", []);
  const final = [];
  for (const e of byId.values()) {
    const o = ovr[e.id];
    if (o?.hidden) continue;
    // annullato scritto dalla fonte nel titolo (es. "ANNULLATO", "abgesagt", "cancelled")
    if (!o?.st && /\b(annullat[oaie]|abgesagt|entf(ä|ae)llt|cancell?ed)\b/i.test([e.t?.it, e.t?.de, e.t?.en].join(" "))) e.st = "annullato";
    if (o?.st) e.st = o.st;
    // après-ski e serate nei locali: musica, non sport (es. Super G Cortina)
    if (Array.isArray(e.c) && e.c.includes("sport") && /apr[eèé]s[- ]?ski/i.test([e.t?.it, e.t?.de, e.t?.en].join(" ")) && !/hockey|slalom|gara|race|rennen|coppa|cup\b|weltcup/i.test([e.t?.it, e.t?.de].join(" "))) { e.c = e.c.filter(x => x !== "sport"); if (!e.c.length) e.c = ["musica"]; }
    if (o?.lat && o?.lon) { e.lat = o.lat; e.lon = o.lon; e.prec = "esatta"; if (o.p) e.p = o.p; }
    // luoghi corretti a mano (data/luoghi-fix.json): es. tutti gli eventi della Intercable Arena di Brunico
    for (const fx of luoghiFix) {
      const txt = [e.t?.it, e.t?.de, e.p, e.src?.n, e.src?.u].join(" ").toLowerCase();
      if (new RegExp(fx.cerca, "i").test(txt) && (!fx.comune || String(e.p || "").toLowerCase().includes(fx.comune) || txt.includes(fx.comune))) { e.lat = fx.lat; e.lon = fx.lon; e.prec = "esatta"; if (fx.p) e.p = fx.p; }
    }
    final.push(e);
  }
  final.sort((a, b) => km(CORVARA[0], CORVARA[1], a.lat, a.lon) - km(CORVARA[0], CORVARA[1], b.lat, b.lon));

  // 5c) Bellunese: eventi dal portale ufficiale della Fondazione DMO Dolomiti Bellunesi
  try {
    const blCache = await readJson("data/bellunese.json", {});
    const r = await fetchBellunese({ existing: final, cache: blCache, log, endAt: Date.now() + 6 * 60 * 1000, today: T, cats });
    stats.bellunese = r.stats;
    await writeFile(P("data/bellunese.json"), JSON.stringify(blCache)).catch(() => {});
  } catch (err) { log("Bellunese: errore " + (err?.message || err)); }

  // 6a) link alla pagina dell'evento sul sito dell'APT (es. fassa.com), trovata tramite la sitemap pubblica
  try {
    const aptCache = await readJson("data/apt-date.json", {});
    stats.apt = await linkFromSitemaps({ events: final, cache: aptCache, log, endAt: Date.now() + 4 * 60 * 1000, today: T });
    await writeFile(P("data/apt-date.json"), JSON.stringify(aptCache, null, 1)).catch(() => {});
    final.sort((a, b) => km(CORVARA[0], CORVARA[1], a.lat, a.lon) - km(CORVARA[0], CORVARA[1], b.lat, b.lon));
  } catch (err) { log("APT sitemap: errore " + (err?.message || err)); }

  // 6b) controllo di tutti i link che NON sono suedtirol.info (ogni link ricontrollato ogni 7 giorni)
  const checks = await readJson("data/link-check.json", {});
  const recheck = u => { const c = checks[u]; return !c || c.d < addDays(T, -7) || (c.s !== 200 && c.d < addDays(T, -1)); };
  const urls = new Map(); // url -> [{e, lang}]
  for (const e of final) {
    const L = e.src?.loc ? Object.entries(e.src.loc) : (e.src?.u && !/suedtirol\.info/.test(e.src.u) ? [["u", e.src.u]] : []);
    for (const [l, u] of L) { if (!urls.has(u)) urls.set(u, []); urls.get(u).push({ e, l }); }
  }
  const todo = [...urls.keys()].filter(recheck);
  const byHost = new Map();
  for (const u of todo) { let h = ""; try { h = new URL(u).hostname; } catch {} if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(u); }
  // un sito alla volta per ogni host (gentile con i server), fino a 6 host in parallelo
  const hosts = [...byHost.values()];
  let done = 0;
  console.log(`Controllo link: ${todo.length} da controllare su ${byHost.size} siti…`);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let list; (list = hosts.shift());) for (const u of list) { if (!timeLeft()) return; checks[u] = { s: await pageStatus(u), d: T }; done++; await sleep(250); }
  }));
  const broken = [], blocked = new Set();
  for (const [u, refs] of urls) {
    const st = checks[u]?.s;
    if (isBroken(st)) {
      for (const { e, l } of refs) {
        broken.push(`${e.id} [${l}] ${st} ${u}`);
        if (e.src.loc && e.src.lts) { // torna a suedtirol.info per quella lingua
          delete e.src.loc[l];
          if (!Object.keys(e.src.loc).length) { delete e.src.loc; e.src.n = ""; e.src.u = ""; }
          else if (l === "it") e.src.u = Object.values(e.src.loc)[0];
        } else if (!e.note) e.note = "Link info non più valido: da verificare";
      }
    } else if (st !== undefined && (st === 0 || st >= 400)) { try { blocked.add(new URL(u).hostname + " (" + st + ")"); } catch {} }
  }
  log("controllo link finito");
  stats.linkControllati = done; stats.linkRimasti = todo.length - done; stats.linkRotti = broken.length;

  // 6c) elenco delle fonti per dominio (docs/fonti.json, mostrato in docs/fonti.html)
  // unisci i siti dello stesso ente: gruppi scritti a mano + domini diversi per lingua dello stesso evento
  const gruppi = await readJson("data/fonti-gruppi.json", {});
  const par = new Map(); const find = x => { while (par.has(x) && par.get(x) !== x) x = par.get(x); return x; };
  const union = (a, b, main) => { const ra = find(a), rb = find(b); if (ra === rb) return; if (main === rb || (!main && rb < ra && !par.has(ra))) par.set(ra, rb); else par.set(rb, ra); };
  for (const [main, alias] of Object.entries(gruppi)) if (Array.isArray(alias)) { par.set(main, main); for (const a of alias) { par.set(a, a); union(a, main, main); } }
  const perEvento = new Map();
  for (const f of fonti) { if (!perEvento.has(f.id)) perEvento.set(f.id, new Set()); perEvento.get(f.id).add(f.h); }
  // in automatico solo coppie forti e reciproche (es. caldaro.info ↔ kaltern.com), mai catene
  const nEv = {}, pair = new Map();
  for (const hs of perEvento.values()) { const L = [...hs].sort(); for (const h of L) nEv[h] = (nEv[h] || 0) + 1; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const k = L[i] + " " + L[j]; pair.set(k, (pair.get(k) || 0) + 1); } }
  const best = {};
  for (const [k, n] of pair) { const [a, b] = k.split(" "); const sc = n / Math.min(nEv[a], nEv[b]); if (n < 2 || sc < 0.6) continue; for (const [x, y] of [[a, b], [b, a]]) if (!best[x] || best[x].n < n) best[x] = { y, n }; }
  const separati = new Set((gruppi._separati || []).map(([a, b]) => [a, b].sort().join(" ")));
  for (const [a, { y }] of Object.entries(best)) if (best[y]?.y === a && a < y && !separati.has([a, y].sort().join(" "))) { if (!par.has(a)) par.set(a, a); if (!par.has(y)) par.set(y, y); union(a, y); }
  const manualMain = new Set(Object.keys(gruppi).filter(k => !k.startsWith("_")));
  // il sito principale di un gruppo: quello scritto a mano, altrimenti quello con più eventi
  const cnt = {}; for (const f of fonti) cnt[f.h] = (cnt[f.h] || 0) + 1;
  const members = new Map(); for (const h of Object.keys(cnt)) { const r = find(h); if (!members.has(r)) members.set(r, []); members.get(r).push(h); }
  const mainOf = new Map();
  for (const [r, hs] of members) { const m = hs.find(h => manualMain.has(h)) || (manualMain.has(r) ? r : hs.sort((a, b) => cnt[b] - cnt[a])[0]); for (const h of hs) mainOf.set(h, m); }
  for (const f of fonti) { f.orig = f.h; f.h = mainOf.get(f.h) || f.h; }
  const valut = await readJson("docs/fonti-valutazioni.json", {});
  // scansione dei siti segnati "da scansionare": cerca la pagina di ogni evento sul sito locale
  const scanSaved = await readJson("data/scan-links.json", {});
  const scanStoria = await readJson("data/scan-storia.json", {}), siteStats = {}, scanSitesList = new Set();
  {
    const groupHosts = new Map(); for (const [h, m] of mainOf) { if (!groupHosts.has(m)) groupHosts.set(m, [m]); if (h !== m) groupHosts.get(m).push(h); }
    const sites = [], doneMain = new Set();
    for (const [k, v] of Object.entries(valut)) {
      if (v?.v !== "scan" && v?.v !== "ok") continue; // "Funziona": decide lo script come collegarsi
      if (/(^|\.)comune\.[a-z0-9-]+\.tn\.it$|^comune\.trento\.it$/i.test(k)) continue; // Comuni trentini: arrivano già dall'API con il link giusto
      const main = mainOf.get(k) || k; if (doneMain.has(main)) continue; doneMain.add(main);
      const start = [...new Set(Object.entries(valut).filter(([kk]) => (mainOf.get(kk) || kk) === main).flatMap(([, vv]) => String(vv.n || "").match(/https?:\/\/[^\s"'),]+/g) || []))];
      if (!start.length) start.push("https://www." + main + "/");
      sites.push({ main, hosts: groupHosts.get(main) || [main], start });
    }
    const candidates = new Map();
    for (const f of fonti) {
      const e = f.ev; if (!candidates.has(f.h)) candidates.set(f.h, []);
      const L = candidates.get(f.h); if (L.some(c => c.id === e.id)) continue;
      const ds = new Set((e.dates || []).map(d => d.d)); if (e.per) for (let d = e.per.from; d <= e.per.to && ds.size < 120; d = addDays(d, 1)) ds.add(d);
      L.push({ id: e.id, lts: (e.src?.lts || "").replace(/-/g, "").toUpperCase(), titles: [e.t?.it, e.t?.de, e.t?.en], dates: ds, hasLink: !!(e.src?.loc || (e.src?.u && !e.src?.lt)) || !!scanSaved[e.id] });
    }
    const scanEnd = Date.now() + 12 * 60 * 1000;
    for (const x of sites) scanSitesList.add(x.main);
    const lastScan = scanSaved._ultimaScansione || (scanSaved._ultimaScansione = {});
    log(`Scansione siti locali: ${sites.map(x => x.main).join(", ")}`);
    const idLinks = scanSaved._perCodice || (scanSaved._perCodice = {});
    stats.scan = await scanSites({ sites, candidates, saved: scanSaved, idLinks, timeLeft: () => Date.now() < scanEnd, endAt: scanEnd, lastScan, siteStats, log, today: T });
    // applica i link trovati (anche quelli delle notti precedenti)
    let applied = 0;
    // un link messo dalla scansione che non è più confermato (né per codice né per titolo) si toglie e si rivaluta
    for (const e of final) if (e.src?.sc && !scanSaved[e.id] && !(e.src.lts && idLinks[e.src.lts.replace(/-/g, "").toUpperCase()])) { delete e.src.loc; delete e.src.sc; e.src.n = ""; e.src.u = ""; }
    for (const e of final) {
      const byId = e.src?.lts && idLinks[e.src.lts.replace(/-/g, "").toUpperCase()];
      const sv = byId ? { ...byId, s: "id" } : scanSaved[e.id]; if (!sv || e.src?.loc) continue;
      e.src = { ...(e.src || {}), loc: sv.loc, n: sv.site, u: Object.values(sv.loc)[0], sc: 1 }; delete e.src.lt; applied++;
      // novità per la lista fonti: evento appena collegato a questo sito
      const st = scanStoria[sv.site] || (scanStoria[sv.site] = { nuovi: [] });
      if (!st.nuovi.some(x => x.id === e.id)) st.nuovi.unshift({ d: T, id: e.id, t: e.t?.it || "", u: e.src.u, quando: e.dates?.[0]?.d || e.per?.from || "" });
    }
    stats.scanApplicati = applied;
    // siti con il calendario ufficiale dell'Alto Adige incorporato (widget "eventfinder", es. ritten.com):
    // l'evento si apre direttamente nella pagina del sito con #ltseventsdetail=CODICE
    try {
      const wcache = await readJson("data/lts-widget.json", {}), byId = new Map(final.map(e => [e.id, e]));
      let nW = 0; const wEnd = Date.now() + 3 * 60 * 1000;
      for (const x of sites) {
        let w = null;
        for (const u of x.start) {
          let c = wcache[u];
          if (!c || c.f < addDays(T, -7)) {
            if (Date.now() > wEnd) break;
            try {
              const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0)" }, signal: AbortSignal.timeout(20000) });
              const h = r.ok ? await r.text() : "";
              c = wcache[u] = { f: T, w: /eventfinder|ltseventsdetail/i.test(h), alt: h ? alternates(h, r.url || u) : {} };
            } catch { c = wcache[u] = { f: T, w: false, alt: {} }; }
          }
          if (c.w) { const lang = (u.match(/\/(it|de|en)\//) || [])[1]; w = { ...c.alt }; if (lang && !w[lang]) w[lang] = u.split("#")[0]; if (!Object.keys(w).length) w.it = u.split("#")[0]; break; }
        }
        if (!w) continue;
        let n = 0;
        for (const h of x.hosts) for (const c of candidates.get(h) || []) {
          const e = byId.get(c.id); if (!e || !c.lts || e.src?.loc) continue;
          const loc = {}; for (const [l, u] of Object.entries(w)) loc[l] = u.split("#")[0] + "#ltseventsdetail=" + c.lts;
          e.src = { ...(e.src || {}), loc, n: x.main, u: loc.it || Object.values(loc)[0], sc: 1, wd: 1 }; delete e.src.lt; n++;
        }
        if (n) { nW += n; if (siteStats[x.main]) siteStats[x.main].widget = n; }
      }
      // siti non ancora controllati a mano: se la pagina eventi indicata dall'ufficio turistico ha il calendario ufficiale
      // incorporato, l'AI collega da sola i loro eventi (stato "Connessi – automatico" nella lista fonti)
      const valutato = h => valut[h] || [...mainOf].some(([hh, m]) => m === (mainOf.get(h) || h) && valut[hh]);
      const pagesBy = new Map();
      for (const f of fonti) {
        const main = mainOf.get(f.h) || f.h; if (valutato(f.h) || valutato(main) || f.spec) continue;
        let u; try { u = new URL(f.u); } catch { continue; }
        if (!pagesBy.has(main)) pagesBy.set(main, new Set()); const S = pagesBy.get(main);
        if (u.pathname.split("/").filter(Boolean).length >= 2 && S.size < 3) S.add(u.href.split("#")[0]); // pagina interna indicata dall'ufficio turistico
        S.add("HOME:" + u.origin + "/"); // dalla home cerchiamo il link alla pagina eventi
      }
      const autoEnd = Date.now() + 4 * 60 * 1000, mains = [...pagesBy.keys()];
      const checkOne = async u => {
        let c = wcache[u];
        if (c && c.f >= addDays(T, -7)) return c;
        if (Date.now() > autoEnd) return c || null;
        try {
          const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0)" }, signal: AbortSignal.timeout(15000) });
          const h = r.ok ? await r.text() : "";
          c = wcache[u] = { f: T, w: /eventfinder|ltseventsdetail/i.test(h), alt: h ? alternates(h, r.url || u) : {}, url: r.url || u };
        } catch { c = wcache[u] = { f: T, w: false, alt: {} }; }
        return c;
      };
      // home del sito → link alle pagine eventi (max 3)
      const EVW = /(eventi|events?|veranstaltung|manifestazion|kalender|calendario|programm|termine)/i;
      const fromHome = async home => {
        const key = "HOME:" + home; let c = wcache[key];
        if (c && c.f >= addDays(T, -7)) return c.links || [];
        if (Date.now() > autoEnd) return c?.links || [];
        let links = [];
        try {
          const r = await fetch(home, { headers: { "User-Agent": "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0)" }, signal: AbortSignal.timeout(15000) });
          const h = r.ok ? await r.text() : "", base = r.url || home, host = new URL(base).hostname;
          if (/eventfinder|ltseventsdetail/i.test(h)) links.push(base);
          for (const m of h.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
            let x; try { x = new URL(m[1].replace(/&amp;/g, "&"), base); } catch { continue; }
            if (x.hostname !== host || !EVW.test(x.pathname)) continue;
            if (x.pathname.split("/").filter(Boolean).length > 5) continue; // singolo evento, non elenco
            if (!links.includes(x.href)) links.push(x.href); if (links.length >= 3) break;
          }
        } catch {}
        wcache[key] = { f: T, links }; return links;
      };
      const autoSites = {};
      for (let i = 0; i < mains.length; i += 6) {
        await Promise.all(mains.slice(i, i + 6).map(async main => {
          const list = [];
          for (const u of pagesBy.get(main)) if (u.startsWith("HOME:")) list.push(...await fromHome(u.slice(5))); else list.push(u);
          for (const u of [...new Set(list)].slice(0, 5)) {
            const c = await checkOne(u); if (!c?.w) continue;
            try { const pu = new URL(c.url || u); if (!EVW.test(pu.pathname) || pu.pathname.split("/").filter(Boolean).length < 1) continue; } catch { continue; } // solo vere pagine eventi, non la home
            const lang = (u.match(/\/(it|de|en)\//) || [])[1]; const w = { ...c.alt }; if (lang && !w[lang]) w[lang] = (c.url || u).split("#")[0]; if (!Object.keys(w).length) w.it = (c.url || u).split("#")[0];
            let n = 0;
            for (const f of fonti) {
              if ((mainOf.get(f.h) || f.h) !== main) continue;
              const e = f.ev, lts = (e.src?.lts || "").replace(/-/g, "").toUpperCase(); if (!lts || e.src?.loc) continue;
              const loc = {}; for (const [l, uu] of Object.entries(w)) loc[l] = uu.split("#")[0] + "#ltseventsdetail=" + lts;
              e.src = { ...(e.src || {}), loc, n: main, u: loc.it || Object.values(loc)[0], sc: 1, wd: 1 }; delete e.src.lt; n++;
            }
            if (n) autoSites[main] = { d: T, n, pagina: (c.url || u).split("#")[0] };
            nW += n; return;
          }
        }));
      }
      stats.autoSiti = autoSites; globalThis.__autoSiti = autoSites;
      log(`Collegati in automatico (siti non ancora controllati): ${Object.keys(autoSites).length} siti, ${Object.values(autoSites).reduce((a, x) => a + x.n, 0)} eventi`);
      await writeFile(P("data/lts-widget.json"), JSON.stringify(wcache, null, 1)).catch(() => {});
      stats.widget = nW; log(`Calendario ufficiale incorporato: ${nW} eventi collegati`);
    } catch (err) { log("Widget: errore " + (err?.message || err)); }
    // link nella lingua dell'utente: se conosciamo la pagina dell'evento in una sola lingua, cerchiamo le altre
    try {
      const langCache = await readJson("data/lang-links.json", {});
      stats.lingue = await completeLanguages({ events: final, cache: langCache, log, endAt: Date.now() + 5 * 60 * 1000, today: T });
      await writeFile(P("data/lang-links.json"), JSON.stringify(langCache, null, 1)).catch(() => {});
    } catch (err) { log("Lingue: errore " + (err?.message || err)); }
    for (const [k, v] of Object.entries(scanStoria)) {
      v.nuovi = (v.nuovi || []).filter(x => x.d >= addDays(T, -14)).slice(0, 60);
      if (siteStats[k]) { v.ultima = siteStats[k]; v.storico = [{ d: T, collegatiOggi: v.nuovi.filter(x => x.d === T).length, ...siteStats[k] }, ...(v.storico || []).filter(x => x.d !== T)].slice(0, 14); }
    }
    for (const k of scanSitesList) if (!scanStoria[k]) scanStoria[k] = { nuovi: [], ultima: siteStats[k] || null };
  }
  // eccezioni decise nella lista fonti: per questi siti l'evento senza link specifico va su suedtirol.info
  const usaLts = h => valut[h]?.v === "lts";
  for (const f of fonti) {
    const e = f.ev;
    if (e.src?.loc || e.src?.u || !e.src?.lts) continue;
    if (usaLts(f.orig) || usaLts(f.h)) { e.src.u = ltsIt(e.src.lts); e.src.n = "suedtirol.info"; e.src.lt = 1; stats.ltsEccezioni = (stats.ltsEccezioni || 0) + 1; }
  }
  const storia = await readJson("data/fonti-storia.json", {});
  const primaVolta = !Object.keys(storia).length; // al primo giro tutte le fonti sono "di partenza", non "nuove"
  const dom = new Map();
  for (const f of fonti) {
    if (!dom.has(f.h)) dom.set(f.h, { dominio: f.h, eventi: new Set(), specifici: 0, generici: 0, valli: {}, esempi: [], home: "https://" + f.h + "/", costruiti: 0, anche: new Set() });
    const d = dom.get(f.h);
    if (f.orig !== f.h) d.anche.add(f.orig);
    // link che usa davvero l'app (dopo le verifiche): se è sullo stesso sito ma diverso da quello della fonte, l'abbiamo costruito noi
    const app = f.ev.src?.loc?.it || (f.ev.src?.loc && Object.values(f.ev.src.loc)[0]) || f.ev.src?.u || "";
    let appHost = ""; try { appHost = app ? new URL(app).hostname.toLowerCase().replace(/^www\./, "") : ""; } catch {}
    const costruito = !!app && app !== f.u && (mainOf.get(appHost) || appHost) === f.h && !f.spec;
    if (costruito && !d.eventi.has(f.id)) d.costruiti++;
    if (!d.eventi.has(f.id)) { d.eventi.add(f.id); d.valli[f.v] = (d.valli[f.v] || 0) + 1; }
    f.spec ? d.specifici++ : d.generici++;
    if (d.esempi.length < 6 && !d.esempi.some(x => x.u === f.u && !costruito)) d.esempi.push({ u: f.u, t: f.t, d: f.d, spec: f.spec, id: f.id, ...(app && app !== f.u ? { app } : {}) });
  }
  // aggiungi le fonti degli eventi non Open Data Hub (scansione AI / manuali)
  for (const e of final) {
    if (e.id.startsWith("odh-")) continue;
    const u = e.src?.u; if (!u) continue;
    let h; try { h = new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { continue; }
    if (!dom.has(h)) dom.set(h, { dominio: h, eventi: new Set(), specifici: 0, generici: 0, valli: {}, esempi: [], home: "https://" + h + "/", altra: true, costruiti: 0, anche: new Set() });
    const d = dom.get(h); if (!d.eventi.has(e.id)) { d.eventi.add(e.id); d.valli[e.v] = (d.valli[e.v] || 0) + 1; }
    if (d.esempi.length < 6) d.esempi.push({ u, t: e.t?.it || "", d: e.dates?.[0]?.d || e.per?.from || "", spec: true, id: e.id });
  }
  // stato della home di ogni dominio (stesso controllo dei link, a tempo)
  for (const d of dom.values()) {
    if (!storia[d.dominio]) storia[d.dominio] = primaVolta ? "inizio" : T;
    if (recheck(d.home) && timeLeft()) { checks[d.home] = { s: await pageStatus(d.home), d: T }; await sleep(150); }
  }
  // ultima data in cui ogni sito aveva eventi collegati alla pagina giusta (serve per lo stato "Da rivedere")
  const connessi = await readJson("data/fonti-connessi.json", {});
  for (const d of dom.values()) if (d.specifici > 0 || d.costruiti > 0 || final.some(e => e.src?.n === d.dominio && e.src?.loc)) connessi[d.dominio] = T;
  await writeFile(P("data/fonti-connessi.json"), JSON.stringify(connessi, null, 1)).catch(() => {});
  const fontiOut = [...dom.values()].map(d => {
    const linkSt = d.esempi.map(x => checks[x.u]?.s).filter(x => x !== undefined);
    return {
      dominio: d.dominio, anche: [...d.anche].sort(), eventi: d.eventi.size, specifici: d.specifici, generici: d.generici, costruiti: d.costruiti,
      valle: Object.entries(d.valli).sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 3),
      home: d.home, homeStato: checks[d.home]?.s ?? null,
      linkOk: linkSt.filter(x => x >= 200 && x < 400).length, linkRotti: linkSt.filter(isBroken).length,
      dal: storia[d.dominio], nuovo: storia[d.dominio] !== "inizio" && storia[d.dominio] >= addDays(T, -7), altra: !!d.altra,
      esempi: d.esempi, eraConnesso: connessi[d.dominio] || null, auto: (globalThis.__autoSiti || {})[d.dominio] || null,
      ...(scanSitesList.has(d.dominio) || scanStoria[d.dominio] ? { scan: {
        ultima: scanStoria[d.dominio]?.ultima || null,
        collegati: final.filter(e => e.src?.n === d.dominio).length,
        nuovi: (scanStoria[d.dominio]?.nuovi || []).filter(x => x.d >= addDays(T, -7)),
      } } : {}),
    };
  }).sort((a, b) => b.eventi - a.eventi);
  stats.fonti = fontiOut.length;

  // 7) controlli prima di scrivere
  const odhSame = final.filter(e => e.id.startsWith("odh-") && e.t.de === e.t.it).length;
  // miniatura per la lista: prima foto a licenza aperta della scheda (solo dove c'è)
  for (const e of final) { const im = details.get(e.id)?.img?.[0]; if (im?.u) e.im = { u: im.u, c: im.c || "" }; else delete e.im; }
  const json = JSON.stringify(final);
  const report = [
    `Data: ${T} (+${DAYS} giorni)`,
    `Eventi totali: ${final.length} (Open Data Hub ${stats.odh}, altre fonti/manuali ${final.length - stats.odh})`,
    `Nuovi da Open Data Hub: ${stats.nuovi}`,
    `Trentino (Comuni, open data): ${stats.trentino || 0} eventi\n  ${(stats.trentinoReport || []).join("\n  ")}`,
    `Link: Alta Badia ${stats.badia}, Val Gardena ${stats.gardena}, organizzatore ${stats.org}, solo pagina nostra ${stats.lts} (Alta Badia non verificati: ${stats.abFalliti})`,
    `Scartati: senza coordinate/fuori area ${stats.senzaCoord}, licenza non CC0 ${stats.nonCC0}, non attivi ${drop.inattivo}, senza date nel periodo ${drop.senzaDate}, senza titolo ${drop.senzaTitolo}`,
    `Titoli DE uguali all'IT: ${odhSame}`,
    `Scansione siti locali (eventi con link trovato: ${stats.scanApplicati || 0}):\n  ${(stats.scan || []).join("\n  ")}`,
    `Eventi su suedtirol.info per scelta (eccezioni nella lista fonti): ${stats.ltsEccezioni || 0}`,
    `Fonti (domini): ${stats.fonti}, nuove questa settimana: ${fontiOut.filter(f => f.nuovo).length}`,
    `Eventi con Id nel formato nuovo (con trattini): ${final.filter(e => /-/.test(e.src?.lts || "")).length}`,
    `Link controllati oggi: ${stats.linkControllati} (rimandati a domani: ${stats.linkRimasti}), non validi: ${stats.linkRotti}${broken.length ? "\n  " + broken.slice(0, 40).join("\n  ") : ""}`,
    `Siti che non rispondono al controllo (link tenuti): ${[...blocked].slice(0, 15).join(", ") || "nessuno"}`,
    `Dimensione file: ${(json.length / 1024).toFixed(0)} KB`,
  ].join("\n");
  console.log("\n" + report);
  if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, "### Aggiornamento eventi\n```\n" + report + "\n```\n", { flag: "a" });

  if (stats.odh < 100 && prev.length > 300) throw new Error("Troppi pochi eventi da Open Data Hub: il file non viene sovrascritto.");
  if (json.length > 3_000_000) throw new Error("File troppo grande: controlla i filtri.");
  if (DRY) return;
  await writeFile(P("docs/events.json"), json);
  // pagine dettaglio: una per evento, si caricano solo quando apri la scheda
  await mkdir(P("docs/e"), { recursive: true });
  const keep = new Set();
  for (const e of final) { const d = details.get(e.id); if (!d) continue; keep.add(e.id + ".json"); await writeFile(P(`docs/e/${e.id}.json`), JSON.stringify(d)); }
  for (const f of await readdir(P("docs/e"))) if (f.endsWith(".json") && !keep.has(f)) await unlink(P("docs/e/" + f));
  await writeFile(P("data/link-cache.json"), JSON.stringify(cache, null, 1));
  await writeFile(P("data/link-check.json"), JSON.stringify(checks, null, 1));
  await writeFile(P("data/fonti-storia.json"), JSON.stringify(storia, null, 1));
  await writeFile(P("data/scan-links.json"), JSON.stringify(scanSaved, null, 1));
  await writeFile(P("data/scan-storia.json"), JSON.stringify(scanStoria, null, 1));
  await writeFile(P("docs/fonti.json"), JSON.stringify({ aggiornato: T, fonti: fontiOut, senzaFonte }));
}

main().catch(e => { console.error("ERRORE:", e.message); process.exit(1); });

export { abSlug, specificUrl, datesOf, cats };
