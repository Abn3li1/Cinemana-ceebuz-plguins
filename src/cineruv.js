// Cineruv (cineruv.website) for the CinemaHomeTV plugin runner. Runs on the viewer's device. One open JSON call by TMDB
// number returns links from several sites at once, with subtitle files. Its links go through its own proxy (2-3 Mbps, 429
// under load), so the original address inside each one is used, with the request headers the answer gives for it.
const API = 'https://api.cineruv.website/api/stream';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
// Sources whose video answered in the Dec 2026 tests, best first. Left out: vidprime (403), cinejoy-polaris (its pieces are
// images) and vidrock (often dead, mostly Indian dubs).
const SERVERS = { 'cinejoy-ultra': 'Nebula', 'vidnest': 'VidNest', 'vidzee': 'VidZee' };

function widthQuality(width) {
  return width >= 3000 ? 2160 : width >= 1700 ? 1080 : width >= 1100 ? 720 : width >= 800 ? 480 : width ? 360 : 0;
}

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
  return { provider: source.providerId, url: url, headers: headers, seconds: seconds, height: widthQuality(width) || (named ? Number(named[1]) : 0) };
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
    const order = Object.keys(SERVERS), links = [];
    sources.sort((a, b) => order.indexOf(a.providerId) - order.indexOf(b.providerId));
    // One working link per source.
    for (const source of sources) {
      if (links.some(l => l.provider === source.providerId)) continue;
      try { const link = await readLink(source); if (link) links.push(link); } catch (e) { /* next one */ }
    }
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
    for (const s of all.filter(x => x.lang === 'ar').slice(0, 4)) s.end = await subtitleEnd(s);
    // A copy much shorter than the others is a cut or wrong file.
    const longest = Math.max.apply(null, links.map(l => l.seconds));
    const title = ids.arTitle || await cardTitle(ids.tmdb, mediaType) || data.title;
    return links.filter(l => l.seconds > longest * 0.7).map(l => {
      const subtitles = subtitlesFor(l, all, links);
      return {
        name: cardName('Cineruv', l.height),
        title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'Cineruv', server: SERVERS[l.provider], seconds: l.seconds, subtitles: subtitles }),
        url: l.url,
        quality: l.height ? l.height + 'p' : 'Auto',
        headers: l.headers,
        subtitles: subtitles
      };
    });
  } catch (e) {
    console.error('[Cineruv] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
