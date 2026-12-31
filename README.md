# Shyro Download — Free Reel Downloader

**Live website: https://shyro-download.onrender.com/**

Free online reel downloader to download Instagram reels, Facebook videos,
YouTube Shorts and TikTok videos. Simple reel / Shorts / DP downloader. Paste a public link from Instagram,
Facebook, TikTok, YouTube, Pinterest, X, Telegram or a WhatsApp Channel, press
Download, and it is found and shown in a preview player. Save it with the
Download button or the player's three-dot menu. A thumbnail download button
appears when a thumbnail is available.

- DP: paste a profile/channel link, or select a platform and type a username
  (Instagram, TikTok, YouTube, X, Facebook, Telegram, WhatsApp Channel).
- Direct mp4/jpg/mp3 links also work.
- Stories, highlights and WhatsApp personal DP/status cannot be downloaded
  (login-only / private) — the site says so honestly.

Free, no login, no watermark. Only public content works.

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

## Publish free on Render (like zishu-download.onrender.com)

1. Create a GitHub account (if you don't have one) at https://github.com
2. Create a new repository, e.g. `shyro-download` (Public).
3. Upload all files from this folder to that repository
   (GitHub → Add file → Upload files → drag everything → Commit).
4. Go to https://render.com and sign up / log in with GitHub.
5. Render Dashboard → **New +** → **Web Service** → connect the
   `shyro-download` repository.
6. Settings:
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
7. Click **Create Web Service**. After 1–2 minutes your site is live at
   `https://shyro-download.onrender.com` (name may vary if taken).

Note: Render free sites sleep after ~15 minutes without visitors, so the
first open after that can take ~30–60 seconds. After that it is fast.

## Make it findable on Google

1. In Google Search Console (https://search.google.com/search-console),
   add your Render URL as a property and verify it.
2. Submit the URL for indexing. It usually appears in Google search for
   "Shyro Download" within a few days. A custom domain helps ranking.

## Notes

- Only download your own content or content you have permission to use.
- Not affiliated with Instagram, Facebook, TikTok, YouTube, Pinterest, X, Telegram or WhatsApp.
- Platform blocking can change; if a platform stops working, the resolver
  in `server.js` may need an update.
