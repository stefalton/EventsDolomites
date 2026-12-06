// Scansione dei siti locali segnati "da scansionare" nella lista fonti (docs/fonti-valutazioni.json).
// Senza AI: legge le pagine eventi del sito, raccoglie i link alle pagine dei singoli eventi
// e li abbina ai nostri eventi dello stesso ente per titolo (e data quando serve).
// Il risultato (id evento → link) resta salvato in data/scan-links.json e viene usato come pulsante "Info".

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36 eventi-dolomiti", "Accept": "text/html,*/*", "Accept-Language": "it,de;q=0.8,en;q=0.6" };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getHtml(url) {
  try {
    const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { st: r.status, html: "", url };
    const ct = r.headers.get("content-type") || "";
    if (!/html|xml|text/i.test(ct)) return { st: r.status, html: "", url: r.url };
    return { st: r.status, html: (await r.text()).slice(0, 3_000_000), url: r.url };
  } catch (e) { return { st: 0, html: "", url, err: e.message }; }
}

const decode = s => String(s || "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
const text = h => decode(String(h || "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

const STOP = new Set("di del della delle dei degli da la il lo le i gli un una e ed con per in a al alla allo ai alle su sul sulla nel nella am im in an auf der die das den dem des und mit zum zur von vom bei für ein eine einer the of and with at on to for de da".split(" "));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
const words = s => new Set(norm(s).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w) && !/^\d{4}$/.test(w)));
const jacc = (a, b) => { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };
const cover = (a, b) => { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / Math.min(a.size, b.size); };

// link che sembrano la pagina di un singolo evento
const EVENT_PATH = /(event|eventi|evento|veranstaltung|manifestazion|termin|detail|dettaglio|calendar|kalender|programm)/i;
const LIST_WORDS = /(eventi|events?|veranstaltungen|manifestazioni|calendario|kalender|programm|weekly|wochen|advent|avvento|natale|weihnacht|capodanno|silvester|highlights?|termine)/i;
const BAD_TEXT = /^(mehr|more|dettagli|details?|info|scopri( di più)?|leggi( di più)?|weiterlesen|read more|zum event|zur veranstaltung|vai|weiter|»|›|→)$/i;

function langOf(u) { const m = String(u).match(/\/(it|de|en)(\/|$)/i); return m ? m[1].toLowerCase() : null; }
function slugWords(u) {
  try {
    const seg = new URL(u).pathname.split("/").filter(Boolean);
    const last = decodeURIComponent(seg.at(-1) || "").replace(/\.(html?|php|aspx)$/i, "").replace(/[_-]\d{3,}$/, "").replace(/^\d+[-_]/, "");
    return words(last.replace(/[-_]+/g, " "));
  } catch { return new Set(); }
}
const DATE_RE = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/g;
function datesIn(s, year) {
  const out = new Set(); let m;
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(s))) {
    const d = +m[1], mo = +m[2]; let y = m[3] ? +m[3] : year; if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) out.add(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return out;
}

// data scritta nel link stesso (?date=05.12.2026 oppure "am-4-dezember-2026", "10-dicembre-2026")
const MESI = { gennaio: 1, januar: 1, january: 1, febbraio: 2, februar: 2, february: 2, marzo: 3, maerz: 3, marz: 3, march: 3, aprile: 4, april: 4, maggio: 5, mai: 5, may: 5, giugno: 6, juni: 6, june: 6, luglio: 7, juli: 7, july: 7, agosto: 8, august: 8, settembre: 9, september: 9, ottobre: 10, oktober: 10, october: 10, novembre: 11, november: 11, dicembre: 12, dezember: 12, december: 12 };
function linkDate(u, year) {
  const out = new Set();
  try {
    const x = new URL(u);
    for (const v of x.searchParams.values()) for (const d of datesIn(v, year)) out.add(d);
    const p = norm(decodeURIComponent(x.pathname));
    const re = /(\d{1,2})[-_.](gennaio|januar|january|febbraio|februar|february|marzo|maerz|marz|march|aprile|april|maggio|mai|may|giugno|juni|june|luglio|juli|july|agosto|august|settembre|september|ottobre|oktober|october|novembre|november|dicembre|dezember|december)(?:[-_.](\d{4}))?/g;
    let m; while ((m = re.exec(p))) out.add(`${m[3] || year}-${String(MESI[m[2]]).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`);
  } catch {}
  return out;
}
const LTS_ID = /([0-9A-F]{32})/i;

function extract(html, base, host) {
  const links = [];
  const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi; // anche link con #ancora (es. venosta.net …html#detail)
  let m;
  while ((m = re.exec(html))) {
    if (/^#|^javascript:|^mailto:|^tel:/i.test(m[1])) continue;
    let u; try { u = new URL(decode(m[1]), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const h = u.hostname.replace(/^www\./, "");
    u.hash = "";
    const ctx = text(html.slice(Math.max(0, m.index - 300), Math.min(html.length, re.lastIndex + 500)));
    const t = text(m[2]) || decode((m[0].match(/title\s*=\s*["']([^"']+)/i) || [])[1] || "");
    // alcuni siti (sistema di Plan de Corones) mettono il codice ufficiale nei dati del link: "id":"E7A2170A…"
    const tag = decode(m[0].slice(0, m[0].indexOf(">") + 1));
    const tagId = (tag.match(/"id"\s*:\s*"([0-9A-F]{32})"/i) || [])[1];
    links.push({ u: u.toString(), h, t, ctx, tagId });
  }
  return links.filter(l => l.h === host || l.h.endsWith("." + host) || host.endsWith("." + l.h));
}

/**
 * @param {object} o
 * @param {Array} o.sites   [{main, hosts:[...], start:[urls], note}]
 * @param {Map}   o.candidates  main -> [{id, titles:[it,de,en], dates:Set, hasLink:boolean}]
 * @param {object} o.saved  data/scan-links.json
 * @param {Function} o.timeLeft
 * @param {Function} o.log
 */
