# Arabic playback relay (Anime Slayer)

The site streams Arabic **hardsubbed** episodes from Anime Slayer. Anime
Slayer's Cloudflare rules reject requests coming from datacenters, so Render
always gets `403`. A tiny relay that runs on a home connection forwards the
three API calls the player needs and publishes its public tunnel URL to the
site.

```
browser → rust-anime-53zy.onrender.com/api/player
              │  (server-side)
              ▼
        relay URL from `app_settings` table
              │
              ▼
   https://<random>.trycloudflare.com  →  Cloudflare quick tunnel
              │
              ▼
       127.0.0.1:8787 (this computer)  →  https://anslayer.com/anime/public/…
```

The video itself (`s5.anslayer.com/.../h.mp4?token=…`) is fetched directly by
the viewer's browser, not through the relay, so bandwidth stays local to the
viewer.

## Keep it running

* `start-slayer-relay.bat` — starts the relay and its tunnel in a console.
* `run-slayer-relay.vbs` — same thing, hidden. A shortcut to this file lives in
  `shell:startup`, so the relay starts when you log in.
* Runtime binaries and logs: `%LOCALAPPDATA%\slayer-relay\`
  (`node.exe`, `cloudflared.exe`, `relay.log`).

If the computer is off, the site falls back to the TMDB/IMDb players, which are
correct but only have English (or no) subtitles.

## Automatic new episodes

While the relay runs, it also keeps the catalogue fresh, so no manual sync is
needed. Every 30 minutes it runs two incremental passes:

1. `scripts/sync-slayer.mjs --latest --add-new` reads Anime Slayer's
   "latest updates" feed. It imports new episodes for every show it recognises,
   **including shows that were never added to `animeSlayerMap.json`**, and adds a
   genuinely new still-airing show to the catalogue (Arabic synopsis from Anime
   Slayer, AniList cover, and its episodes).
2. `--ongoing` walks every mapped series whose status is `مستمر`, so a busy
   update feed (only the newest 25 rows are exposed) cannot hide episodes.

Both passes only insert episode rows the database is missing, so they are safe
to repeat. Options:

* `--no-sync` on the relay disables both passes.
* `SLAYER_SYNC_INTERVAL_MS` changes the interval (default `1800000`).
* Run a pass by hand with
  `node scripts/sync-slayer.mjs --latest --add-new --apply`.

New entries use an AniList cover on purpose: Anime Slayer's image host also
rejects Render's datacenter IP, so a Slayer-hosted poster would not load.

## How the site finds the relay

Preferred: deploy `cloudflare/slayer-proxy.js` and set Render's `RELAY_URL`
(or `SLAYER_PROXY_URL`) to the Worker URL. See `cloudflare/README.md`.

Fallback: on startup (and every 10 minutes) the local relay POSTs its tunnel
URL to `/api/admin/relay?key=…`. The player reads
`app_settings.slayer_relay_url` and caches it for a minute, so a new tunnel URL
takes effect without a redeploy. If the env Worker fails, the player falls back
to this tunnel and then to direct Anime Slayer.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Player shows an English embed | `%LOCALAPPDATA%\slayer-relay\relay.log`; is `node.exe` running? |
| `403` in the player logs | The relay is up but the tunnel URL is stale — restart the relay; it republishes. |
| `429` in the relay log | Anime Slayer rate-limited this IP. Wait a few minutes; don't run audits in parallel with playback. |
| Tunnel URL changed | Nothing to do: the relay publishes it on startup. |
