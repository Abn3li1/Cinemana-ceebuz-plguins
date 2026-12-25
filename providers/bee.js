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

// Bee (Miruro's anime server, api.hiyori.tv) for the CinemaHomeTV plugin runner. Runs on the viewer's device.
// Anime only, in Japanese. It counts by AniList entry (one per season), so the TMDB season and episode are first turned
// into an entry and its own episode number. Links and subtitles need the player's Referer, which the reply names.
const API = 'https://api.hiyori.tv/watch/bee/';
const ARM = 'https://arm.haglund.dev/api/v2/';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const ANIME_IDS = { mal: 'myanimelist', kitsu: 'kitsu', anilist: 'anilist', anidb: 'anidb' };

async function beeJson(url, options) {
  const res = await fetch(url, options || { headers: { 'Accept': 'application/json' } });
  return res.ok ? await res.json() : null;
}

// TMDB numbers One Piece's 1000th episode 21x109; its single AniList entry says 1000. 0 when TMDB cannot tell.
async function absoluteEpisode(tmdb, season, episode) {
  if (season === 1) return episode;
  if (typeof TMDB_API_KEY === 'undefined' || !TMDB_API_KEY) return 0;
  const show = await beeJson('https://api.themoviedb.org/3/tv/' + tmdb + '?api_key=' + TMDB_API_KEY);
  const seasons = (show && show.seasons || []).filter(s => s.season_number > 0);
  const own = seasons.filter(s => s.season_number === season)[0];
  if (!own) return 0;
  if (episode > own.episode_count) return episode;
  return seasons.filter(s => s.season_number < season).reduce((n, s) => n + s.episode_count, 0) + episode;
}

// Entries sharing one TMDB season (Frieren's two cours are both season 1) follow each other by air date.
async function entryOf(entries, episode) {
  if (entries.length === 1) return { anilist: entries[0].anilist, episode: episode };
  const reply = await beeJson('https://graphql.anilist.co', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ query: 'query($i:[Int]){Page{media(id_in:$i){id format episodes startDate{year month day}}}}', variables: { i: entries.map(e => Number(e.anilist)) } })
  });
  const day = m => { const d = m.startDate || {}; return (d.year || 9999) * 10000 + (d.month || 12) * 100 + (d.day || 31); };
  const media = (reply && reply.data && reply.data.Page && reply.data.Page.media || []).filter(m => m.format === 'TV' || m.format === 'TV_SHORT' || m.format === 'ONA').sort((a, b) => day(a) - day(b));
  let left = episode;
  for (let i = 0; i < media.length; i++) {
    if (!media[i].episodes || left <= media[i].episodes) return { anilist: media[i].id, episode: left };
    left -= media[i].episodes;
  }
  return null;
}

// { anilist, episode, tmdb } for what the app is playing; null for anything that is not anime.
async function beeEntry(id, movie, season, episode) {
  const s = String(id || '').trim(), anime = /^(mal|kitsu|anilist|anidb):(\d+)/i.exec(s);
  if (anime) {
    const found = await beeJson(ARM + 'ids?source=' + ANIME_IDS[anime[1].toLowerCase()] + '&id=' + anime[2]);
    return found && found.anilist ? { anilist: found.anilist, episode: movie ? 1 : episode, tmdb: found.themoviedb } : null;
  }
  const plain = s.replace(/^tmdb:/i, '').split(':')[0], imdb = /^tt\d{5,12}$/.test(plain);
  if (!imdb && !/^\d+$/.test(plain)) return null;
  const list = await beeJson(ARM + (imdb ? 'imdb?id=' : 'themoviedb?id=') + plain);
  // TMDB numbers films and series separately, so the same number can belong to both.
  const entries = (Array.isArray(list) ? list : []).filter(e => e && e.anilist && (e.media === 'MOVIE') === movie);
  if (!entries.length) return null;
  const tmdb = entries[0].themoviedb || (imdb ? null : plain);
  if (movie) return entries.length === 1 ? { anilist: entries[0].anilist, episode: 1, tmdb: tmdb } : null;
  const shows = entries.filter(e => e.media === 'TV' || e.media === 'ONA' || e.media === 'TV_SHORT');
  let same = shows.filter(e => Number(e['themoviedb-season']) === season && e['themoviedb-season'] !== null);
  if (!same.length) same = shows.filter(e => Number(e['thetvdb-season']) === season && e['thetvdb-season'] !== null);
  let entry = null;
  if (same.length) entry = await entryOf(same, episode);
  else {
    const whole = shows.filter(e => e['themoviedb-season'] === null || e['themoviedb-season'] === undefined);
    if (whole.length === 1) { const n = tmdb ? await absoluteEpisode(tmdb, season, episode) : season === 1 ? episode : 0; if (n) entry = { anilist: whole[0].anilist, episode: n }; }
  }
  return entry && { anilist: entry.anilist, episode: entry.episode, tmdb: tmdb };
}

