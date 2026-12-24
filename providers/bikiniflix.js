// Shared by the standalone plugins (build.mjs puts it in front of each one): Reelora's stream card wording, so these
// links read like Reelora's in the source list. Keep in step with cinema-addon/stream-format.mjs in the addons repo.
// Name: "<Source>\nجودة 1080p" (the app reads "جودة 1080p" to sort and for its dead-link fallback).
const CARD_LANGUAGE_NAMES = { en: 'الإنجليزية', fr: 'الفرنسية', es: 'الإسبانية', de: 'الألمانية', tr: 'التركية', pt: 'البرتغالية', hi: 'الهندية' };

function cardQuality(height) {
  return height >= 2000 ? '4K' : height ? height + 'p' : 'تلقائية';
}

// The TMDB number these sites need. The phone app hands plugins an IMDb ID (tt…) when its own TMDB lookup fails, so a
// tt ID is looked up on Wikidata (no key): it keeps the TMDB number (P4947 film, P4983 series) next to the IMDb ID (P345),
// and its Arabic label stands in for the title. Returns { tmdb, arTitle }; tmdb is null when no number is found.
const CARD_WIKIDATA = 'https://www.wikidata.org/w/api.php?format=json&origin=*';
const CARD_WIKIDATA_HEADERS = { 'Accept': 'application/json', 'User-Agent': 'CinemaHome-plugin/1.0' };

async function cardIds(id, mediaType) {
  const s = String(id || '').trim().replace(/^tmdb:/i, '').split(':')[0];
  if (/^\d+$/.test(s)) return { tmdb: s, arTitle: null };
  if (!/^tt\d{5,12}$/.test(s)) return { tmdb: null, arTitle: null };
  try {
    const found = await (await fetch(CARD_WIKIDATA + '&action=query&list=search&srlimit=1&srsearch=haswbstatement:P345=' + s, { headers: CARD_WIKIDATA_HEADERS })).json();
    const item = found && found.query && found.query.search && found.query.search[0] && found.query.search[0].title;
    if (!/^Q\d+$/.test(item || '')) return { tmdb: null, arTitle: null };
    const data = await (await fetch(CARD_WIKIDATA + '&action=wbgetentities&props=labels|claims&languages=ar&ids=' + item, { headers: CARD_WIKIDATA_HEADERS })).json();
    const entity = data && data.entities && data.entities[item] || {};
    const claim = entity.claims && entity.claims[mediaType === 'movie' ? 'P4947' : 'P4983'];
    const value = claim && claim[0] && claim[0].mainsnak && claim[0].mainsnak.datavalue && claim[0].mainsnak.datavalue.value;
    const arTitle = entity.labels && entity.labels.ar && entity.labels.ar.value || null;
    return { tmdb: /^\d+$/.test(String(value || '')) ? String(value) : null, arTitle: arTitle };
  } catch (e) { return { tmdb: null, arTitle: null }; }
}

// Arabic title from TMDB with the app's own key; null when it cannot be had.
async function cardTitle(tmdbId, mediaType) {
  try {
    if (typeof TMDB_API_KEY === 'undefined' || !TMDB_API_KEY) return null;
    const kind = mediaType === 'movie' ? 'movie' : 'tv';
    const res = await fetch('https://api.themoviedb.org/3/' + kind + '/' + encodeURIComponent(tmdbId) + '?language=ar&api_key=' + TMDB_API_KEY);
    if (!res.ok) return null;
    const data = await res.json();
    return String(data.title || data.name || data.original_title || data.original_name || '').trim() || null;
  } catch (e) { return null; }
}

// Length of a VOD media playlist in seconds (0 when it is not a complete one).
function cardSeconds(playlist) {
  const text = String(playlist || '');
  if (text.indexOf('#EXT-X-ENDLIST') < 0) return 0;
  let total = 0;
  const re = /#EXTINF:([\d.]+)/g;
  let m;
  while ((m = re.exec(text))) total += Number(m[1]);
  return Math.round(total);
}

