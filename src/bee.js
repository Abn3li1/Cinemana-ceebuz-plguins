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
