# xyzNews

A personal news feed: a GitHub Action fetches ~80 credible sources every hour and publishes
`docs/data/feed.json`; a small installable web app (PWA) on GitHub Pages shows it, filtered by what
you pick and ranked by what you like. Everything about you (choices, thumbs, history) stays in your
browser's localStorage.

Live app (after setup): **https://yiftachz.github.io/xyzNews/**

The full spec is in [CLAUDE.md](CLAUDE.md).

## Status

- **Phase 1 (done):** sources list, fetcher (dedupe + credibility gate), onboarding, feed, Settings,
  hourly Action, Pages deploy, installable PWA.
- **Phase 2 (done):** 12 topic areas with sub-topics, thumbs up/down learning, ranking with freshness
  decay and diversity, exploration slider, seen tracking + "All caught up", token-powered Refresh,
  export/import, reset learning.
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

- **Tap a story** to open the original in a new tab (sources get their visit; no in-app reader).
- **👍 More like this** raises that story's topics, source and title keywords in your local model.
- **👎 Less like this** asks one question, and each answer does something different:
  - *Not interested in this topic*: lowers the story's topics.
  - *Don't trust this source*: blocks the source (hidden for good; unblock in Settings).
  - *Already seen it*: just hides the story.
  Every thumbs action has an **Undo**.
- **Explore** badge: a share of the feed (25% by default, 0–50% in Settings) comes from topics outside
  your choices, picked by Thompson sampling: topics you've never rated get tried, topics you thumb
  down fade out, topics you like come back more. The credibility gate applies to these too.
- **Ranking:** newer stories first (freshness halves every 24 hours), boosted or damped by what you've
  liked. No more than 2 stories in a row share a source or topic (best effort near the end of the list).
  Learned weights slowly fade (half-life 30 days) so old likes don't dominate forever.
- **Seen stories are hidden:** a story counts as seen once it has been at least 60% on screen for a
  second, or when you open or rate it. It disappears the next time the feed loads. When you've seen
  everything, an **All caught up** card offers *Show lower-ranked items* (stories outside your topics,
  then ones you've seen) and *Refresh*.
- **Settings** (gear icon): media types, topics (whole areas or just their sub-topics), exploration
  slider, blocked sources, GitHub token, export/import, reset learning, clear seen history.
  New topics or media types that appear in the data are marked **new**, and the feed shows a banner.
- **Refresh** (circular arrow): see below.

## Refresh on demand (optional GitHub token)

Without a token, Refresh just reloads the latest published feed (the hourly one) and tells you so.
With a token, Refresh starts the fetch workflow right away, shows **Updating** while it runs (checking
every 15 s, giving up after 5 minutes), then loads the new feed and says **Done** (or **Failed**, with
the reason). It takes about 1–2 minutes.

Create a token that can do nothing except start this repo's workflow:

1. Open https://github.com/settings/personal-access-tokens/new (Fine-grained token).
2. **Token name:** `xyzNews refresh`. **Expiration:** your choice (90 days is a good balance).
3. **Repository access:** *Only select repositories* → **xyzNews**.
4. **Permissions → Repository permissions → Actions:** *Read and write*. Leave everything else at
   *No access* (GitHub adds *Metadata: Read-only* automatically; that's required and harmless).
5. **Generate token**, copy it, and in the app go to **Settings → Refresh on demand**, paste it,
   **Save**, then **Test token**.

The token is stored only in that browser's localStorage, sent only to `api.github.com`, never logged,
and never included in exports. Each device needs its own paste. To revoke it, delete it at
https://github.com/settings/personal-access-tokens (and tap **Remove token** in the app).

Worst case if someone got the token: they could start, cancel or delete runs of this repo's workflow
and read its run logs. They could not change any files or touch any other repo (the code is public
anyway).

## Backup and moving devices

**Settings → Backup & reset → Export** downloads a JSON file with your choices, learned weights and
seen history (never the token). **Import** on another device restores it. **Reset learning** forgets
all thumbs feedback but keeps your topics and blocked sources.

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
(`article`, `video` or `podcast`), one or more `topics` (areas or sub-topics, must exist under
`topics:`) and a `tier`.
YouTube channels have a feed at `https://www.youtube.com/feeds/videos.xml?channel_id=<CHANNEL_ID>`.

Topics: 12 areas (World news, Politics, Technology, Science, Health, Business & economics,
Israel & Middle East, Culture, Sports, Environment, Education, Food & travel), most with sub-topics
(e.g. Technology → AI, Cybersecurity, Gadgets & apps). Each item gets its source's topics, plus any
topic whose `topic_keywords` appear in the title or summary, plus the area of every sub-topic (a BBC
World story mentioning Gaza gets *Gaza & West Bank* and therefore *Israel & Middle East*). Add or rename
topics under `topics:` in `sources.yaml`; the app picks them up from the data automatically.

Feed limits (in `settings`): last 7 days, at most 1500 items, at most 40 per source.

### Known source issues

- **Times of Israel** blocks automated requests (HTTP 403) from scripts, so it currently yields nothing.
  It is kept in the list in case that changes; the fetcher logs it and carries on.
- **Al Jazeera** fails from the development machine (TLS error, the local network blocks it) but works
  from GitHub's servers.
- **ESPN** works locally but returns something unparsable to GitHub's servers ("Unable to parse XML").
  BBC Sport, Sky Sports and the Guardian cover sports meanwhile.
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

Then open http://localhost:8080. `npm test` runs the unit tests (ranking, exploration, diversity,
learning, dedupe, tier gate, normalisation).
`npm run icons` regenerates the app icons.

## Project layout

```
sources.yaml              sources, tiers, topics, gate settings
fetcher/index.js          entry point: fetch → normalise → dedupe → gate → write feed.json
fetcher/lib/              config, RSS fetching, normalise, dedupe, gate, build (pure logic)
test/                     unit tests (node --test)
docs/                     the web app served by GitHub Pages (no build step)
docs/js/rank.js           ranking, learning model, exploration, diversity (pure, tested)
docs/js/refresh.js        token-powered Refresh via the GitHub REST API
docs/js/store.js          localStorage, export/import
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
