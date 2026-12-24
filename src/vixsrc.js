// VixSrc (vixsrc.to) for the CinemaHomeTV plugin runner. Runs on the viewer's device. Its API gives the player page for a
// TMDB number; the page prints the playlist address and its token. Original and Italian audio (English is asked for),
// mostly 720p. Subtitles are tracks inside the playlist, so the player lists them itself.
const SITE = 'https://vixsrc.to';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function widthQuality(width) {
  return width >= 3000 ? 2160 : width >= 1700 ? 1080 : width >= 1100 ? 720 : width >= 800 ? 480 : width ? 360 : 0;
}

// The page address carries the title as base64 (t=…); the page's own <title> is only an internal number.
function nameFrom(src) {
  try { return decodeURIComponent(escape(atob(decodeURIComponent(/[?&]t=([^&]+)/.exec(src)[1])))).trim(); } catch (e) { return ''; }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const headers = { 'User-Agent': UA, 'Referer': SITE + '/' };
    const found = await fetch(SITE + '/api/' + (mediaType === 'movie' ? 'movie/' + ids.tmdb : 'tv/' + ids.tmdb + '/' + (season || 1) + '/' + (episode || 1)), { headers: headers });
    if (!found.ok) return [];
    const src = (await found.json()).src;
    if (!src) return [];
    const page = await (await fetch(new URL(src, SITE).href, { headers: headers })).text();
    const pick = re => { const m = re.exec(page); return m ? m[1] : ''; };
    const playlist = pick(/url:\s*'([^']+\/playlist\/[^']+)'/), token = pick(/'token':\s*'([^']+)'/), expires = pick(/'expires':\s*'([^']+)'/);
    if (!playlist || !token) return [];
    const url = playlist + (playlist.indexOf('?') < 0 ? '?' : '&') + 'token=' + token + '&expires=' + expires + (/canPlayFHD\s*=\s*true/.test(page) ? '&h=1' : '') + '&lang=en';
    const reply = await fetch(url, { headers: headers });
    const master = await reply.text();
    if (!reply.ok || master.indexOf('#EXTM3U') !== 0) return [];
    // Only links that name an audio track other than Italian: the rest may be an Italian dub.
    const audio = (master.match(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*/g) || []).map(l => (/LANGUAGE="([^"]*)"/.exec(l) || [])[1] || '');
    if (!audio.some(l => l && !/^it/i.test(l))) return [];
    let width = 0, m;
    const re = /RESOLUTION=(\d+)x\d+/g;
    while ((m = re.exec(master))) width = Math.max(width, Number(m[1]));
    const height = widthQuality(width);
    const inside = {};
    for (const line of master.match(/#EXT-X-MEDIA:TYPE=SUBTITLES[^\n]*/g) || []) {
      const l = (/LANGUAGE="([^"]*)"/.exec(line) || [])[1] || '';
      if (/^ar/i.test(l)) inside.ar = true;
      if (/^en/i.test(l)) inside.en = true;
    }
    const title = ids.arTitle || await cardTitle(ids.tmdb, mediaType) || nameFrom(src);
    return [{
      name: cardName('VixSrc', height),
      title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'VixSrc', seconds: await cardLength(url, master, headers), subtitles: Object.keys(inside).map(l => ({ lang: l })) }),
      url: url,
      quality: height ? height + 'p' : 'Auto',
      headers: headers,
      subtitles: []
    }];
  } catch (e) {
    console.error('[VixSrc] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
