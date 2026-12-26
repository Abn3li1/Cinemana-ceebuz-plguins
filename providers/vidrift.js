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

// StreamlyFun (streamlyfun.nl) for the CinemaHomeTV plugin runner. Runs on the viewer's device. It took over the empty
// Vidrift slot, so the key stays "vidrift". The site hands any visitor a 10-minute token, and one call per server answers
// with a playlist. Itachi is its own store (up to 4K); Naruto and Mikasa carry an Arabic file for nearly every title.
const SITE = 'https://streamlyfun.nl';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Referer': SITE + '/' };

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  return res.ok ? await res.json() : null;
}

function subtitleLanguage(s) {
  const code = String(s.lang || s.language || '').toLowerCase(), label = String(s.label || '').toLowerCase();
  if (/forced/.test(label)) return '';
  return /^ar/.test(code) || /arabic/.test(label) ? 'ar' : /^en/.test(code) || /^english/.test(label) ? 'en' : '';
}

// Real Arabic text whose last line is spoken near the end of this copy; anything else would drift or is another language.
async function fits(url, seconds) {
  try {
    const res = await fetch(url, { headers: HEADERS });
    const text = res.ok ? await res.text() : '';
    if (!/[\u0600-\u06ff]{4}/.test(text) || (text.slice(0, 20000).match(/[پچژگ]/g) || []).length > 20) return false;
    const times = text.match(/-->\s*(?:\d+:)?\d+:\d+/g) || [];
    if (!times.length) return false;
    const end = times[times.length - 1].replace(/-->\s*/, '').split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    return end <= seconds + 15 && end > seconds * 0.8;
  } catch (e) { return false; }
}

// The app knows HLS by ".m3u8" in the address. Naruto's and Mikasa's have none, so their list travels in the address itself.
function playable(url, master) {
  if (/\.m3u8$/i.test(url.split('?')[0]) || !/#EXT-X-STREAM-INF/.test(master)) return url;
  const text = master.split(/\r?\n/).filter(l => l.trim()).map(l => l.charAt(0) === '#'
    ? l.replace(/URI="([^"]*)"/, (all, u) => 'URI="' + new URL(u, url).href + '"') : new URL(l.trim(), url).href).join('\n') + '\n';
  return 'data:application/vnd.apple.mpegurl;name=v.m3u8?;base64,' + btoa(unescape(encodeURIComponent(text)));
}

async function readServer(server, label, o) {
  try {
    const title = '&title=&type=' + (o.movie ? 'movie' : 'tv') + '&season=' + o.season + '&episode=' + o.episode;
    const d = await getJson(SITE + '/api/stream/resolve?server=' + server + '&tmdbId=' + o.tmdb + title + '&audio=dub&t=' + encodeURIComponent(o.token));
    if (!d || !d.success || !d.streamUrl || d.mode && d.mode !== 'hls') return null;
    const url = new URL(d.streamUrl, SITE).href;
    const listed = getJson(SITE + '/api/stream/subtitles?tmdbId=' + o.tmdb + title.replace('&title=', '') + '&streamUrl=' + encodeURIComponent(d.streamUrl)).catch(() => null);
    const reply = await fetch(url, { headers: HEADERS });
    const master = await reply.text();
    if (!reply.ok || master.indexOf('#EXTM3U') !== 0) return null;
    const seconds = await cardLength(url, master, HEADERS);
    // A clip in place of the title.
    if (seconds < (o.movie ? 1800 : 480)) return null;
    // The site files the live-action One Piece (50 minutes and more) under the anime's number.
    if (o.tmdb === '37854' && seconds > 2400) return null;
    const answer = await listed, seen = {}, count = { ar: 0, en: 0 };
    const files = (d.subtitles || []).concat(answer && answer.subtitles || []).map(s => ({ lang: subtitleLanguage(s), url: s.url || s.file }))
      .filter(s => s.lang && s.url).map(s => ({ lang: s.lang, url: new URL(s.url, SITE).href }))
      .filter(s => !seen[s.url] && (seen[s.url] = true) && ++count[s.lang] <= 2);
    const good = await Promise.all(files.map(s => s.lang === 'en' || fits(s.url, seconds)));
    const subtitles = files.filter((s, i) => good[i]).sort((a, b) => (a.lang === 'ar' ? 0 : 1) - (b.lang === 'ar' ? 0 : 1))
      .map((s, i) => ({ id: 'streamly-' + server + '-' + i, url: s.url, lang: s.lang, label: s.lang === 'ar' ? 'العربية' : 'English', name: 'StreamlyFun', headers: HEADERS }));
    return { label: label, url: url, master: master, seconds: seconds, subtitles: subtitles };
  } catch (e) { return null; }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const found = await Promise.all([cardIds(tmdbId, mediaType), getJson(SITE + '/api/stream/token')]);
    const ids = found[0], token = found[1] && found[1].token;
    if (!ids.tmdb || !token) return [];
    const o = { tmdb: ids.tmdb, movie: mediaType === 'movie', season: Number(season) || 1, episode: Number(episode) || 1, token: token };
    const naruto = readServer('naruto', 'Naruto', o);
    const all = await Promise.all([readServer('itachi', 'Itachi', o), naruto.then(n => n || readServer('mikasa', 'Mikasa', o)), cardTitle(ids.tmdb, mediaType)]);
    const links = all.slice(0, 2).filter(Boolean);
    // Itachi often has no Arabic file; the other server's fits only when both copies are the same length.
    const lender = links.filter(l => l.subtitles.some(s => s.lang === 'ar'))[0];
    for (const l of links) {
      if (lender && !l.subtitles.some(s => s.lang === 'ar') && Math.abs(l.seconds - lender.seconds) <= 3) l.subtitles = lender.subtitles.filter(s => s.lang === 'ar').concat(l.subtitles);
    }
    return [].concat.apply([], links.map(l => {
      const heights = (l.master.match(/RESOLUTION=(\d+)x/g) || []).map(w => cardWidthQuality(Number(w.replace(/\D/g, ''))));
      const height = heights.length ? Math.max.apply(null, heights) : 0;
      return cardSplit({
        name: cardName('StreamlyFun', height),
        title: cardDescription({ title: all[2] || ids.arTitle, mediaType: mediaType, season: season, episode: episode, source: 'StreamlyFun', server: l.label, seconds: l.seconds, subtitles: l.subtitles }),
        url: playable(l.url, l.master),
        quality: height ? height + 'p' : 'Auto',
        headers: HEADERS,
        type: 'hls',
        subtitles: l.subtitles
      }, 'StreamlyFun', l.url, l.master);
    }));
  } catch (e) {
    console.error('[StreamlyFun] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
