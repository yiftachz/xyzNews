# Personal News App: Project Spec

Personal-use replacement for Samsung News / Google Discover. One user. English only.
Hosted on GitHub Pages as an installable PWA. No backend, no paid services, no API keys
(apart from the optional GitHub token for the Refresh button, see "Manual refresh").

## Architecture
1. **Fetcher** (`/fetcher`, Node 20, runs in GitHub Actions on an hourly cron
   plus manual `workflow_dispatch`)
   - Reads `sources.yaml`, fetches each source server-side (so no CORS issues).
   - Normalizes items into a common schema, dedupes, applies the credibility gate,
     assigns topics, writes `docs/data/feed.json` and commits it.
   - Commits only if feed.json actually changed.
2. **Web app** (`/docs`, served by GitHub Pages)
   - Vanilla JS with ES modules and no build step. Mobile-first, dark/light by system setting.
   - Service worker + manifest for PWA install and offline shell.
   - Loads `data/feed.json`, ranks locally, stores everything about the user
     in localStorage/IndexedDB. Nothing about the user is ever sent anywhere.

## Item schema
id, title, url, source_id, source_name, published, summary (max 280 chars, plain text),
media_type (article | paper | video | podcast | social), topics[], credibility_tier,
label (e.g. "preprint", "peer-reviewed", "opinion") or null,
image (https URL of a thumbnail from the source's own feed, or null).

## Credibility (a GATE, not a ranking factor)
- Every source in `sources.yaml` has: id, name, type, url/feed, topics[], tier (1-4).
  1 = highly reliable, 2 = reliable, 3 = mixed/use with care, 4 = unreliable.
- The fetcher DROPS items from sources below the minimum tier (default: only tiers 1-2).
  The threshold is a field in `sources.yaml`. The user can edit the file to change it.
- Tiers are seeded from general public knowledge of source reliability (e.g. Wikipedia's
  perennial sources list, Media Bias/Fact Check). Add a `tier_note` per source with a
  short justification, and flag in the README that the user should review the list.
- Papers: arXiv items get label "preprint (not peer-reviewed)". PubMed items are
  label "peer-reviewed" only when the journal is indexed. OpenAlex items likewise.
- Opinion/editorial pieces are labelled "opinion" when the feed or URL path shows it.
- Within the app, the user can block a source (stored locally, hides it for good).

## Personalization (client-side)
- Onboarding: multi-select media types and areas of interest. The set of media types
  and topics is derived from the data (sources.yaml / feed.json), not hard-coded, because
  the choices will change over time. The same screen is reachable anytime from Settings,
  where choices can be added/removed.
- Preference model: a weight per topic and per source, plus lightweight keyword weights
  from titles. Thumbs up raises, thumbs down lowers, with slow decay over time.
- Thumbs down opens a one-tap reason: "Not interested in this topic" / "Don't trust this source"
  / "Already seen it". Each updates a different part of the model:
  topic weight / source block or penalty / nothing except hiding the item.
- Exploration: a slider in Settings (default 25%, range 0-50%). That share of the feed
  comes from topics and sources the user has low or no history with, using
  Thompson sampling or epsilon-greedy over topics. Exploratory items carry a visible
  "Explore" badge. The credibility gate still applies to them.
- Diversity re-rank so no more than 2 consecutive items share a topic or source.
- Freshness decay: older items rank lower.

## Manual refresh
- A Refresh button in the feed header. Behavior:
  1. If a GitHub token is saved in Settings (fine-grained PAT, single repo, Actions
     read/write only, stored in localStorage only, never logged or exported):
     trigger the fetch workflow via the GitHub REST API (workflow_dispatch), then poll
     the workflow run status every ~15s (timeout 5 min) and reload feed.json with
     cache-busting when it completes (allow ~1 extra minute for Pages to publish).
     Show clear states: Updating / Done / Failed.
  2. If no token: just reload feed.json with cache-busting and say so.
- The token field in Settings has a short explanation of exactly what permission to
  grant and how to revoke it. The token must be excluded from preference export.
- Seen items are tracked locally and hidden from the main feed. When the unseen pool
  runs out, show an "All caught up" card at the end with two actions:
  "Show lower-ranked items" and "Refresh".

## UX rules
- Tapping an item opens the original URL in a new browser tab (`target=_blank`,
  `rel=noopener`). No in-app reader, no proxying, no stripping. This ensures sources get their view.
- Each card: title, source name, time ago, media-type icon, label chip, thumbs up / thumbs down.
- Settings: interests, media types, exploration slider, blocked sources, GitHub token,
  reset learning, export/import preferences as a JSON file (for backup or moving devices;
  the token is never included).

## Conventions
- Keep dependencies minimal. Fetcher may use `rss-parser` and `js-yaml`; nothing else unless justified.
- Every phase must end with something runnable and a short README update.
- Fetcher must tolerate individual source failures (log and continue).
- No tracking, analytics or external fonts/CDNs in the web app.
- Write tests only for the pure logic (ranking, dedupe, tier gate).
- Scope notes: no native Android project, no widget, no push notifications.
  Facebook is out of scope (no API for public posts; scraping is unreliable and against terms).
