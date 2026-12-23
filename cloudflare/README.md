# Cloudflare Worker relay (recommended — no PC needed)

The Worker `rust-anime.hi423179.workers.dev` relays Anime Slayer API calls from
Cloudflare's edge, which is not blocked by Anime Slayer (unlike Render's
datacenter IP). The local Windows relay is now only a fallback.

## One-time update

1. Open Cloudflare dashboard → Workers & Pages → `rust-anime` → **Edit code**.
2. Delete the current code and paste the full contents of
   `cloudflare/slayer-proxy.js`.
3. Click **Deploy**.
4. Make sure Render → `rust-anime!` → Environment has:
   `RELAY_URL = https://rust-anime.hi423179.workers.dev`
5. Done. The site reads `RELAY_URL` (or `SLAYER_PROXY_URL`) automatically.

## Test

```powershell
curl.exe "https://rust-anime.hi423179.workers.dev/health"
# {"ok":true,"relay":"cloudflare-worker"}

curl.exe "https://rust-anime.hi423179.workers.dev/animes/get-published-animes?json=%7B%22list_type%22%3A%22anime_list%22%2C%22anime_name%22%3A%22Attack%20on%20Titan%22%2C%22limit%22%3A1%7D"
# JSON response from Anime Slayer (not 400/403)

curl.exe "https://rust-anime-53zy.onrender.com/api/player?slug=attack-on-titan&ep=1&real=1&debug=1"
# success:true and base: "https://rust-anime.hi423179.workers.dev/"
```

## Routes supported by the Worker

- `/health` → JSON status.
- `/animes/...`, `/anime/...`, `/google.php`, `/v-qs.php` → forwarded to
  `https://anslayer.com/anime/public/...` with the required
  `Client-Id`, `Client-Secret`, `User-Agent`, `Referer` headers.
- `/?url=<encoded URL>` → optional stream/file proxy with Range support.

Optional security: add a `RELAY_TOKEN` secret to the Worker and set the same
`RELAY_TOKEN` env in Render; requests must then send `x-relay-token` or
`?token=...`. Without it the Worker stays open on its workers.dev URL.
