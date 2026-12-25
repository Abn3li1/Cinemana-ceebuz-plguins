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

// The picture size of an MPEG-TS piece, read from its H.264 header (SPS), for playlists that state no resolution.
// build.mjs puts this file in front of the plugins that need it. Same code as Reelora's ts-size.mjs.
function tsSize(bytes){
 const streams=new Map();
 for(let p=0;p+188<=bytes.length&&bytes[p]===0x47;p+=188){
  const control=bytes[p+3]>>4&3;if(!(control&1))continue;
  const from=p+4+(control===3?1+bytes[p+4]:0);if(from>=p+188)continue;
  const pid=(bytes[p+1]&31)<<8|bytes[p+2];
  if(!streams.has(pid))streams.set(pid,[]);
  const out=streams.get(pid);for(let i=from;i<p+188;i++)out.push(bytes[i]);
 }
 for(const data of streams.values())for(let i=0;i+8<data.length;i++){
  if(data[i]||data[i+1]||data[i+2]!==1||(data[i+3]&31)!==7)continue;
  const size=spsSize(data.slice(i+4,i+132));if(size)return size;
 }
 return null;
}
function spsSize(raw){
 const b=[];for(let i=0;i<raw.length;i++){if(i>1&&raw[i]===3&&!raw[i-1]&&!raw[i-2])continue;b.push(raw[i])}
 let at=24;const bit=()=>{if(at>=b.length*8)throw Error('Short SPS');const v=b[at>>3]>>7-(at&7)&1;at++;return v};
 const bits=n=>{let v=0;while(n--)v=v*2+bit();return v};
 const ue=()=>{let z=0;while(!bit())if(++z>31)throw Error('Bad SPS');return 2**z-1+bits(z)};
 const se=()=>{const v=ue();return v&1?(v+1)/2:-v/2};
 try{
  ue();let chroma=1;
  if([100,110,122,244,44,83,86,118,128].includes(b[0])){
   chroma=ue();if(chroma===3)bit();ue();ue();bit();
   if(bit())for(let i=0;i<(chroma===3?12:8);i++)if(bit()){let last=8,next=8;for(let j=0;j<(i<6?16:64);j++){if(next)next=(last+se()+256)%256;last=next||last}}
  }
  ue();const order=ue();if(!order)ue();else if(order===1){bit();se();se();for(let n=ue();n>0;n--)se()}
  ue();bit();
  let width=(ue()+1)*16,height=(ue()+1)*16;const frames=bit();if(!frames){height*=2;bit()}bit();
  if(bit()){const x=chroma===1||chroma===2?2:1,y=(chroma===1?2:1)*(2-frames);width-=(ue()+ue())*x;height-=(ue()+ue())*y}
  return width>=160&&width<=8192&&height>=90&&height<=4400?{width,height}:null;
 }catch{return null}
}

// Quality (1080, 720…) of a media playlist's piece at the given share of its length; 0 when it cannot be read.
async function pieceQuality(playlist, url, headers, share) {
  try {
    const pieces = String(playlist).split('\n').map(l => l.trim()).filter(l => l && l.charAt(0) !== '#');
    if (!pieces.length) return 0;
    const res = await fetch(new URL(pieces[Math.floor(pieces.length * share)], url).href, { headers: Object.assign({}, headers, { 'Range': 'bytes=0-131071' }) });
    if (!res.ok) return 0;
    const size = tsSize(new Uint8Array(await res.arrayBuffer()).subarray(0, 131072));
    return size ? cardWidthQuality(size.width) : 0;
  } catch (e) { return 0; }
}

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
