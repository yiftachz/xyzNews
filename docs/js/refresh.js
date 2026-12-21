// Manual refresh via the GitHub REST API: trigger the fetch workflow, wait for it, then reload.
// The token is only ever sent to api.github.com, in the Authorization header. Never logged.

const API = 'https://api.github.com';
const WORKFLOW = 'fetch.yml';
const FALLBACK_REPO = { owner: 'yiftachz', repo: 'xyzNews' }; // used when running on localhost
export const POLL_MS = 15000;
export const RUN_TIMEOUT_MS = 5 * 60000;
export const PAGES_GRACE_MS = 60000;

// https://<owner>.github.io/<repo>/  ->  { owner, repo }
export function repoFromLocation(loc) {
  const m = /^([a-z0-9-]+)\.github\.io$/i.exec(loc.hostname);
  const repo = loc.pathname.split('/').filter(Boolean)[0];
  return m && repo ? { owner: m[1], repo } : FALLBACK_REPO;
}

function explain(status) {
  if (status === 401) return 'GitHub rejected the token (expired or mistyped). Create a new one in Settings.';
  if (status === 403) return 'The token lacks permission. It needs "Actions: Read and write" on this repository.';
  if (status === 404) return 'Workflow or repository not found, or the token is not allowed to see this repository.';
  if (status === 422) return 'GitHub refused to start the workflow (is it enabled in the Actions tab?).';
  return `GitHub API error ${status}.`;
}

async function gh(path, token, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(explain(res.status));
  return res.status === 204 ? null : res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function latestRunId(repo, token) {
  const data = await gh(`/repos/${repo.owner}/${repo.repo}/actions/workflows/${WORKFLOW}/runs?per_page=1`, token);
  return data.workflow_runs[0]?.id || 0;
}

// Checks the token can see the workflow (Actions: read). Resolves or throws a readable error.
export async function testToken(token, loc = location) {
  const repo = repoFromLocation(loc);
  await gh(`/repos/${repo.owner}/${repo.repo}/actions/workflows/${WORKFLOW}`, token);
  return repo;
}

// onState(phase, detail): phase is 'updating' | 'done' | 'failed'.
// reload(): fetches feed.json with cache-busting and returns its generated_at.
export async function refreshWithToken({ token, reload, previousGeneratedAt, onState, loc = location }) {
  const repo = repoFromLocation(loc);
  const started = Date.now();
  const elapsed = () => {
    const s = Math.round((Date.now() - started) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  onState('updating', 'Starting the fetch on GitHub…');
  const before = await latestRunId(repo, token);
  await gh(`/repos/${repo.owner}/${repo.repo}/actions/workflows/${WORKFLOW}/dispatches`, token, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main' }),
  });

  // Poll for the run we just started (the first run with a higher id), then for its completion.
  let run = null;
  await sleep(5000);
  while (true) {
    if (Date.now() - started > RUN_TIMEOUT_MS) throw new Error('Timed out after 5 minutes. The run may still finish; try Refresh again later.');
    const data = await gh(`/repos/${repo.owner}/${repo.repo}/actions/workflows/${WORKFLOW}/runs?per_page=5&event=workflow_dispatch`, token);
    run = data.workflow_runs.find((r) => r.id > before) || null;
    if (run?.status === 'completed') break;
    onState('updating', run ? `Fetching sources… ${elapsed()}` : `Waiting for GitHub to start the run… ${elapsed()}`);
    await sleep(POLL_MS);
  }
  if (run.conclusion !== 'success') throw new Error(`The fetch run ended with "${run.conclusion}". See the Actions tab on GitHub.`);

  // The run includes the Pages deploy; allow up to ~1 minute for the new file to be served.
  const deadline = Date.now() + PAGES_GRACE_MS;
  while (true) {
    onState('updating', `Loading the new feed… ${elapsed()}`);
    const generatedAt = await reload();
    if (generatedAt !== previousGeneratedAt) return { changed: true };
    if (Date.now() > deadline) return { changed: false };
    await sleep(POLL_MS);
  }
}
