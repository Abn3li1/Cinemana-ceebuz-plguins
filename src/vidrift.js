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
