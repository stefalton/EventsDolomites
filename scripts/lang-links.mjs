// Completa i link per lingua: se di un evento conosciamo la pagina solo in una lingua,
// apriamo quella pagina una volta e leggiamo dove sta la stessa pagina in it/de/en
// (link "alternate hreflang" o il selettore della lingua). Il risultato resta in cache.

const UA = "Mozilla/5.0 (compatible; DolomitesEventsBot/1.0; +https://stefalton.github.io/EventsDolomites/)";
const LANGS = ["it", "de", "en"];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function abs(href, base) { try { return new URL(href.replace(/&amp;/g, "&"), base).href; } catch { return ""; } }

export function alternates(html, url) {
  const out = {};
  const host = new URL(url).hostname.replace(/^www\./, "");
  const good = u => { try { const x = new URL(u); return x.hostname.replace(/^www\./, "") === host && !/^\/(it|de|en)?\/?$/.test(x.pathname); } catch { return false; } };
  // <link rel="alternate" hreflang="de" href="...">  (attributi in qualsiasi ordine)
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel=["']?alternate/i.test(tag)) continue;
    const hl = (tag.match(/hreflang=["']?([a-zA-Z-]+)/) || [])[1]; const href = (tag.match(/href=["']([^"']+)/) || [])[1];
    if (!hl || !href) continue;
    const l = hl.toLowerCase().slice(0, 2), a = abs(href, url); if (LANGS.includes(l) && !out[l] && good(a)) out[l] = a;
  }
  // selettore lingua: <a hreflang="de" href="..."> oppure <a lang="de" href="...">
  if (Object.keys(out).length < 2) for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const tag = m[0];
    const hl = (tag.match(/(?:hreflang|lang)=["']?([a-zA-Z-]+)/) || [])[1]; const href = (tag.match(/href=["']([^"'#]+)/) || [])[1];
    if (!hl || !href) continue;
    const l = hl.toLowerCase().slice(0, 2), a = abs(href, url); if (LANGS.includes(l) && !out[l] && good(a)) out[l] = a;
  }
  return out;
}

export async function completeLanguages({ events, cache, log, endAt, today }) {
  const st = { daCompletare: 0, letti: 0, completati: 0, errori: 0 };
  const todo = [];
  for (const e of events) {
    const loc = e.src?.loc; if (!loc || e.src?.wd) continue;
    const have = LANGS.filter(l => loc[l]); if (have.length === 3) continue;
    st.daCompletare++;
    const url = loc[have[0]];
    const c = cache[url];
    if (c && (c.ok || c.f >= addDays(today, -14))) { apply(e, c.alt); continue; }
    todo.push([e, url]);
  }
  // per sito, poche richieste alla volta
  const byHost = new Map();
  for (const [e, url] of todo) { let h; try { h = new URL(url).hostname; } catch { continue; } if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push([e, url]); }
  await Promise.all([...byHost.values()].map(async list => {
    for (const [e, url] of list) {
      if (Date.now() > endAt) return;
      if (cache[url]?.f === today) { apply(e, cache[url].alt); continue; }
      try {
        const r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(20000) });
        const html = r.ok ? await r.text() : "";
        const alt = html ? alternates(html, r.url || url) : {};
        cache[url] = { f: today, alt, ok: Object.keys(alt).length >= 2 };
        st.letti++;
        if (apply(e, alt)) st.completati++;
      } catch { st.errori++; cache[url] = { f: today, alt: {}, ok: false }; }
      await sleep(600);
    }
  }));
  log(`Lingue: ${st.daCompletare} eventi con link in meno di 3 lingue, ${st.letti} pagine lette, ${st.completati} completati ora`);
  return st;
}

function apply(e, alt) {
  if (!alt) return false;
  let n = 0;
  for (const l of LANGS) if (alt[l] && !e.src.loc[l]) { e.src.loc[l] = alt[l]; n++; }
  return n > 0;
}

function addDays(d, n) { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
