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

function cardWidthQuality(width) {
  return width >= 3000 ? 2160 : width >= 1700 ? 1080 : width >= 1100 ? 720 : width >= 800 ? 480 : width ? 360 : 0;
}

// One link per quality. `stream` is the ready card for the whole playlist, which lets the player switch by itself; it stays
// first, marked تلقائية, and a fixed link follows for each quality from 480p up. A playlist with one quality is returned as
// it is. A quality with its sound inside is linked directly. Where the sound is a separate file (LANGUAGE tracks) the bare
// quality would be silent, and where its address does not end in .m3u8 (Nebula: .jpg) the app would not know it as HLS:
// there the link is a small playlist carried in the address itself (data:) that names that quality
// and its sound. The "?" and ".m3u8" before ";base64" let both apps see from the address that it is HLS.
function cardSplit(stream, source, url, master) {
  try {
    const lines = String(master || '').split(/\r?\n/), best = {};
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
      const uri = lines.slice(i + 1).filter(l => l.trim() && l.charAt(0) !== '#')[0];
      const height = cardWidthQuality(Number((/RESOLUTION=(\d+)x/.exec(lines[i]) || [])[1]) || 0);
      const rate = Number((/[:,]BANDWIDTH=(\d+)/.exec(lines[i]) || [])[1]) || 0;
      if (uri && height >= 480 && (!best[height] || rate > best[height].rate)) best[height] = { info: lines[i], url: new URL(uri.trim(), url).href, rate: rate, height: height };
    }
    const found = Object.keys(best).map(h => best[h]).sort((a, b) => b.height - a.height);
    if (found.length < 2) return [stream];
    const media = lines.filter(l => l.indexOf('#EXT-X-MEDIA:') === 0);
    const fixed = found.map(v => {
      let link = v.url;
      const audio = (/AUDIO="([^"]*)"/.exec(v.info) || [])[1], subs = (/SUBTITLES="([^"]*)"/.exec(v.info) || [])[1];
      const inGroup = (type, group) => group === undefined ? [] : media.filter(l => l.indexOf('TYPE=' + type) > 0 && l.indexOf('GROUP-ID="' + group + '"') > 0);
      const sound = inGroup('AUDIO', audio);
      if (sound.some(l => /URI="/.test(l)) || !/\.m3u8$/i.test(v.url.split('?')[0])) {
        const texts = inGroup('SUBTITLES', subs).filter(l => /LANGUAGE="(?:ar|en)/i.test(l));
        const kept = sound.concat(texts).map(l => l.replace(/URI="([^"]*)"/, (all, u) => 'URI="' + new URL(u, url).href + '"'));
        const info = v.info.replace(/,CLOSED-CAPTIONS="[^"]*"/, '').replace(/,SUBTITLES="[^"]*"/, texts.length ? '$&' : '');
        const text = ['#EXTM3U', '#EXT-X-VERSION:6'].concat(kept, [info, v.url, '']).join('\n');
        link = 'data:application/vnd.apple.mpegurl;name=v.m3u8?;base64,' + btoa(unescape(encodeURIComponent(text)));
      }
      return Object.assign({}, stream, { name: cardName(source, v.height), url: link, quality: v.height + 'p', type: 'hls' });
    });
    return [Object.assign({}, stream, { name: stream.name + ' • تلقائية' })].concat(fixed);
  } catch (e) { return [stream]; }
}

// Cineruv (cineruv.website) for the CinemaHomeTV plugin runner. Runs on the viewer's device. One open JSON call by TMDB
// number returns links from several sites at once, with subtitle files. Its links go through its own proxy (2-3 Mbps, 429
// under load), so the original address inside each one is used, with the request headers the answer gives for it.
const API = 'https://api.cineruv.website/api/stream';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
// Sources whose video answered in the Dec 2026 tests, best first. Left out: vidprime (403), cinejoy-polaris (its pieces are
// images) and vidrock (often dead, mostly Indian dubs).
const SERVERS = { 'cinejoy-ultra': 'Nebula', 'vidnest': 'VidNest', 'vidzee': 'VidZee' };

function originalUrl(url) {
  const m = /[?&]url=([^&]+)/.exec(url || '');
  return m ? decodeURIComponent(m[1]) : url;
}

function subtitleLanguage(s) {
  const code = String(s.language || '').toLowerCase();
  if (/forced/.test(code)) return '';
  return /^ara?\b/.test(code) ? 'ar' : /^eng?\b/.test(code) ? 'en' : '';
}

// Reads an Arabic file: real Arabic text, and when its last line is spoken (seconds). 0 when it cannot be used.
async function subtitleEnd(s) {
  try {
    const res = await fetch(s.url, { headers: s.headers });
    const text = res.ok ? await res.text() : '';
    if (!/[\u0600-\u06ff]{4}/.test(text) || /[پچژگ]/.test(text.slice(0, 4000))) return 0;
    const times = text.match(/-->\s*(?:\d+:)?\d+:\d+/g) || [];
    const last = times.length ? times[times.length - 1].replace(/-->\s*/, '').split(':').map(Number) : [];
    return last.reduce((a, b) => a * 60 + b, 0);
  } catch (e) { return 0; }
}

// Arabic files are made for one copy of the film. One that ends after the video, or long before it, belongs to another copy
// (Fight Club: 133 minutes here, 139 there) and would drift. The link's own subtitles come first.
function subtitlesFor(link, all, links) {
  // From another source: only when that source's video has the same length; if it has none here, the longest copy's.
  const sameCopy = s => {
    if (s.provider === link.provider) return true;
    const own = links.filter(l => l.provider === s.provider)[0];
    const length = own ? own.seconds : Math.max.apply(null, links.map(l => l.seconds));
    return Math.abs(length - link.seconds) < length * 0.01;
  };
  const score = s => (s.lang === 'ar' ? 0 : 2) + (s.provider === link.provider ? 0 : 1);
  const count = { ar: 0, en: 0 };
  return all.filter(s => s.lang === 'en' || sameCopy(s) && s.end && s.end <= link.seconds + 10 && s.end > link.seconds * 0.85)
    .sort((a, b) => score(a) - score(b)).filter(s => ++count[s.lang] <= 2)
    .map((s, i) => ({ id: 'cineruv-' + link.provider + '-' + i, url: s.url, lang: s.lang, label: s.lang === 'ar' ? 'العربية' : 'English', name: 'Cineruv', headers: s.headers }));
}

async function readLink(source) {
  const url = originalUrl(source.url);
  if (!/^https:\/\//.test(url || '')) return null;
  const headers = Object.assign({ 'User-Agent': UA }, source.headers || {});
  const reply = await fetch(url, { headers: headers });
  const master = await reply.text();
  if (!reply.ok || master.indexOf('#EXTM3U') !== 0) return null;
  // A dub whose default audio is an Indian language is not wanted.
  if (/TYPE=AUDIO[^\n]*(?:LANGUAGE="(?:hi|ta|te|kn|ml|bn)[^\n]*DEFAULT=YES|DEFAULT=YES[^\n]*LANGUAGE="(?:hi|ta|te|kn|ml|bn))/i.test(master)) return null;
  const seconds = await cardLength(url, master, headers);
  if (!seconds) return null;
  let width = 0, m;
  const re = /RESOLUTION=(\d+)x\d+/g;
  while ((m = re.exec(master))) width = Math.max(width, Number(m[1]));
  const named = /(\d{3,4})p/.exec(source.quality || '');
  return { provider: source.providerId, url: url, master: master, headers: headers, seconds: seconds, height: cardWidthQuality(width) || (named ? Number(named[1]) : 0) };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const movie = mediaType === 'movie';
    const res = await fetch(API + '?tmdbId=' + ids.tmdb + (movie ? '&type=movie' : '&type=tv&season=' + (season || 1) + '&episode=' + (episode || 1)), { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
    if (!res.ok) return [];
    const data = await res.json();
    const sources = (data.primarySources || []).filter(s => s && SERVERS[s.providerId] && s.type === 'hls' && !/hindi|tamil|telugu|kannada|malayalam|bengali/i.test(s.language || ''));
    // One working link per server. The servers are read side by side: one after the other took up to 20 s.
    const links = (await Promise.all(Object.keys(SERVERS).map(async id => {
      for (const source of sources.filter(x => x.providerId === id)) {
        try { const link = await readLink(source); if (link) return link; } catch (e) { /* next one */ }
      }
      return null;
    }))).filter(Boolean);
    if (!links.length) return [];
    // A subtitle file answers to the same headers as its source's video.
    const headersOf = id => {
      const site = id.split('-')[0];
      const source = (data.primarySources || []).find(x => x.providerId === id) || (data.primarySources || []).find(x => String(x.providerId).split('-')[0] === site);
      return Object.assign({ 'User-Agent': UA }, source && source.headers || {});
    };
    const all = (data.subtitles || []).filter(s => s && /^https:\/\//.test(s.url || '') && subtitleLanguage(s)).map(s => {
      const provider = String(s.id || '').replace(/-sub-\d+$/, '');
      return { url: originalUrl(s.url), lang: subtitleLanguage(s), provider: provider, headers: headersOf(provider), end: 0 };
    });
    await Promise.all(all.filter(x => x.lang === 'ar').slice(0, 4).map(async s => { s.end = await subtitleEnd(s); }));
    // A copy much shorter than the others is a cut or wrong file.
    const longest = Math.max.apply(null, links.map(l => l.seconds));
    const title = ids.arTitle || await cardTitle(ids.tmdb, mediaType) || data.title;
    const cards = links.filter(l => l.seconds > longest * 0.7).map(l => {
      const subtitles = subtitlesFor(l, all, links);
      return cardSplit({
        name: cardName('Cineruv', l.height),
        title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'Cineruv', server: SERVERS[l.provider], seconds: l.seconds, subtitles: subtitles }),
        url: l.url,
        quality: l.height ? l.height + 'p' : 'Auto',
        headers: l.headers,
        subtitles: subtitles
      }, 'Cineruv', l.url, l.master);
    });
    return [].concat.apply([], cards);
  } catch (e) {
    console.error('[Cineruv] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
