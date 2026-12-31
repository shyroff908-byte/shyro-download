const express = require('express');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '16kb' }));
// SEO files with correct content types
app.get('/robots.txt', (req, res) => res.type('text/plain').sendFile(path.join(__dirname, 'public', 'robots.txt')));
app.get('/sitemap.xml', (req, res) => res.type('application/xml').sendFile(path.join(__dirname, 'public', 'sitemap.xml')));
app.get('/favicon.svg', (req, res) => res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'favicon.svg')));
app.get('/og-image.svg', (req, res) => res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'og-image.svg')));
app.use(express.static(path.join(__dirname, 'public')));

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

// ---- SSRF guard: public https only ----
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd');
}
async function assertPublicHttps(u) {
  const url = new URL(u);
  if (url.protocol !== 'https:') throw new Error('Only https links work.');
  if (url.username || url.password) throw new Error('Bad link.');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Bad link.');
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error('Bad link.'); }
  else {
    const addrs = await dns.lookup(host, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('Bad link.');
  }
  return url;
}
async function safeFetch(u, opts = {}, hops = 0) {
  const url = await assertPublicHttps(u);
  const res = await fetch(url, { redirect: 'manual', ...opts, headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...(opts.headers || {}) } });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    const loc = res.headers.get('location');
    if (!loc || hops >= 5) throw new Error('Too many redirects.');
    return safeFetch(new URL(loc, url).href, opts, hops + 1);
  }
  return res;
}
const unescapeHtml = s => s ? s.replace(/&amp;/g, '&').replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/&quot;/g, '"') : s;
function meta(html, prop) {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')) ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'));
  return m ? unescapeHtml(m[1]) : null;
}
function platformOf(host) {
  host = host.toLowerCase();
  if (host.includes('instagram.com')) return 'Instagram';
  if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) return 'Facebook';
  if (host.includes('tiktok.com')) return 'TikTok';
  if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube';
  if (host.includes('pinterest.') || host.includes('pin.it')) return 'Pinterest';
  if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com')) return 'X';
  if (host === 't.me' || host.endsWith('.t.me') || host.includes('telegram.me') || host.includes('telegram.org')) return 'Telegram';
  if (host.includes('whatsapp.com') || host === 'wa.me' || host.endsWith('.wa.me')) return 'WhatsApp';
  return null;
}
const cleanUser = s => String(s || '').trim().replace(/^@/, '').replace(/[^A-Za-z0-9_.\-]/g, '');
const LOGIN_ONLY = 'Stories and highlights need login, so they cannot be downloaded here. Only public videos, photos and DPs work.';

// Direct media file link (mp4 / jpg / mp3 ...)
function directMedia(url) {
  const m = url.pathname.match(/\.(mp4|mov|webm|jpg|jpeg|png|webp|gif|mp3|m4a|ogg|wav)$/i);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  const type = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) ? 'image'
    : ['mp3', 'm4a', 'ogg', 'wav'].includes(ext) ? 'audio' : 'video';
  const name = decodeURIComponent(url.pathname.split('/').pop() || 'file');
  return { mediaUrl: url.href, title: name, thumbnail: type === 'image' ? url.href : null, type, kind: 'Direct link' };
}

async function scrapeHtml(link) {
  const r = await safeFetch(link);
  return r.text();
}

// DP (profile photo) from a profile/channel page: og:image is the DP on most platforms
async function resolveDP(pageUrl, platform, label) {
  const html = await scrapeHtml(pageUrl);
  const img = meta(html, 'og:image') || meta(html, 'twitter:image');
  const title = meta(html, 'og:title') || label || (platform + ' DP');
  if (!img || /default|placeholder|static\.whatsapp\.net|static\/.*logo/i.test(img)) {
    throw new Error('DP not found. Check the username/link is public.');
  }
  return { mediaUrl: img, title: title + ' DP', thumbnail: img, type: 'image', kind: 'DP' };
}

// X profile pages are login-walled for scraping; unavatar serves the public DP image
async function xDP(user) {
  if (!user) throw new Error('DP not found. Check the username/link is public.');
  const img = 'https://unavatar.io/x/' + encodeURIComponent(user);
  return { mediaUrl: img, title: '@' + user + ' DP', thumbnail: img, type: 'image', kind: 'DP' };
}