export async function scanSites({ sites, candidates, saved, idLinks = {}, timeLeft, log, today, lastScan = {}, endAt, siteStats = {} }) {
  const year = +today.slice(0, 4);
  const report = [];
  // prima i siti scansionati da più tempo; ognuno ha una sua parte del tempo
  sites = [...sites].sort((a, b) => String(lastScan[a.main] || "").localeCompare(String(lastScan[b.main] || "")));
  for (let si = 0; si < sites.length; si++) {
    const site = sites[si];
    if (!timeLeft()) { report.push(`${site.main}: rimandato a domani (tempo finito)`); continue; }
    const slice = Math.max(45000, Math.min(120000, ((endAt || Date.now() + 60000) - Date.now()) / (sites.length - si)));
    const siteEnd = Date.now() + slice;
    const siteTime = () => timeLeft() && Date.now() < siteEnd;
    const cands = candidates.get(site.main) || [];
    const host = site.hosts[0];
    const seen = new Set(), queue = [...site.start], found = new Map(); // url -> {t, ctx}
    let pages = 0, errors = 0, blocked = 0;
    while (queue.length && pages < 35 && siteTime()) {
      const url = queue.shift();
      if (seen.has(url)) continue; seen.add(url);
      const r = await getHtml(url); pages++;
      await sleep(300);
      if (!r.html) { errors++; if (r.st === 403 || r.st === 429) blocked++; continue; }
      const pageHost = new URL(r.url).hostname.replace(/^www\./, "");
      const allowed = new Set([...site.hosts, pageHost]);
      for (const l of extract(r.html, r.url, pageHost)) {
        if (![...allowed].some(h => l.h === h || l.h.endsWith("." + h))) continue;
        let p; try { p = new URL(l.u); } catch { continue; }
        const path = decodeURIComponent(p.pathname);
        const last = path.split("/").filter(Boolean).at(-1) || "";
        const isDetail = LTS_ID.test(path) || (l.tagId && EVENT_PATH.test(path)) || EVENT_PATH.test(path) && (/[_-]\d{3,}(\.html?)?$/.test(last) || (last.split(/[-_]/).length >= 3 && !LIST_WORDS.test(last.replace(/\.(html?)$/, "")))) ;
        if (isDetail) {
          const prev = found.get(l.u);
          const t = BAD_TEXT.test(l.t) ? "" : l.t;
          if (!prev) found.set(l.u, { t, ctx: l.ctx, tagId: l.tagId });
          else { if (!prev.t && t) prev.t = t; if (!prev.tagId && l.tagId) prev.tagId = l.tagId; prev.ctx += " " + l.ctx; }
        } else if (LIST_WORDS.test(path + " " + p.search) && !seen.has(l.u) && queue.length < 80 && path.split("/").length < 9) {
          // pagine elenco, paginazione e sezioni stagionali (Avvento, Capodanno…)
          queue.push(l.u);
        } else if (/[?&](page|p|pagina|seite|start|offset)=\d+/i.test(p.search) && !seen.has(l.u)) queue.push(l.u);
      }
    }
    // abbinamento
    let matched = 0, ambigui = 0;
    const links = [...found.entries()].map(([u, v]) => ({ u, t: v.t, ctx: v.ctx, lang: langOf(u), sw: slugWords(u), tw: words(v.t), dates: datesIn(v.ctx, year), own: linkDate(u, year), lts: ((decodeURIComponent(u).match(LTS_ID) || [])[1] || v.tagId || "").toUpperCase() || undefined }));
    // 1) link che contengono il codice ufficiale dell'evento: abbinamento sicuro, per qualsiasi evento
    for (const l of links) if (l.lts && !idLinks[l.lts]) idLinks[l.lts] = { loc: { [l.lang || "it"]: l.u }, site: site.main };
    for (const c of cands) {
      if (c.hasLink || (c.lts && idLinks[c.lts])) continue;
      const tws = c.titles.filter(Boolean).map(words);
      const scored = [];
      for (const l of links) {
        if (l.lts) continue; // già abbinati per codice
        if (l.own.size && ![...l.own].some(d => c.dates.has(d))) continue; // il link è per un altro giorno
        let s = 0;
        for (const w of tws) s = Math.max(s, jacc(w, l.tw), jacc(w, l.sw), 0.9 * cover(w, l.sw) * (w.size >= 2 ? 1 : 0.5));
        if (s >= 0.5) scored.push({ l, s, dateOk: [...l.own].some(d => c.dates.has(d)) || [...l.dates].some(d => c.dates.has(d)) });
      }
      if (!scored.length) continue;
      scored.sort((a, b) => (b.dateOk - a.dateOk) || (b.s - a.s));
      const best = scored[0], second = scored[1];
      const strong = best.s >= 0.75 || (best.s >= 0.5 && best.dateOk);
      const clear = !second || best.dateOk && !second.dateOk || best.s - second.s >= 0.15 || second.l.sw.size && [...best.l.sw].join() === [...second.l.sw].join();
      if (strong && clear) {
        const loc = {}; loc[best.l.lang || "it"] = best.l.u;
        saved[c.id] = { loc, site: site.main, s: +best.s.toFixed(2), d: today };
        matched++;
      } else if (strong) ambigui++;
    }
    const nId = links.filter(l => l.lts).length;
    const perCodice = cands.filter(c => c.lts && idLinks[c.lts]).length;
    lastScan[site.main] = today;
    siteStats[site.main] = { d: today, pagine: pages, trovate: found.size, conCodice: nId, perTitolo: matched, incerti: ambigui, bloccato: blocked > 0, errori: errors };
    report.push(`${site.main}: ${pages} pagine lette, ${found.size} pagine evento trovate${nId ? ` (${nId} con codice ufficiale)` : ""}, ${matched + perCodice} eventi collegati (${perCodice} per codice, ${matched} per titolo) su ${cands.filter(c => !c.hasLink).length} senza link${ambigui ? `, ${ambigui} incerti` : ""}${blocked ? `, BLOCCATO (${blocked})` : errors ? `, ${errors} pagine non lette` : ""}`);
    log(report.at(-1));
  }
  return report;
}
