// Eventi del Bellunese dal portale ufficiale della Fondazione DMO Dolomiti Bellunesi (visitdolomitibellunesi.com).
// Elenco pagine dalla sitemap pubblica; da ogni pagina evento si prendono solo fatti: titolo, data/ora, località e link.
// Nessun testo descrittivo né immagine.

const SITE = "visitdolomitibellunesi.com";
const SITEMAP = "https://www.visitdolomitibellunesi.com/sitemap.xml";
const UA = "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0; +https://stefalton.github.io/EventsDolomites/)";
const sleep = ms => new Promise(r => setTimeout(r, ms));

// paesi della provincia di Belluno: [nome da cercare, lat, lon, valle]
const PAESI = [
  ["cortina", 46.5369, 12.1357, "cortina"], ["pocol", 46.5280, 12.1030, "cortina"], ["passo giau", 46.4830, 12.0540, "cortina"], ["passo falzarego", 46.5190, 12.0090, "cortina"],
  ["misurina", 46.5820, 12.2540, "cadore"], ["auronzo", 46.5580, 12.4290, "cadore"], ["pieve di cadore", 46.4270, 12.3720, "cadore"], ["calalzo", 46.4480, 12.3830, "cadore"], ["domegge", 46.4570, 12.4120, "cadore"],
  ["lozzo di cadore", 46.4840, 12.4440, "cadore"], ["lorenzago", 46.4800, 12.4610, "cadore"], ["vigo di cadore", 46.4990, 12.4710, "cadore"], ["san vito di cadore", 46.4560, 12.2060, "cadore"], ["borca di cadore", 46.4370, 12.2190, "cadore"],
  ["vodo di cadore", 46.4190, 12.2450, "cadore"], ["cibiana", 46.3890, 12.2870, "cadore"], ["valle di cadore", 46.4170, 12.3290, "cadore"], ["perarolo", 46.3940, 12.3550, "cadore"], ["tai di cadore", 46.4210, 12.3600, "cadore"], ["venas", 46.4140, 12.3060, "cadore"],
  ["santo stefano di cadore", 46.5590, 12.5490, "comelico"], ["san pietro di cadore", 46.5710, 12.5860, "comelico"], ["comelico superiore", 46.5880, 12.5160, "comelico"], ["padola", 46.6020, 12.4800, "comelico"], ["candide", 46.5930, 12.5170, "comelico"],
  ["danta", 46.5660, 12.5120, "comelico"], ["san nicolò di comelico", 46.5810, 12.5280, "comelico"], ["costalissoio", 46.5690, 12.5220, "comelico"],
  ["arabba", 46.4980, 11.8740, "arabba"], ["livinallongo", 46.4850, 11.9520, "arabba"], ["pieve di livinallongo", 46.4850, 11.9520, "arabba"], ["colle santa lucia", 46.4500, 12.0140, "arabba"], ["selva di cadore", 46.4490, 12.0350, "agordino"],
  ["alleghe", 46.4070, 12.0220, "agordino"], ["caprile", 46.4390, 11.9890, "agordino"], ["rocca pietore", 46.4320, 11.9790, "agordino"], ["sottoguda", 46.4280, 11.9360, "agordino"], ["malga ciapela", 46.4250, 11.9060, "agordino"],
  ["falcade", 46.3560, 11.8720, "agordino"], ["canale d'agordo", 46.3600, 11.9150, "agordino"], ["vallada", 46.3600, 11.9370, "agordino"], ["cencenighe", 46.3510, 11.9700, "agordino"], ["san tomaso", 46.3800, 11.9830, "agordino"],
  ["agordo", 46.2820, 12.0330, "agordino"], ["taibon", 46.2980, 12.0140, "agordino"], ["la valle agordina", 46.2850, 12.0750, "agordino"], ["voltago", 46.2730, 12.0010, "agordino"], ["gosaldo", 46.2210, 11.9560, "agordino"], ["rivamonte", 46.2520, 12.0270, "agordino"],
  ["zoldo", 46.3490, 12.1820, "zoldo"], ["forno di zoldo", 46.3490, 12.1820, "zoldo"], ["pecol", 46.3920, 12.1290, "zoldo"], ["mareson", 46.3830, 12.1430, "zoldo"], ["zoppè", 46.3880, 12.1770, "zoldo"], ["zoppe", 46.3880, 12.1770, "zoldo"],
  ["longarone", 46.2670, 12.3000, "belluno"], ["castellavazzo", 46.2860, 12.3010, "belluno"], ["soverzene", 46.2050, 12.3040, "belluno"], ["ponte nelle alpi", 46.1810, 12.2850, "belluno"],
  ["nevegal", 46.1100, 12.2900, "belluno"], ["belluno", 46.1420, 12.2160, "belluno"], ["sedico", 46.1110, 12.0990, "belluno"], ["sospirolo", 46.1410, 12.0710, "belluno"], ["limana", 46.0990, 12.1840, "belluno"],
  ["trichiana", 46.0760, 12.1300, "belluno"], ["mel", 46.0640, 12.0820, "belluno"], ["lentiai", 46.0470, 12.0220, "belluno"], ["borgo valbelluna", 46.0640, 12.0820, "belluno"], ["santa giustina", 46.0820, 12.0380, "belluno"],
  ["cesiomaggiore", 46.0870, 11.9870, "belluno"], ["san gregorio nelle alpi", 46.1000, 12.0260, "belluno"], ["feltre", 46.0180, 11.9100, "belluno"], ["pedavena", 46.0400, 11.8820, "belluno"], ["seren del grappa", 45.9870, 11.8430, "belluno"],
  ["fonzaso", 46.0170, 11.8000, "belluno"], ["arsiè", 45.9820, 11.7560, "belluno"], ["arsie", 45.9820, 11.7560, "belluno"], ["lamon", 46.0470, 11.7470, "belluno"], ["sovramonte", 46.0590, 11.7860, "belluno"], ["quero", 45.9220, 11.9290, "belluno"],
  ["alano di piave", 45.9050, 11.9100, "belluno"], ["alpago", 46.1460, 12.3730, "belluno"], ["farra d'alpago", 46.1150, 12.3600, "belluno"], ["puos d'alpago", 46.1420, 12.3580, "belluno"], ["tambre", 46.1260, 12.4210, "belluno"],
  ["chies d'alpago", 46.1680, 12.3880, "belluno"], ["cansiglio", 46.0640, 12.4040, "belluno"], ["monte avena", 46.0360, 11.8320, "belluno"], ["croce d'aune", 46.0350, 11.8510, "belluno"],
];
// aree indicate dal portale → valle di ripiego
const AREE = { "cortina": "cortina", "cadore": "cadore", "comelico": "comelico", "agordino": "agordino", "dolomiti": "agordino", "zoldo": "zoldo", "valbelluna": "belluno", "alpago": "belluno", "feltrino": "belluno", "longarone": "belluno", "arabba": "arabba", "civetta": "agordino" };

