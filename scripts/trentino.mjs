// Trentino: eventi dalle API aperte dei Comuni (piattaforma OpenCity, /api/openapi/vivere-il-comune/eventi).
// Dati della pubblica amministrazione, aperti per legge salvo diversa indicazione (CAD art. 52).
// Ogni evento ha titolo, descrizione, orari (regola RRULE), luogo e la pagina pubblica sul sito del Comune.

const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = h => String(h || "").replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|li|div|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&egrave;/g, "è").replace(/&agrave;/g, "à").replace(/&ograve;/g, "ò").replace(/&ugrave;/g, "ù").replace(/&igrave;/g, "ì").replace(/&eacute;/g, "é").replace(/&euro;/g, "€").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const paras = (h, max = 3500) => { const out = []; let n = 0; for (const p of strip(h).split(/\n+/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean)) { if (n + p.length > max) break; out.push(p); n += p.length; } return out; };
const oneLine = (h, max = 170) => { const s = paras(h).join(" "); if (!s) return ""; const cut = s.match(/^.{25,}?[.!?](\s|$)/); const r = (cut ? cut[0] : s).trim(); return r.length > max ? r.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : r; };

// Comuni turistici: dominio, valle (codice dell'app), centro del paese (se l'evento non ha coordinate)
export const COMUNI = [
  ["canazei", "comune.canazei.tn.it", "fassa", 46.4766, 11.7707], ["campitello", "comune.campitellodifassa.tn.it", "fassa", 46.4745, 11.7406],
  ["mazzin", "comune.mazzin.tn.it", "fassa", 46.4580, 11.7020], ["sangiovannidifassa", "comune.senjandifassa.tn.it", "fassa", 46.4338, 11.6838],
  ["soraga", "comune.soraga.tn.it", "fassa", 46.3952, 11.6680], ["moena", "comune.moena.tn.it", "fassa", 46.3767, 11.6604],
  ["predazzo", "comune.predazzo.tn.it", "fiemme", 46.3108, 11.6010], ["cavalese", "comune.cavalese.tn.it", "fiemme", 46.2908, 11.4600],
  ["tesero", "comune.tesero.tn.it", "fiemme", 46.2912, 11.5098], ["ziano", "comune.ziano.tn.it", "fiemme", 46.2858, 11.5650],
  ["castello-molina", "comune.castello-molina.tn.it", "fiemme", 46.2817, 11.4322],
  ["primiero", "comune.primierosanmartinodicastrozza.tn.it", "primiero", 46.1767, 11.8291], ["imer", "comune.imer.tn.it", "primiero", 46.1489, 11.7957],
  ["mezzano", "comune.mezzano.tn.it", "primiero", 46.1539, 11.8077], ["canalsanbovo", "comune.canalsanbovo.tn.it", "primiero", 46.1559, 11.7316],
  ["trento", "comune.trento.it", "trento", 46.0679, 11.1211],
  ["rovereto", "comune.rovereto.tn.it", "vallagarina", 45.8904, 11.0400], ["ala", "comune.ala.tn.it", "vallagarina", 45.7579, 11.0006],
  ["folgaria", "comune.folgaria.tn.it", "vallagarina", 45.9156, 11.1709], ["lavarone", "comune.lavarone.tn.it", "vallagarina", 45.9367, 11.2525],
  ["rivadelgarda", "comune.rivadelgarda.tn.it", "garda", 45.8853, 10.8417], ["arco", "comune.arco.tn.it", "garda", 45.9175, 10.8866],
  ["nago-torbole", "comune.nago-torbole.tn.it", "garda", 45.8750, 10.8780],
  ["pinzolo", "comune.pinzolo.tn.it", "giudicarie", 46.1597, 10.7647], ["tione", "comune.tionediTrento.tn.it", "giudicarie", 46.0355, 10.7271],
  ["comano-terme", "comune.comanoterme.tn.it", "giudicarie", 46.0300, 10.8700],
  ["andalo", "comune.andalo.tn.it", "paganella", 46.1663, 11.0035], ["molveno", "comune.molveno.tn.it", "paganella", 46.1418, 10.9649],
  ["fai-della-paganella", "comune.faidellapaganella.tn.it", "paganella", 46.1795, 11.0688],
  ["cles", "comune.cles.tn.it", "nonsole", 46.3653, 11.0337], ["male", "comune.male.tn.it", "nonsole", 46.3530, 10.9137],
  ["dimaro-folgarida", "comune.dimarofolgarida.tn.it", "nonsole", 46.3245, 10.8722], ["peio", "comune.peio.tn.it", "nonsole", 46.3655, 10.6770],
  ["vermiglio", "comune.vermiglio.tn.it", "nonsole", 46.2964, 10.6898],
  ["pergine", "comune.pergine.tn.it", "valsugana", 46.0623, 11.2375], ["levico", "comune.levico-terme.tn.it", "valsugana", 46.0121, 11.3036],
  ["borgovalsugana", "comune.borgo-valsugana.tn.it", "valsugana", 46.0518, 11.4554], ["caldonazzo", "comune.caldonazzo.tn.it", "valsugana", 46.0040, 11.2630],
];

