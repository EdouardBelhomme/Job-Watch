# Operations

## Daily workflow

`.github/workflows/daily.yml` runs once a day and on demand (`workflow_dispatch`).

```mermaid
sequenceDiagram
    participant Scheduler as GitHub scheduler
    participant Runner as Actions runner
    participant APIs as Job APIs
    participant Gemini
    participant Gmail
    participant Repo as Repository

    Scheduler->>Runner: cron 06:55 UTC, often delayed
    Runner->>Runner: npm ci, then npm test (safeguards)
    Runner->>APIs: collect jobs
    Runner->>Gemini: rate and summarize new jobs
    Runner->>Gmail: send the digest
    Gmail-->>Runner: accepted
    Runner->>Runner: update data/seen.json, write mail_sent=true
    Runner->>Repo: commit and push data/seen.json
```

- The tests run first: a broken safeguard (France Travail jobs reaching the AI, call budget)
  stops the run before any call.
- The commit step only runs when `src/run.ts` wrote `mail_sent=true` to `GITHUB_OUTPUT`, which
  happens after a successful sending. A failed sending fails the run and leaves `seen.json`
  untouched, so the same jobs are offered again the next day.
- No mail is sent when no job is new and no source failed.
- A concurrency group prevents two runs from competing for `seen.json`; the run stops after
  20 minutes.

`.github/workflows/ci.yml` runs the type check, the comment rules, the formatting check and the
tests on every push to `main` (except the daily `seen.json` commits) and on pull requests.

## Secrets

Create them under Settings → Secrets and variables → Actions:

| Secret                                                     | Needed for                                  |
| ---------------------------------------------------------- | ------------------------------------------- |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `MAIL_TO`              | sending the mail                            |
| `GEMINI_API_KEY`                                           | AI ratings; without it, keyword scores only |
| `FRANCE_TRAVAIL_CLIENT_ID`, `FRANCE_TRAVAIL_CLIENT_SECRET` | France Travail, once access is granted      |

- **Gmail:** an app password requires 2-step verification on the account. Google shows it in
  groups of four letters; spaces are removed before use.
- **Gemini:** create the key in Google AI Studio on the free tier. Do not enable billing, even
  when AI Studio suggests prepaid credits: the project is meant to cost nothing.

## Schedule

The workflow is scheduled at 06:55 UTC, but GitHub starts scheduled workflows when it has
capacity: in November 2026 the mail arrived between 15:00 and 20:00 Paris time. For a reliable
time, an external scheduler (any HTTP cron service) can call the `workflow_dispatch` API at the
wanted time:

```sh
curl -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/OWNER/REPO/actions/workflows/daily.yml/dispatches \
  -d '{"ref":"main"}'
```

Use a fine-grained token limited to this repository with the "Actions: read and write"
permission, and keep it in the scheduler's secret storage. With an external scheduler, remove
the `schedule` trigger from the workflow: a run checks out the commit of the moment it was
triggered, so a second run triggered before the first one pushed its history would resend the
same jobs. Two runs a few hours apart are harmless, since the second finds the history updated.

A private repository gets 2,000 free Actions minutes a month on the Free plan; a daily run takes
a few minutes.

## Quotas and costs

- The Gemini models with 20 requests a day are shared between the daily run and manual runs:
  a `--dry-run` with a key calls the AI too. Prefer running heavy tests after the daily mail, and
  expect the most capable models to be unavailable afterwards. Quotas reset around midnight
  Pacific time.
- Long look-back runs (`--lookback-days=N`) rate many jobs and may leave some unrated when the
  budgets are reached: those keep their keyword score.

## Troubleshooting

**`git push` is rejected, or the local `seen.json` is behind.** The daily run commits
`data/seen.json` to `main` every day. Run `git pull --rebase` before pushing, and before any local
run that sends a mail; otherwise the local history misses the jobs sent today and resends them.

**A merge conflict on `data/seen.json`.** Keep both sides: every entry is a hash with the day it
was first sent, so the union of both files is correct. The next run purges entries older than
90 days.

**No mail arrived.** Check the run in the Actions tab. "No new job kept" means nothing new
matched; "Mail not sent" with a reason means a credential or SMTP problem, and `seen.json` was
left unchanged. A run started much later than 06:55 UTC is a GitHub schedule delay (see above).

**Many jobs show "Score IA : non noté".** Google returned 503 or 429 on every model for those
batches; the mail footer lists the incidents. This is frequent on the free tier and resolves
itself on later runs, which only rate new jobs.

**A source shows "EN ERREUR" in the footer.** The other sources still ran. For an ATS company, a
warning names the company; check that its career site still uses the same ATS and identifier
(see [sources](sources.md)).