// Reads the first variant of a master playlist (or the playlist itself) to get the length.
async function cardLength(url, master, headers) {
  try {
    let text = master;
    if (!text) text = await (await fetch(url, { headers: headers })).text();
    if (/#EXT-X-STREAM-INF/.test(text)) {
      const variant = text.split('\n').find(l => l.trim() && l.charAt(0) !== '#');
      if (!variant) return 0;
      text = await (await fetch(new URL(variant.trim(), url).href, { headers: headers })).text();
    }
    return cardSeconds(text);
  } catch (e) { return 0; }
}

function cardDescription(o) {
  const name = o.title || o.source;
  const lines = [o.mediaType !== 'movie' && o.season && o.episode
    ? '📺 ' + name + ' — الموسم ' + Number(o.season) + '، الحلقة ' + Number(o.episode)
    : '🎬 ' + name];
  lines.push('🔌 المصدر: ' + o.source + (o.server ? ' (' + o.server + ')' : ''));
  const s = o.seconds || 0;
  if (s > 0) {
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    lines.push('⏱️ المدة: ' + (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0'));
  }
  const codes = [];
  for (const sub of o.subtitles || []) if (codes.indexOf(sub.lang) < 0) codes.push(sub.lang);
  lines.push(codes.indexOf('ar') >= 0 ? '✅ ترجمة عربية مدمجة' : '💡 استعمل إضافات الترجمة');
  const others = codes.filter(c => c !== 'ar').map(c => CARD_LANGUAGE_NAMES[c] || c.toUpperCase());
  if (others.length) lines.push('🗂️ لغات أخرى: ' + others.slice(0, 2).join('، ') + (others.length > 2 ? ' +' + (others.length - 2) : ''));
  return lines.join('\n');
}

function cardName(source, height) {
  return source + '\nجودة ' + cardQuality(height);
}

// Bikiniflix (bikiniflix.xyz) for the CinemaHomeTV plugin runner. Runs on the viewer's device. One JSON call returns one
// adaptive HLS link (360p up to 4K, so a slow line drops quality instead of stopping) and its own subtitle files.
// The request must carry the title and IMDb ID; without the IMDb ID nothing is asked.
// Links and subtitles answer 403 unless the request names the site as Referer.
const SITE = 'https://bikiniflix.xyz';
const MEDIA = 'https://media.bikiniflix.xyz';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// English title, year, IMDb ID and Arabic title: from TMDB when the app has a key, otherwise from PrimeSRC (one keyless
// call), and last from Wikidata, which answers 429 after a few titles in a row.
async function details(tmdbId, movie) {
  if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) {
    try {
      const res = await fetch('https://api.themoviedb.org/3/' + (movie ? 'movie/' : 'tv/') + tmdbId +
        '?language=en-US&append_to_response=external_ids,translations&api_key=' + TMDB_API_KEY);
      if (res.ok) {
        const d = await res.json();
        const list = d.translations && d.translations.translations || [];
        const arabic = list.filter(t => t.iso_639_1 === 'ar' && t.data && (t.data.title || t.data.name))[0];
        const imdb = d.imdb_id || d.external_ids && d.external_ids.imdb_id;
        if (imdb) return {
          title: d.title || d.name, year: String(d.release_date || d.first_air_date || '').slice(0, 4), imdb: imdb,
          arTitle: arabic ? arabic.data.title || arabic.data.name : d.title || d.name
        };
      }
    } catch (e) { /* PrimeSRC below */ }
  }
  try {
    const res = await fetch('https://primesrc.me/api/v1/s?tmdb=' + tmdbId + '&type=' + (movie ? 'movie' : 'tv'), { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
    const info = res.ok ? (await res.json()).info : null;
    if (info && info.title && /^tt\d+$/.test(info.imdb_id || '')) return { title: info.title, year: String(info.release_date || '').slice(0, 4), imdb: info.imdb_id, arTitle: info.title };
  } catch (e) { /* Wikidata below */ }
  try {
    const found = await (await fetch(CARD_WIKIDATA + '&action=query&list=search&srlimit=1&srsearch=haswbstatement:' + (movie ? 'P4947' : 'P4983') + '=' + tmdbId, { headers: CARD_WIKIDATA_HEADERS })).json();
    const item = found && found.query && found.query.search && found.query.search[0] && found.query.search[0].title;
    if (!/^Q\d+$/.test(item || '')) return null;
    const data = await (await fetch(CARD_WIKIDATA + '&action=wbgetentities&props=labels|claims&languages=ar|en|mul&ids=' + item, { headers: CARD_WIKIDATA_HEADERS })).json();
    const entity = data.entities[item];
    const value = p => { const c = entity.claims && entity.claims[p]; return c && c[0] && c[0].mainsnak && c[0].mainsnak.datavalue && c[0].mainsnak.datavalue.value; };
    // Wikidata keeps a name shared by all languages under "mul" and then leaves "en" out.
    const label = l => entity.labels && entity.labels[l] && entity.labels[l].value;
    const title = label('en') || label('mul');
    const date = value(movie ? 'P577' : 'P580');
    if (!title || !value('P345')) return null;
    return { title: title, year: String(date && date.time || '').slice(1, 5), imdb: value('P345'), arTitle: label('ar') || title };
  } catch (e) { return null; }
}

function widthQuality(width) {
  return width >= 3000 ? 2160 : width >= 1700 ? 1080 : width >= 1100 ? 720 : width >= 800 ? 480 : width ? 360 : 0;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const movie = mediaType === 'movie';
    const info = await details(ids.tmdb, movie);
    if (!info || !/^tt\d+$/.test(info.imdb)) return [];
    const headers = { 'User-Agent': UA, 'Referer': SITE + '/', 'Origin': SITE };
    const query = 'title=' + encodeURIComponent(info.title) + (info.year ? '&year=' + info.year : '') + '&imdb=' + info.imdb;
    const page = MEDIA + '/source1/' + (movie ? 'movie/' + ids.tmdb : 'tv/' + ids.tmdb + '/' + (season || 1) + '/' + (episode || 1)) + '?';
    // Asked the way the site's own player asks (format=png); the plain form hangs for titles nobody opened lately.
    // It normally still answers with plain video ("none"). Anything else is video hidden inside image files, which the
    // player cannot read, so the plain form is tried once.
    const ask = async q => { const res = await fetch(page + q, { headers: headers }); return res.ok ? await res.json() : null; };
    const usable = d => d && typeof d.url === 'string' && d.url && (!d.encoded || d.encoded === 'none');
    let data = await ask('format=png&' + query);
    if (data && !usable(data)) data = await ask(query);
    if (!usable(data)) return [];
    const url = new URL(data.url, MEDIA).href;
    const reply = await fetch(url, { headers: headers });
    const master = await reply.text();
    if (!reply.ok || master.indexOf('#EXTM3U') !== 0) return [];
    let width = 0, m;
    const re = /RESOLUTION=(\d+)x\d+/g;
    while ((m = re.exec(master))) width = Math.max(width, Number(m[1]));
    const height = widthQuality(width);
    const subtitles = (Array.isArray(data.captions) ? data.captions : [])
      .filter(c => c && typeof c.url === 'string' && c.url && (c.language === 'ar' || c.language === 'en'))
      .map((c, i) => ({ id: 'bikiniflix-' + c.language + '-' + i, url: new URL(c.url, MEDIA).href, lang: c.language, label: c.language === 'ar' ? 'العربية' : 'English', name: 'Bikiniflix', headers: headers }))
      .sort((a, b) => (a.lang === 'ar' ? 0 : 1) - (b.lang === 'ar' ? 0 : 1)).slice(0, 6);
    const seconds = await cardLength(url, master, headers);
    return [{
      name: cardName('Bikiniflix', height),
      title: cardDescription({ title: info.arTitle || ids.arTitle, mediaType: mediaType, season: season, episode: episode, source: 'Bikiniflix', seconds: seconds, subtitles: subtitles }),
      url: url,
      quality: height ? height + 'p' : 'Auto',
      headers: headers,
      subtitles: subtitles
    }];
  } catch (e) {
    console.error('[Bikiniflix] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
