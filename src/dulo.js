// Dulo (dulo.mov) for the CinemaHomeTV plugin runner. Runs on the viewer's device.
// Its resolve API answers by TMDB ID in about 6 s with one H.264 playlist per server and sometimes subtitles, Arabic
// included. Server names change (Pickle until Oct 2026; Lotus, Lilac and Ivy Antler in Dec 2026), so none is named here.
// Links and subtitles answer "nope" unless the request names the site as Referer.
const API = 'https://dulo.mov/api/streams/resolve';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Referer': 'https://dulo.mov/' };

// One server's link: whole (a piece deep in the film is video) and its real quality. Playlists over 1 MB reach the plugin
// cut short; their length stays unknown (0).
async function readServer(source) {
  const reply = await fetch(source.url, { headers: HEADERS });
  const list = await reply.text();
  if (!reply.ok || list.indexOf('#EXTM3U') !== 0 || list.indexOf('#EXT-X-STREAM-INF') >= 0) return null;
  const heights = await Promise.all([pieceQuality(list, source.url, HEADERS, 0.1), pieceQuality(list, source.url, HEADERS, 0.7)]);
  if (!heights[0] || !heights[1]) return null;
  let listed = 0, m;
  const re = /#EXTINF:([\d.]+)/g;
  while ((m = re.exec(list))) listed += Number(m[1]);
  return { source: source, height: heights[0], seconds: cardSeconds(list), listed: listed, piece: Number((/#EXT-X-TARGETDURATION:(\d+)/.exec(list) || [])[1]) || 99 };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const movie = mediaType === 'movie';
    const ask = API + '?tmdbId=' + ids.tmdb + (movie ? '&type=movie' : '&type=tv&seasonId=' + (season || 1) + '&episodeId=' + (episode || 1));
    const res = await fetch(ask, { headers: HEADERS });
    if (!res.ok) return [];
    const data = await res.json();
    const sources = (data && Array.isArray(data.sources) ? data.sources : []).filter(s => s && /^https:\/\//.test(s.url || '')).slice(0, 5);
    if (!sources.length) return [];
    const found = await Promise.all([cardTitle(ids.tmdb, mediaType)].concat(sources.map(s => readServer(s).catch(() => null))));
    const links = found.slice(1).filter(l => l && l.listed >= (movie ? 1800 : 480)).sort((a, b) => b.height - a.height || a.piece - b.piece);
    const captions = [];
    for (const l of links) for (const c of l.source.captions || []) {
      if (/^https:\/\//.test(c.url || '') && (c.language === 'ar' || c.language === 'en')) captions.push({ url: c.url, lang: c.language, link: l });
    }
    // One link per quality: the server with the shortest pieces (Lotus Antler sends 23-second, 8 MB ones and sometimes stalls).
    return links.filter((l, i) => !i || links[i - 1].height !== l.height).map(l => {
      // A server's subtitles also go to the other servers' copies, unless the two lengths are known and differ.
      const count = { ar: 0, en: 0 };
      const subtitles = captions.filter(c => c.link === l || !c.link.seconds || !l.seconds || Math.abs(c.link.seconds - l.seconds) <= 3)
        .sort((a, b) => (a.lang === 'ar' ? 0 : 1) - (b.lang === 'ar' ? 0 : 1)).filter(c => ++count[c.lang] <= 2)
        .map((c, i) => ({ id: 'dulo-' + c.lang + '-' + i, url: c.url, lang: c.lang, label: c.lang === 'ar' ? 'العربية' : 'English', name: 'Dulo', headers: HEADERS }));
      const server = String(l.source.label || '').split('·')[0].trim();
      // The address says nothing about HLS, so the link is a one-line playlist that names it (see cardSplit).
      const text = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=' + (l.height >= 1080 ? 5000000 : 2500000) + '\n' + l.source.url + '\n';
      return {
        name: cardName('Dulo', l.height),
        title: cardDescription({ title: found[0] || ids.arTitle, mediaType: mediaType, season: season, episode: episode, source: 'Dulo', server: server, seconds: l.seconds, subtitles: subtitles }),
        url: 'data:application/vnd.apple.mpegurl;name=v.m3u8?;base64,' + btoa(text),
        quality: l.height + 'p',
        headers: HEADERS,
        type: 'hls',
        subtitles: subtitles
      };
    });
  } catch (e) {
    console.error('[Dulo] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