// Labels read "Arabic", "English (Full Subtitles / …)". Signs-only and forced tracks leave the dialogue out.
function beeSubtitles(list, headers) {
  const count = { ar: 0, en: 0 };
  return (Array.isArray(list) ? list : []).map(t => {
    const label = String(t && (t.label || t.language) || '');
    return { url: t && (t.file || t.url) || '', lang: /^arab/i.test(label) ? 'ar' : /^eng/i.test(label) ? 'en' : '', part: /sign|song|forced/i.test(label) };
  }).filter(t => t.lang && !t.part && /^https:\/\//.test(t.url)).sort((a, b) => (a.lang === 'ar' ? 0 : 1) - (b.lang === 'ar' ? 0 : 1)).filter(t => ++count[t.lang] <= 2)
    .map((t, i) => ({ id: 'bee-' + t.lang + '-' + i, url: t.url, lang: t.lang, label: t.lang === 'ar' ? 'العربية' : 'English', name: 'Bee', headers: headers }));
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const movie = mediaType === 'movie';
    const entry = await beeEntry(tmdbId, movie, Number(season) || 1, Number(episode) || 1);
    if (!entry) return [];
    const data = await beeJson(API + entry.anilist + '/sub/anikoto-' + entry.episode, { headers: { 'User-Agent': UA } });
    const seen = {}, title = entry.tmdb ? await cardTitle(entry.tmdb, mediaType) : null;
    const sources = (data && Array.isArray(data.streams) ? data.streams : []).filter(s => s && s.type === 'hls' && /^https:\/\//.test(s.url || '') && !seen[s.url] && (seen[s.url] = true)).slice(0, 2);
    for (const s of sources) {
      const headers = { 'User-Agent': UA };
      if (/^https:\/\/[^\s/]+\/?$/.test(s.referer || '')) headers.Referer = s.referer;
      const reply = await fetch(s.url, { headers: headers });
      const master = await reply.text();
      if (!reply.ok || master.indexOf('#EXTM3U') !== 0) continue;
      const seconds = await cardLength(s.url, master, headers);
      if (!seconds) continue;
      let width = 0, m;
      const re = /RESOLUTION=(\d+)x\d+/g;
      while ((m = re.exec(master.replace(/#EXT-X-I-FRAME[^\n]*/g, '')))) width = Math.max(width, Number(m[1]));
      const height = cardWidthQuality(width);
      const subtitles = beeSubtitles(data.subtitles, headers);
      return cardSplit({
        name: cardName('Bee', height),
        title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'Bee', seconds: seconds, subtitles: subtitles }),
        url: s.url,
        quality: height ? height + 'p' : 'Auto',
        headers: headers,
        type: 'hls',
        subtitles: subtitles
      }, 'Bee', s.url, master);
    }
    return [];
  } catch (e) {
    console.error('[Bee] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
