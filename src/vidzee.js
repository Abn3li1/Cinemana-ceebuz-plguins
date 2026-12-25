// VidZee (player.vidzee.wtf) for the CinemaHomeTV plugin runner. Runs on the viewer's device.
// The plain JSON route of its own player, "dcloud" server only: one H.264/AAC playlist per title, up to 1080p. It has no
// subtitles. The playlist states no resolution, so it is read from the video; a piece deep in the film must be video too.
const CORE = 'https://core.vidzee.wtf/streams/';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Referer': 'https://player.vidzee.wtf/' };

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const ids = await cardIds(tmdbId, mediaType);
    if (!ids.tmdb) return [];
    const movie = mediaType === 'movie';
    const res = await fetch(CORE + (movie ? 'movie/' + ids.tmdb : 'tv/' + ids.tmdb + '/' + (season || 1) + '/' + (episode || 1)) + '?s=dcloud', { headers: HEADERS });
    if (!res.ok) return [];
    const url = ((await res.json()) || {}).url;
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) return [];
    const reply = await fetch(url, { headers: HEADERS });
    const list = await reply.text();
    if (!reply.ok || list.indexOf('#EXTM3U') !== 0) return [];
    const seconds = cardSeconds(list);
    // A clip in place of the title.
    if (seconds < (movie ? 1800 : 480)) return [];
    const found = await Promise.all([pieceQuality(list, url, HEADERS, 0.1), pieceQuality(list, url, HEADERS, 0.7), cardTitle(ids.tmdb, mediaType)]);
    if (!found[0] || !found[1]) return [];
    return [{
      name: cardName('VidZee', found[0]),
      title: cardDescription({ title: found[2] || ids.arTitle, mediaType: mediaType, season: season, episode: episode, source: 'VidZee', seconds: seconds, subtitles: [] }),
      url: url,
      quality: found[0] + 'p',
      headers: HEADERS,
      type: 'hls',
      subtitles: []
    }];
  } catch (e) {
    console.error('[VidZee] ' + (e && e.message));
    return [];
  }
}

module.exports = { getStreams };