const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, "'");
const words = s => new Set(norm(s).split(/[^a-z0-9]+/).filter(w => w.length >= 3));
function jacc(a, b) { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n); }
const dec = s => String(s || "").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;|&rsquo;/g, "’").replace(/&quot;/g, '"').replace(/\\\//g, "/").trim();

async function get(url, ms = 30000) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "it" }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}

function parseSitemap(xml) {
  const out = new Map();
  for (const blk of xml.split("<url>").slice(1)) {
    const loc = (blk.match(/<loc>([^<]+)<\/loc>/) || [])[1] || "";
    const m = loc.match(/^https:\/\/www\.visitdolomitibellunesi\.com\/(it|de|en)\/eventi\/([^/?#]+)$/); if (!m) continue;
    const slug = m[2]; const x = out.get(slug) || { slug }; x[m[1]] = loc; out.set(slug, x);
  }
  return [...out.values()].filter(x => x.it);
}

function pageInfo(html) {
  let ev = null;
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); for (const x of [j, ...(j["@graph"] || [])].flat()) if (x && x["@type"] === "Event") { ev = x; break; } } catch {}
    if (ev) break;
  }
  if (!ev) { const m = html.match(/"@type":"Event","name":"((?:[^"\\]|\\.)*)"[\s\S]{0,4000}?"startDate":"([^"]*)"[\s\S]{0,200}?"endDate":"([^"]*)"/) || html.match(/"@type":"Event","name":"((?:[^"\\]|\\.)*)"/); if (m) ev = { name: JSON.parse('"' + m[1] + '"'), startDate: m[2] || "", endDate: m[3] || "" }; }
  if (!ev) {
    const s = (html.match(/"startDate":"([^"]+)"/) || [])[1], e = (html.match(/"endDate":"([^"]+)"/) || [])[1], n = (html.match(/"@type":"Event","name":"((?:[^"\\]|\\.)*)"/) || [])[1];
    if (s) ev = { name: n ? JSON.parse('"' + n + '"') : "", startDate: s, endDate: e || "" };
  }
  const loc = dec((html.match(/Localit[àa]\s*:?\s*<\/span>\s*<span>([^<]{2,120})<\/span>/i) || html.match(/Location\s*:?\s*<\/span>\s*<span>([^<]{2,120})<\/span>/i) || html.match(/Ort\s*:?\s*<\/span>\s*<span>([^<]{2,120})<\/span>/i) || [])[1] || "");
  const area = dec((html.match(/<img[^>]*src="\/imgfiles\/map-[^"]*"[^>]*alt="([^"]+)"/i) || [])[1] || "");
  return { name: dec(ev?.name || ""), start: String(ev?.startDate || ""), end: String(ev?.endDate || ""), luogo: loc, area };
}