// ---- regole RRULE (es. FREQ=DAILY;COUNT=1;DTSTART=20270102T204500;DTEND=20270102T230000;INTERVAL=1) ----
const ymd = d => d.toISOString().slice(0, 10);
const parseDT = s => { const m = String(s || "").match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/); return m ? { d: `${m[1]}-${m[2]}-${m[3]}`, t: m[4] ? `${m[4]}:${m[5]}` : "" } : null; };
const WD = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 0 };
export function occurrences(ti, from, to, max = 60) {
  const out = [];
  for (const rule of String(ti || "").split(/(?=FREQ=)/).map(x => x.trim()).filter(Boolean)) {
    const p = Object.fromEntries(rule.replace(/;$/, "").split(";").map(kv => kv.split("=")));
    const st = parseDT(p.DTSTART), en = parseDT(p.DTEND); if (!st) continue;
    const freq = p.FREQ || "DAILY", step = +(p.INTERVAL || 1), count = p.COUNT ? +p.COUNT : Infinity;
    const until = p.UNTIL ? parseDT(p.UNTIL).d : null;
    const byday = p.BYDAY ? p.BYDAY.split(",").map(x => WD[x.slice(-2)]).filter(x => x !== undefined) : null;
    // durata in giorni di una singola occorrenza (eventi su più giorni con COUNT=1)
    const spanDays = en && en.d > st.d ? Math.round((new Date(en.d) - new Date(st.d)) / 864e5) : 0;
    let n = 0, cur = new Date(st.d + "T12:00:00Z");
    for (let guard = 0; guard < 800 && n < count; guard++) {
      const d = ymd(cur);
      if (until && d > until) break;
      if (d > to) break;
      const okDay = freq !== "WEEKLY" || !byday || byday.includes(cur.getUTCDay());
      if (okDay) {
        n++;
        if (spanDays && count === 1) { // un solo evento lungo più giorni → periodo
          return { per: { from: d < from ? from : d, to: en.d }, start: d, span: spanDays, s: st.t, e: en?.t || "" };
        }
        if (d >= from) out.push({ d, s: st.t, e: en?.t && en.t !== st.t ? en.t : "" });
        if (out.length >= max) break;
      }
      if (freq === "WEEKLY" && byday) cur.setUTCDate(cur.getUTCDate() + 1); // scorre i giorni, filtra BYDAY
      else cur.setUTCDate(cur.getUTCDate() + (freq === "WEEKLY" ? 7 : freq === "MONTHLY" ? 30 : 1) * step);
    }
  }
  const uniq = [...new Map(out.map(x => [x.d + x.s, x])).values()].sort((a, b) => (a.d + a.s).localeCompare(b.d + b.s));
  return uniq.length ? { dates: uniq.map(x => { const o = { d: x.d }; if (x.s && x.s !== "00:00") o.s = x.s; if (x.e && x.e !== "00:00") o.e = x.e; return o; }) } : null;
}

const SKIP_TYPE = /riunion|consiglio|assemblea|bando|seduta|commissione|webinar|conferenza dei servizi/i;

// i Comuni stanno sullo stesso server OpenCity: richieste lente e, se risponde "troppe richieste" (429), si aspetta e si riprova
async function getJson(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "eventi-dolomiti (open data)" }, signal: AbortSignal.timeout(20000) });
      if (r.status === 429 && i < tries) { await sleep(8000 * i); continue; }
      if (!r.ok) return { err: "HTTP " + r.status };
      return { j: await r.json() };
    } catch (e) { if (i === tries) return { err: e.message }; await sleep(3000); }
  }
}