async function resolveTikTok(link) {
  const r = await safeFetch('https://www.tikwm.com/api/?url=' + encodeURIComponent(link));
  const j = await r.json().catch(() => null);
  const d = j && j.data;
  const media = d && (d.hdplay || d.play);
  if (!media) throw new Error('Video not found. Check the link is public.');
  return { mediaUrl: media.startsWith('http') ? media : 'https://www.tikwm.com' + media, title: d.title || 'TikTok video', thumbnail: d.cover || null, type: 'video' };
}

async function resolveYouTube(link) {
  const m = link.match(/(?:shorts\/|watch\?v=|youtu\.be\/|embed\/|live\/)([\w-]{6,})/);
  if (!m) throw new Error('Paste a YouTube video or Shorts link, or a channel link for its DP.');
  const id = m[1];
  const thumbnail = `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
  // InnerTube ANDROID client: returns muxed formats with sound when available
  const r = await safeFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId: id, context: { client: { clientName: 'ANDROID', clientVersion: '19.09.37', androidSdkVersion: 30, hl: 'en', gl: 'US' } } })
  });
  const j = await r.json().catch(() => null);
  const formats = (j && j.streamingData && j.streamingData.formats) || [];
  const best = formats.filter(f => f.url).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (!best) {
    try { return await resolveViaCobalt(link, 'YouTube'); } catch { /* thumbnail below */ }
    // Video blocked, but the thumbnail is public — give that honestly
    return { mediaUrl: thumbnail, title: 'YouTube thumbnail (video blocked right now, try again later)', thumbnail, type: 'image', kind: 'Thumbnail' };
  }
  return { mediaUrl: best.url, title: (j.videoDetails && j.videoDetails.title) || 'YouTube video', thumbnail, type: 'video' };
}

// Cobalt community instances (no-token ones first; verified 2026-12-31 with a real
// public Instagram reel returning a cdninstagram MP4). Instances rotate/go
// auth-gated often, so try several with a short timeout each.
const COBALT_INSTANCES = [
  'https://api.cobalt.liubquanti.click',
  'https://rue-cobalt.xenon.zone',
  'https://cobaltapi.squair.xyz',
  'https://cobaltapi.kittycat.boo',
  'https://lime.clxxped.lol',
  'https://nuko-c.meowing.de',
  'https://api.qwkuns.me',
  'https://cobaltapi.cjs.nz'
];
async function resolveViaCobalt(link, platform) {
  for (const base of COBALT_INSTANCES) {
    try {
      const r = await safeFetch(base + '/', {
        method: 'POST',
        signal: AbortSignal.timeout(9000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link })
      });
      const j = await r.json().catch(() => null);
      if (!j) continue;
      const pick = j.status === 'picker' && Array.isArray(j.picker)
        ? (j.picker.find(p => p.type === 'video') || j.picker[0]) : null;
      const media = j.url || (pick && pick.url);
      if (media && /^https:\/\//.test(media)) {
        const isImg = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(media) || (pick && pick.type === 'photo');
        return {
          mediaUrl: media,
          title: platform + (isImg ? ' photo' : ' video'),
          thumbnail: (pick && pick.thumb) || null,
          type: isImg ? 'image' : 'video'
        };
      }
    } catch { /* try next instance */ }
  }
  throw new Error('cobalt-failed');
}

// Scrape with several user-agents + Instagram embed page; Instagram often
// login-walls datacenter IPs, so this is only the first attempt.
async function resolveInstagram(link) {
  const shortcode = (link.match(/\/(?:reel|reels|p|tv)\/([\w-]+)/) || [])[1];
  const attempts = [
    link,
    ...(shortcode ? [
      `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
      `https://www.instagram.com/p/${shortcode}/embed/`
    ] : [])
  ];
  const uas = [
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    UA
  ];
  try { return await resolveViaCobalt(link, 'Instagram'); } catch { /* scrape below */ }
  for (const u of attempts) {
    for (const ua of uas) {
      try {
        const r = await safeFetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': ua } });
        const html = await r.text();
        const video = meta(html, 'og:video:secure_url') || meta(html, 'og:video:url') || meta(html, 'og:video') ||
          (html.match(/"video_url"\s*:\s*"([^"]+)"/) || [])[1] ||
          (html.match(/https:\\\/\\\/[^"']+?\.mp4[^"']*/) || [])[0];
        if (video) {
          return { mediaUrl: unescapeHtml(video), title: meta(html, 'og:title') || 'Instagram video', thumbnail: meta(html, 'og:image'), type: 'video' };
        }
      } catch { /* next */ }
    }
  }
  throw new Error('Video not found. Only public videos work — private or login-only content will not.');
}

async function resolveByScrape(link, platform) {
  const html = await scrapeHtml(link);
  const video = meta(html, 'og:video:secure_url') || meta(html, 'og:video:url') || meta(html, 'og:video') ||
    (html.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/) || [])[1] ||
    (html.match(/"playable_url"\s*:\s*"([^"]+)"/) || [])[1] ||
    (html.match(/"video_url"\s*:\s*"([^"]+)"/) || [])[1] ||
    (html.match(/https:\/\/video\.twimg\.com\/[^"']+\.mp4[^"']*/) || [])[0] ||
    (html.match(/https:\\\/\\\/[^"']+\.mp4[^"']*/) || [])[0];
  const image = meta(html, 'og:image') || meta(html, 'twitter:image');
  const title = meta(html, 'og:title') || platform + ' video';
  if (video) return { mediaUrl: unescapeHtml(video), title, thumbnail: image, type: 'video' };
  if (image && ['Pinterest', 'X', 'Telegram', 'WhatsApp'].includes(platform)) {
    return { mediaUrl: image, title, thumbnail: image, type: 'image' };
  }
  throw new Error('Video not found. Only public videos work — private or login-only content will not.');
}

// Username (no link) -> DP of that profile/channel on the selected platform
async function resolveUsername(raw, platform) {
  const user = cleanUser(raw);
  if (!user) throw new Error('Paste a link or type a username.');
  switch (platform) {
    case 'Instagram': return resolveDP('https://www.instagram.com/' + user + '/', platform, '@' + user);
    case 'TikTok': return resolveDP('https://www.tiktok.com/@' + user, platform, '@' + user);
    case 'YouTube': return resolveDP('https://www.youtube.com/@' + user, platform, '@' + user);
    case 'X': return xDP(user);
    case 'Telegram': return resolveDP('https://t.me/' + user, platform, '@' + user);
    case 'Facebook': return resolveDP('https://www.facebook.com/' + user, platform, user);
    case 'WhatsApp':
      throw new Error('WhatsApp personal DP cannot be downloaded — WhatsApp keeps it private. Paste a WhatsApp Channel link to download the channel DP.');
    default:
      throw new Error('Select a platform above, then type the username for its DP — or paste any public link.');
  }
}

async function resolveLink(link, hintPlatform) {
  // Username / phone number typed instead of a link
  if (!/^https?:\/\//i.test(link)) {
    if (/^\+?[\d\s\-]{7,}$/.test(link)) {
      throw new Error('WhatsApp personal DP cannot be downloaded — WhatsApp keeps it private. Paste a WhatsApp Channel link to download the channel DP.');
    }
    return { platform: hintPlatform || 'DP', ...(await resolveUsername(link, hintPlatform)) };
  }
  const url = await assertPublicHttps(link);
  const direct = directMedia(url);
  const platform = platformOf(url.hostname);
  if (direct && !platform) return { platform: 'Direct link', ...direct };
  if (!platform) throw new Error('Paste a public Instagram, Facebook, TikTok, YouTube, Pinterest, X, Telegram or WhatsApp Channel link — or a direct mp4/jpg/mp3 link.');
  const p = url.pathname;

  // Stories / highlights / status: login-only everywhere, say so honestly
  if (/\/(stories|story|highlights?|status)(\/|$)/i.test(p) || /instagram\.com\/s\//i.test(link)) {
    throw new Error(LOGIN_ONLY);
  }

  if (platform === 'WhatsApp') {
    if (/\/channel\//i.test(p) || url.hostname.includes('chat.whatsapp.com')) {
      // Channel / group invite page: og:image is the channel/group DP
      return { platform, ...(await resolveDP(link, platform, 'WhatsApp Channel')) };
    }
    throw new Error('WhatsApp personal DP/status cannot be downloaded — WhatsApp keeps it private. Paste a WhatsApp Channel link to download the channel DP.');
  }

  if (platform === 'Telegram') {
    const seg = p.split('/').filter(Boolean);
    if (seg.length >= 2 && /^\d+$/.test(seg[seg.length - 1])) return { platform, ...(await resolveByScrape(link, platform)) }; // post link
    if (seg.length >= 1) return { platform, ...(await resolveDP(link, platform, '@' + seg[seg.length - 1])) }; // channel/user DP
    throw new Error('Paste a Telegram channel link (t.me/name) for its DP, or a post link for its video/photo.');
  }

  if (platform === 'TikTok') {
    if (/^\/@[\w.\-]+\/?$/.test(p)) return { platform, ...(await resolveDP(link, platform, p)) };
    return { platform, ...(await resolveTikTok(link)) };
  }
  if (platform === 'YouTube') {
    if (/^\/(channel\/|c\/|user\/|@)/.test(p)) return { platform, ...(await resolveDP(link, platform, 'YouTube channel')) };
    return { platform, ...(await resolveYouTube(link)) };
  }
  if (platform === 'Instagram') {
    if (/^\/(reel|reels|p|tv)\//.test(p)) return { platform, ...(await resolveInstagram(link)) };
    if (/^\/[\w.\-]+\/?$/.test(p)) return { platform, ...(await resolveDP(link, platform, p)) };
    return { platform, ...(await resolveByScrape(link, platform)) };
  }
  if (platform === 'X') {
    if (/\/status\//.test(p)) { try { return { platform, ...(await resolveByScrape(link, platform)) }; } catch { return { platform, ...(await resolveViaCobalt(link, platform)) }; } }
    if (/^\/[\w\-]+\/?$/.test(p)) return { platform, ...(await xDP(cleanUser(p))) };
    return { platform, ...(await resolveByScrape(link, platform)) };
  }
  if (platform === 'Facebook') {
    if (/\/(videos?|reel|watch|share|photo|posts?)/.test(p) || url.hostname.includes('fb.watch')) {
      try { return { platform, ...(await resolveByScrape(link, platform)) }; }
      catch { return { platform, ...(await resolveViaCobalt(link, platform)) }; }
    }
    return { platform, ...(await resolveDP(link, platform, 'Facebook page')) };
  }
  return { platform, ...(await resolveByScrape(link, platform)) };
}

app.post('/api/find', async (req, res) => {
  try {
    const link = String((req.body && req.body.url) || '').trim();
    const hint = String((req.body && req.body.platform) || '').trim() || null;
    if (!link) return res.status(400).json({ error: 'Paste a link first.' });
    const out = await resolveLink(link, hint);
    await assertPublicHttps(out.mediaUrl);
    if (out.thumbnail) { try { await assertPublicHttps(out.thumbnail); } catch { out.thumbnail = null; } }
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(502).json({ error: e.message || 'Could not find this. Try again.' });
  }
});

// Download proxy so the file saves directly (three-dot / Download button)
const MEDIA_HOSTS = /(cdninstagram\.com|fbcdn\.net|googlevideo\.com|tiktokcdn|tikwm\.com|pinimg\.com|twimg\.com|ytimg\.com|telesco\.pe|telegram\.org|whatsapp\.net|graph\.facebook\.com|unavatar\.io|xenon\.zone|liubquanti\.click|squair\.xyz|kittycat\.boo|clxxped\.lol|meowing\.de|qwkuns\.me|cjs\.nz)$/i;
app.get('/api/download', async (req, res) => {
  try {
    const target = String(req.query.url || '');
    const url = await assertPublicHttps(target);
    if (!MEDIA_HOSTS.test(url.hostname) && !/\.(mp4|mov|webm|jpg|jpeg|png|webp|gif|mp3|m4a|ogg|wav)(\?|$)/i.test(url.pathname)) {
      return res.status(400).send('Bad download link.');
    }
    const name = (String(req.query.name || 'shyro-download').replace(/[^\w\- ]/g, '').slice(0, 60) || 'shyro-download');
    const extM = url.pathname.match(/\.(mp4|mov|webm|jpg|jpeg|png|webp|gif|mp3|m4a|ogg|wav)$/i);
    const ext = extM ? extM[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
    const upstream = await safeFetch(target, { headers: { Referer: 'https://www.instagram.com/' } });
    if (!upstream.ok || !upstream.body) return res.status(502).send('Download failed. Try again.');
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${ext}"`);
    const reader = upstream.body.getReader();
    (async () => {
      for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(Buffer.from(value)); }
      res.end();
    })().catch(() => res.end());
  } catch (e) { res.status(502).send(e.message || 'Download failed.'); }
});

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.listen(PORT, () => console.log('Shyro Download running on port ' + PORT));
