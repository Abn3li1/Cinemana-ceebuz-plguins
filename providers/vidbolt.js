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

// VidBolt (vidbolt.xyz) for the CinemaHomeTV plugin runner. Runs on the viewer's device: VidBolt refuses Cloudflare
// Workers and blocks an address after many quick requests, so it cannot sit behind one shared server, but one viewer's
// few requests stay well under that. One API call returns the stream; hevc=0 asks for H.264 so every TV can play it.
// A link whose default audio track is Hindi is dropped.
const SITE = 'https://vidbolt.xyz';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function defaultAudioIsHindi(master) {
  const line = String(master || '').split('\n').find(l => /TYPE=AUDIO/.test(l) && /DEFAULT=YES/.test(l));
  return !!line && /LANGUAGE="hi|NAME="Hindi/i.test(line);
}

function topHeight(master) {
  let top = 0;
  const re = /RESOLUTION=\d+x(\d+)/g;
  let m;
  while ((m = re.exec(String(master || '')))) top = Math.max(top, Number(m[1]));
  return top;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    tmdbId = ids.tmdb;
    const movie = mediaType === 'movie';
    const page = SITE + '/' + (movie ? 'movie/' + tmdbId : 'tv/' + tmdbId + '/' + (season || 1) + '/' + (episode || 1));
    const query = 'type=' + (movie ? 'movie' : 'tv') + '&id=' + encodeURIComponent(tmdbId) +
      (movie ? '' : '&season=' + (season || 1) + '&episode=' + (episode || 1)) + '&hevc=0';
    const res = await fetch(SITE + '/api/resolve?' + query, { headers: { 'User-Agent': UA, 'Referer': page, 'Accept': 'application/json' } });
    if (!res.ok) return [];
    const data = await res.json();
    const stream = data && data.stream;
    if (!stream || !Array.isArray(stream.sources)) return [];
    const server = typeof stream.server === 'string' ? stream.server : '';
    const titleJob = cardTitle(tmdbId, mediaType);
    const found = [];
    for (const src of stream.sources) {
      if (!src || typeof src.url !== 'string' || !/^https:\/\//.test(src.url)) continue;
      if (defaultAudioIsHindi(src.master)) continue;
      const height = topHeight(src.master) || parseInt(String(src.quality || ''), 10) || 0;
      const headers = Object.assign({ 'User-Agent': UA, 'Referer': SITE + '/', 'Origin': SITE }, src.headers || {});
      found.push({ url: src.url, master: typeof src.master === 'string' ? src.master : null, height: height, headers: headers });
      if (found.length >= 2) break;
    }
    const label = server ? server.charAt(0).toUpperCase() + server.slice(1) : '';
    const lengths = await Promise.all(found.map(f => cardLength(f.url, f.master, f.headers)));
    const title = (await titleJob) || ids.arTitle;
    return found.map((f, i) => ({
      name: cardName('VidBolt', f.height),
      title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'VidBolt', server: label, seconds: lengths[i], subtitles: [] }),
      url: f.url,
      quality: f.height ? f.height + 'p' : 'Auto',
      headers: f.headers
    }));
  } catch (e) {
    console.error('[VidBolt] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