/** Scarica gli eventi dei Comuni trentini tra from e to. Restituisce { events, details, report } */
export async function fetchTrentino({ from, to, placesCache, log, timeLeft }) {
  const events = [], details = new Map(), report = [];
  for (const [key, host, v, clat, clon] of COMUNI) {
    if (!timeLeft()) { report.push(`${key}: rimandato (tempo)`); continue; }
    const base = `https://www.${host}`;
    let url = `${base}/api/openapi/vivere-il-comune/eventi?limit=50&offset=0`, got = 0, kept = 0, err = "", skippedLong = 0;
    for (let page = 0; url && page < 14; page++) {
      const { j, err: e } = await getJson(url);
      if (e) { err = e; break; }
      const items = j.items || [];
      got += items.length;
      for (const it of items) {
        if (it.is_public === false) continue;
        const typ = (it.has_public_event_typology || []).join(", ");
        if (SKIP_TYPE.test(typ + " " + it.event_title)) continue;
        const when = occurrences(it.time_interval, from, to);
        if (!when) continue;
        // periodi lunghissimi (es. una festa di agosto con fine messa al 2027) sono errori di inserimento:
        // si tengono solo per mostre ed esposizioni
        if (when.per && when.span > 45 && !/mostr|esposizion|exhibit|ausstell|presepi|mercatin/i.test(typ + " " + it.event_title)) { skippedLong++; continue; }
        delete when.start; delete when.span;
        // luogo
        let lat = +it.geo?.latitude || 0, lon = +it.geo?.longitude || 0, addr = it.geo?.address || "", place = "", prec = "esatta";
        const pl = it.takes_place_in?.[0]?.uri;
        if (pl) {
          if (placesCache[pl] === undefined && timeLeft()) { const r = await getJson(pl.split("#")[0]); placesCache[pl] = r.j ? { n: r.j.name || "", lat: +r.j.has_address?.latitude || 0, lon: +r.j.has_address?.longitude || 0, a: strip(r.j.has_address?.address || "").trim() } : null; await sleep(500); }
          const P = placesCache[pl];
          if (P) { place = P.n; if (!lat && P.lat) { lat = P.lat; lon = P.lon; } if (!addr) addr = P.a; }
        }
        if (!lat || !lon) { lat = clat; lon = clon; prec = "paese"; }
        const slug = decodeURIComponent((String(it.uri || "").split("#")[1] || "")).trim();
        const page_url = slug ? `${base}/Vivere-il-comune/Eventi/${encodeURIComponent(slug).replace(/%2F/g, "/")}` : base + "/Vivere-il-comune/Eventi";
        const id = `tn-${key}-${String(it.id).slice(0, 8)}`;
        const title = String(it.event_title || "").trim(); if (!title) continue;
        const x = oneLine(it.event_abstract || it.description);
        const comune = key.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
        events.push({
          id, t: { it: title, de: title, en: title }, v, p: place ? `${place}, ${comune}` : comune, lat: +(+lat).toFixed(4), lon: +(+lon).toFixed(4), prec,
          c: [], st: "ok", x: { it: x, de: x, en: x }, ...(when.per ? { per: when.per } : { dates: when.dates }),
          src: { n: host, u: page_url }, det: 1, _typ: typ,
        });
        details.set(id, {
          desc: { it: paras(it.description || it.event_abstract) },
          ...(it.cost_notes || it.is_accessible_for_free ? { price: { it: it.is_accessible_for_free ? "Ingresso libero" + (it.cost_notes ? " – " + paras(it.cost_notes).join(" ") : "") : paras(it.cost_notes).join(" ") } } : {}),
          ...(addr || place ? { info: { it: { name: place || undefined, addr: addr || undefined } } } : {}),
          when, fonte: `Comune di ${comune} – open data`,
          _imgRefs: (Array.isArray(it.image) ? it.image : []).slice().sort((a, b) => (a.priority || 9) - (b.priority || 9)).map(x => x?.uri).filter(Boolean).slice(0, 3),
        });
        kept++;
      }
      url = j.next || null;
      await sleep(900);
    }
    report.push(`${key}: ${err ? "non raggiungibile (" + err + ")" : `${got} letti, ${kept} nel periodo${skippedLong ? `, ${skippedLong} scartati (periodo troppo lungo)` : ""}`}`);
    log && log(report.at(-1));
  }
  // doppioni tra Comuni: stesso titolo e stessa prima data
  const seen = new Map(), out = [];
  for (const e of events) { const k = e.t.it.toLowerCase().replace(/[^a-z0-9]+/g, "") + "|" + (e.dates?.[0]?.d || e.per?.from); if (seen.has(k)) continue; seen.set(k, 1); out.push(e); }
  return { events: out, details, report };
}
