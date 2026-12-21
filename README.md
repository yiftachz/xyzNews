# xyzNews

A personal news feed: a GitHub Action fetches ~95 credible sources (news sites, papers, videos,
podcasts, Hacker News and a few Bluesky accounts) every hour and publishes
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
- **Phase 3 (done):** thumbnails, opinion labels, a details panel per story (reliability tier, label,
  "why am I seeing this?"), block/unblock any source in Settings, `npm run check-sources` plus a weekly
  source check, a review list of uncertain tiers (below).
- **Phase 4 (done):** papers from arXiv, PubMed and OpenAlex with preprint / peer-reviewed labels,
  Hacker News stories above a score threshold, Bluesky accounts (AP, Reuters, ProPublica).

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
- **Pictures** come from the story's own feed and load straight from the publisher's server, like any
  image on a web page: the publisher can see your IP address when your phone loads them (no cookies, no
  referrer). Turn them off in Settings → *Show images* if you prefer.
- **ⓘ Details** under a story shows *why you're seeing it* (matches your topics, Explore, a source you
  liked, popular on Hacker News), the source's **reliability tier** with its justification, what the label
  means, and its topics.
- **Labels:** *opinion* (from the URL path, feed category or an "Opinion:" title), *preprint (not
  peer-reviewed)* for arXiv and preprints, *peer-reviewed* for papers in journals indexed by MEDLINE
  (PubMed) or in curated journal lists (OpenAlex).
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
  slider, pictures on/off, sources (all of them with their tiers; block or unblock any), GitHub token, export/import, reset learning, clear seen history.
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

To add a source: copy an existing entry, give it a unique `id`, a `type` (`article`, `paper`,
`video`, `podcast` or `social`), one or more `topics` (areas or sub-topics, must exist under
`topics:`), a `tier`, and say how to fetch it with `fetcher:` (default `rss`):

| fetcher | needs | notes |
|---|---|---|
| `rss` | `url` | any RSS/Atom feed. YouTube: `https://www.youtube.com/feeds/videos.xml?channel_id=<ID>`. Mastodon: `https://<server>/@<user>.rss` |
| `arxiv` | `query` | arXiv API `search_query`, e.g. `cat:cs.AI OR cat:cs.LG`. Calls are spaced 3 s apart as arXiv asks |
| `pubmed` | `query` | PubMed search; the last 7 days are added. "peer-reviewed" only if the journal is currently indexed for MEDLINE (checked in the NLM Catalog); preprints get the preprint label |
| `openalex` | `query` | an OpenAlex filter such as `primary_location.source.issn:1758-678X\|2398-9629`. Open text searches return a lot of noise, so the list names journals |
| `hackernews` | `min_points` | stories from the last 2 days with at least that score (default 150) |
| `bluesky` | `handle` | public posts of one account, no login. Short links are resolved to the real article |

