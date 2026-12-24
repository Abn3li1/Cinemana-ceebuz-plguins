// Cinezo (player.cinezo.live, library punkflix.net) for the CinemaHomeTV plugin runner. Runs on the viewer's device.
// One JSON call by TMDB ID returns an HLS link (H.264/AAC, up to 1080p, some films 4K), its length and its subtitles.
// The link and subtitles answer 403 unless the request names the player as Referer; the link lasts four hours.
const SITE = 'https://player.cinezo.live';
const API = 'https://punkflix.net';
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const LANGUAGES = { ara: 'ar', ar: 'ar', eng: 'en', en: 'en' };

function widthQuality(width) {
  return width >= 3000 ? 2160 : width >= 1700 ? 1080 : width >= 1100 ? 720 : width >= 800 ? 480 : width ? 360 : 0;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const movie = mediaType === 'movie';
    const headers = { 'User-Agent': UA, 'Referer': SITE + '/', 'Origin': SITE };
    const res = await fetch(API + (movie ? '/movie/' + ids.tmdb : '/tv/' + ids.tmdb + '/' + (season || 1) + '/' + (episode || 1)) + '.json', { headers: headers });
    if (!res.ok) return [];
    const data = await res.json();
    const url = data && data.stream && data.stream.hls;
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) return [];
    // The playlist decides, not the JSON: the JSON names the source file's first track (often Hindi) while the playlist
    // opens in English. A playlist that really opens in Hindi is dropped.
    const reply = await fetch(url, { headers: headers });
    const master = await reply.text();
    if (!reply.ok || master.indexOf('#EXTM3U') !== 0) return [];
    const opens = master.split('\n').filter(l => /TYPE=AUDIO/.test(l) && /DEFAULT=YES/.test(l))[0] || '';
    if (/LANGUAGE="hi|NAME="Hindi/i.test(opens)) return [];
    let width = 0, m;
    const re = /RESOLUTION=(\d+)x\d+/g;
    while ((m = re.exec(master))) width = Math.max(width, Number(m[1]));
    const height = widthQuality(width || Number(String(data.quality && data.quality.resolution || '').split('x')[0]) || 0);
    const subtitles = (Array.isArray(data.subtitles) ? data.subtitles : [])
      .filter(s => s && /^https:\/\//.test(s.url || '') && LANGUAGES[s.language])
      .map((s, i) => ({ id: 'cinezo-' + i, url: s.url, lang: LANGUAGES[s.language], label: LANGUAGES[s.language] === 'ar' ? 'العربية' : String(s.title || 'English'), name: 'Cinezo', headers: headers }))
      .sort((a, b) => (a.lang === 'ar' ? 0 : 1) - (b.lang === 'ar' ? 0 : 1)).slice(0, 6);
    const title = (await cardTitle(ids.tmdb, mediaType)) || ids.arTitle || (movie ? data.title : data.series);
    return [{
      name: cardName('Cinezo', height),
      title: cardDescription({ title: title, mediaType: mediaType, season: season, episode: episode, source: 'Cinezo', seconds: Math.round((Number(data.duration_ms) || 0) / 1000), subtitles: subtitles }),
      url: url,
      quality: height ? height + 'p' : 'Auto',
      headers: headers,
      subtitles: subtitles
    }];
  } catch (e) {
    console.error('[Cinezo] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