const day = s => (String(s).match(/^(\d{4}-\d\d-\d\d)/) || [])[1] || "";
const hm = s => { const m = String(s).match(/T(\d\d):(\d\d)/); return m && m[1] + ":" + m[2] !== "00:00" ? m[1] + ":" + m[2] : ""; };
function addDays(d, n) { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

export async function fetchBellunese({ existing, cache, log, endAt, today, cats }) {
  const st = { pagine: 0, lette: 0, eventi: 0, senzaLuogo: 0, doppioni: 0, errore: "" };
  const END = addDays(today, 30);
  let pages;
  try { let xml; try { xml = await get(SITEMAP, 180000); } catch { await sleep(5000); xml = await get(SITEMAP, 180000); } pages = parseSitemap(xml); }
  catch (e) { st.errore = String(e.message || e); log(`Bellunese: sitemap non letta (${st.errore})`); return { events: [], stats: st }; }
  st.pagine = pages.length;
  for (const k of Object.keys(cache)) if (!pages.some(p => p.it === k)) delete cache[k];
  const info = async (p, L = "it") => {
    const u = p[L]; const key = L === "it" ? u : u + "#t";
    const c = cache[key];
    // eventi già finiti: non si rileggono più; gli altri ogni 3 giorni
    if (c && (c.past || c.f >= addDays(today, -3))) return c;
    if (Date.now() > endAt) return c || null;
    try { const i = pageInfo(await get(u)); await sleep(500); st.lette++; const v = { f: today, ...i, past: !!(day(i.end || i.start) && day(i.end || i.start) < today) }; cache[key] = v; return v; }
    catch { return c || null; }
  };
  const out = [];
  for (const p of pages) {
    if (Date.now() > endAt) break;
    const c = cache[p.it];
    if (c?.past) continue;
    const i = await info(p); if (!i || !i.name || !i.start) continue;
    const from = day(i.start), to = day(i.end) || from;
    if (!from || to < today || from > END) continue;
    // luogo: paese scritto nella località, altrimenti nel titolo o nello slug
    const txt = norm(i.luogo + " | " + i.name + " | " + p.slug.replace(/-/g, " "));
    const hit = PAESI.map(x => [txt.indexOf(x[0]), x]).filter(([k]) => k >= 0).sort((a, b) => a[0] - b[0] || b[1][0].length - a[1][0].length)[0]?.[1];
    if (!hit) { st.senzaLuogo++; continue; }
    // stesso evento già presente (es. da altre fonti)? stessa data e titolo simile
    if (existing.some(e => (e.dates || []).some(d => d.d === from) && jacc(e.t?.it || "", i.name) >= 0.5)) { st.doppioni++; continue; }
    const t = { it: i.name, de: i.name, en: i.name };
    for (const L of ["de", "en"]) if (p[L] && Date.now() < endAt) { const j = await info(p, L); if (j?.name) t[L] = j.name; }
    if (t.en === i.name && t.de !== i.name) t.en = t.de;
    const span = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
    const loc = { it: p.it }; if (p.de) loc.de = p.de; if (p.en) loc.en = p.en;
    const e = {
      id: "bl-" + p.slug.slice(0, 50), t, v: hit[3], p: i.luogo || hit[0].replace(/\b\w/g, c => c.toUpperCase()), lat: hit[1], lon: hit[2], prec: "paese",
      c: cats ? cats(t.it + " " + t.de) : ["cultura"], st: "ok",
      src: { n: SITE, u: p.it, loc, ap: 1 },
    };
    if (span > 1) e.per = { from, to }; else e.dates = [{ d: from, s: hm(i.start), e: hm(i.end) && day(i.end) === from ? hm(i.end) : "" }];
    if (span > 1 && span > 45 && !/mostr|esposiz|presep|mercatin|ausstell|krippe/i.test(t.it)) continue;
    out.push(e); existing.push(e); st.eventi++;
  }
  log(`Bellunese (visitdolomitibellunesi.com): ${st.pagine} pagine evento, ${st.lette} lette ora, ${st.eventi} eventi nei prossimi 30 giorni, ${st.senzaLuogo} senza paese riconosciuto, ${st.doppioni} già presenti`);
  return { events: out, stats: st };
}