Optional per source: `max` (items per fetch) and `every_hours` (fetch only every N hours; the paper
sources use 3–6 to stay well inside the free APIs' limits; pushes and manual runs fetch everything).

New media types and topics show up in onboarding and Settings by themselves, marked **new**.

**OpenAlex key (optional).** OpenAlex works without a key, but keyless requests share a small daily
budget with everyone on the same GitHub server. If the OpenAlex sources start failing, create a free key
at openalex.org (Settings → API), then in this repo go to *Settings → Secrets and variables → Actions →
New repository secret*, name it `OPENALEX_API_KEY`. The workflow passes it to the fetcher; it is never
written to the feed.

Topics: 12 areas (World news, Politics, Technology, Science, Health, Business & economics,
Israel & Middle East, Culture, Sports, Environment, Education, Food & travel), most with sub-topics
(e.g. Technology → AI, Cybersecurity, Gadgets & apps). Each item gets its source's topics, plus any
topic whose `topic_keywords` appear in the title or summary, plus the area of every sub-topic (a BBC
World story mentioning Gaza gets *Gaza & West Bank* and therefore *Israel & Middle East*). Add or rename
topics under `topics:` in `sources.yaml`; the app picks them up from the data automatically.

Feed limits (in `settings`): last 7 days, at most 2000 items, at most 40 per source.

### Tiers worth a second look

These were the least clear-cut calls. All are currently allowed (tier 1–2); move any to 3 to drop it.

| source | tier | why it's uncertain |
|---|---|---|
| Haaretz | 2 | generally reliable reporting, strongly left-leaning opinion section (opinion pieces get the label) |
| Jerusalem Post | 2 | mixed record on Wikipedia RSP; reliable for Israeli domestic news, more caution on contested claims |
| Ynetnews | 2 | Yedioth's English site; fast, sometimes thin sourcing |
| Times of Israel | 2 | well regarded for news; its site also hosts unedited reader blogs. Currently blocked anyway, see below |
| Al Jazeera English | 2 | RSP "generally reliable" for news, with caution on Israel/Gulf topics given Qatari state funding |
| Al-Monitor | 2 | specialist Middle East outlet, good reputation, less independent assessment |
| Politico | 2 | reliable, but leans toward insider and horse-race coverage |
| The Record | 2 | cybersecurity news run by Recorded Future, a security company |
| The Conversation | 2 | written by academics and edited, but not peer-reviewed and often opinion-like |
| Sky Sports | 2 | reliable for results, transfer rumours less so |
| Space.com | 2 | accurate but commercially driven, sometimes thin |
| Hacker News | 2 | a community vote, not an outlet; what it links to varies a lot |
| arXiv | 2 | moderated but not peer-reviewed (every item is labelled as such) |

### Known source issues

- **Times of Israel** blocks automated requests (HTTP 403) from scripts, so it currently yields nothing.
  It is kept in the list in case that changes; the fetcher logs it and carries on.
- **Al Jazeera** fails from the development machine (TLS error, the local network blocks it) but works
  from GitHub's servers.
- **ESPN** works locally but returns something unparsable to GitHub's servers ("Unable to parse XML").
  BBC Sport, Sky Sports and the Guardian cover sports meanwhile.
- **Nature**'s old feed address (`nature.com/nature.rss`) now redirects to a cookie check; the source uses
  `feeds.nature.com/nature/rss/current` instead.
- **Science (AAAS)** news items carry no dates in their feed; they are stamped with the time the
  fetcher first saw them.

## Checking sources

```powershell
npm run check-sources
```

Fetches every source in `sources.yaml` (also ones the tier gate skips) and prints a table: **DEAD**
(error), **EMPTY** (no items), **STALE** (nothing new for 14 days) or OK, with item count, newest item and
how many have pictures. Add ids to check only those, e.g. `npm run check-sources -- nature bbc-world`.
The *Check sources* workflow runs it every Monday and puts the table on the run's summary page (Actions
tab → Check sources → latest run).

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
fetcher/lib/              config, normalise, dedupe, gate, build (pure logic)
fetcher/lib/fetchers.js   one fetcher per kind: rss, arxiv, pubmed, openalex, hackernews, bluesky
test/                     unit tests (node --test)
docs/                     the web app served by GitHub Pages (no build step)
docs/js/rank.js           ranking, learning model, exploration, diversity (pure, tested)
docs/js/refresh.js        token-powered Refresh via the GitHub REST API
docs/js/store.js          localStorage, export/import
docs/data/feed.json       generated by the Action
.github/workflows/fetch.yml  hourly + manual fetch, commit, deploy
.github/workflows/check-sources.yml  weekly source health report
scripts/                  local dev server, icon generator, check-sources
```

## Notes

- GitHub disables scheduled workflows in a repo with no activity for 60 days. The Action's own
  commits normally count, but if the feed stops updating, check the Actions tab and re-enable it.
- The workflow uses Node 24 (Node 20 reached end-of-life in April 2026); the code runs on Node 20+.
- **Bluesky / Mastodon:** Bluesky accounts are read through Bluesky's public API without logging in.
  Mastodon accounts work as plain RSS (`https://<server>/@<user>.rss`), but few news organisations post
  there actively, so none are included. X/Twitter has no free read access and is not supported.
- Facebook is out of scope: there is no API for reading public posts and scraping is unreliable and
  against its terms.
