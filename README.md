# xyzNews

A personal news feed: a GitHub Action fetches ~50 credible sources every hour and publishes
`docs/data/feed.json`; a small installable web app (PWA) on GitHub Pages shows it, filtered by what
you pick. Everything about you (your choices) stays in your browser's localStorage.

Live app (after setup): **https://yiftachz.github.io/xyzNews/**

The full spec is in [CLAUDE.md](CLAUDE.md).

## Status

- **Phase 1 (done):** sources list, fetcher (dedupe + credibility gate), onboarding, feed, Settings,
  hourly Action, Pages deploy, installable PWA.
- Phase 2: thumbs up/down learning, ranking, exploration, seen items, token-powered Refresh.
- Phase 3: blocked sources, labels, "why am I seeing this", `check-sources`.
- Phase 4: arXiv / PubMed / OpenAlex, Hacker News.

## One-time setup

You need git and a GitHub account (`yiftachz`). Node 20+ is only needed to run things locally.

### 1. Create the repo and push

1. Go to https://github.com/new, name it **xyzNews**, make it **Public** (GitHub Pages is free only
   for public repos), and do **not** add a README/licence/.gitignore (this folder has them).
2. In this project folder, run:

   ```powershell
   git init -b main
   git add .
   git commit -m "Phase 1: working feed"
   git remote add origin https://github.com/yiftachz/xyzNews.git
   git push -u origin main
   ```

   The first push may open a browser window to sign in to GitHub.

### 2. Enable GitHub Pages (deployed by the Action)

1. Open https://github.com/yiftachz/xyzNews/settings/pages
2. Under **Build and deployment → Source**, choose **GitHub Actions**. (Not "Deploy from a branch".)

### 3. Run the Action once

1. Open https://github.com/yiftachz/xyzNews/actions
2. If GitHub asks, click **"I understand my workflows, go ahead and enable them"**.
3. Click **Fetch feed and deploy** → **Run workflow** → **Run workflow**.
4. Wait for both jobs (`fetch`, `deploy`) to go green (about 1–2 minutes).
   The push in step 1 may already have started a run; that's fine.
5. Open https://yiftachz.github.io/xyzNews/ (the first deploy can take another minute to appear).

From then on it runs every hour by itself (GitHub's cron can be late by 5–30 minutes at busy times),
commits `feed.json` only when it changed, and redeploys the site.

### 4. Install on your Android phone

1. On the phone, open **Chrome** and go to https://yiftachz.github.io/xyzNews/
2. Pick your media types and topics, tap **Start reading**.
3. Tap the **⋮** menu → **Add to Home screen** (or **Install app**) → **Install**.
4. Launch it from the home-screen icon. It opens full-screen, and the last feed it loaded works offline.

## Using the app

- **Tap a story** to open the original article in a new tab (sources get their visit; no in-app reader).
- **Settings** (gear icon): change media types and topics any time. New topics or media types that
  appear in the data are marked **new** there, and a banner on the feed tells you about them.
- **Refresh** (circular arrow): reloads the latest *published* feed. In Phase 2 it will also be able to
  trigger a fresh fetch if you save a GitHub token.

## Sources and credibility

Sources live in [`sources.yaml`](sources.yaml). Each has a **tier** (1 = highly reliable, 2 = reliable,
3 = mixed, 4 = unreliable) and a `tier_note` explaining why. The fetcher **drops** everything from
sources with a tier number above `settings.max_tier` (default `2`, i.e. tiers 1–2 only). Credibility is a
gate, never a ranking boost.

> **Please review the tiers yourself.** They were seeded from general public knowledge (Wikipedia's
> "Reliable sources/Perennial sources" list, Media Bias/Fact Check) and are judgement calls. Edit
> `tier`, `tier_note` or `max_tier`, commit, and the next run applies it (old items from a source that
> no longer passes are removed too).

To add a source: copy an existing entry, give it a unique `id`, a feed `url`, `type`
(`article`, `video` or `podcast`), one or more `topics` (must exist under `topics:`) and a `tier`.
YouTube channels have a feed at `https://www.youtube.com/feeds/videos.xml?channel_id=<CHANNEL_ID>`.

Topics: each item gets its source's topics, plus any topic whose `topic_keywords` appear in the title
or summary (e.g. a BBC World story mentioning Gaza also gets *Israel & Middle East*).

Feed limits (in `settings`): last 7 days, at most 1500 items, at most 100 per source.

### Known source issues

- **Times of Israel** blocks automated requests (HTTP 403) from scripts, so it currently yields nothing.
  It is kept in the list in case that changes; the fetcher logs it and carries on.
- **Al Jazeera** failed from the development machine with a TLS certificate error, which usually means
  the local network blocks or redirects the site. It is expected to work from GitHub's servers; check the
  Action log (`[fail] aljazeera`) after the first run.
- **Science (AAAS)** news items carry no dates in their feed; they are stamped with the time the
  fetcher first saw them.

## Running locally (optional)

```powershell
npm install
```

```powershell
npm run fetch
```

```powershell
npm run serve
```

Then open http://localhost:8080. `npm test` runs the unit tests (dedupe, tier gate, normalisation).
`npm run icons` regenerates the app icons.

## Project layout

```
sources.yaml              sources, tiers, topics, gate settings
fetcher/index.js          entry point: fetch → normalise → dedupe → gate → write feed.json
fetcher/lib/              config, RSS fetching, normalise, dedupe, gate, build (pure logic)
test/                     unit tests (node --test)
docs/                     the web app served by GitHub Pages (no build step)
docs/data/feed.json       generated by the Action
.github/workflows/fetch.yml  hourly + manual fetch, commit, deploy
scripts/                  local dev server, icon generator
```

## Notes

- GitHub disables scheduled workflows in a repo with no activity for 60 days. The Action's own
  commits normally count, but if the feed stops updating, check the Actions tab and re-enable it.
- The workflow uses Node 24 (Node 20 reached end-of-life in April 2026); the code runs on Node 20+.
- Facebook is out of scope: there is no API for reading public posts and scraping is unreliable and
  against its terms.
