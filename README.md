# job-watch

[![CI](https://github.com/EdouardBelhomme/Job-Watch/actions/workflows/ci.yml/badge.svg)](https://github.com/EdouardBelhomme/Job-Watch/actions/workflows/ci.yml)

A personal job-search agent. Every morning it collects developer job ads in Bordeaux and
Stockholm, drops the ones that do not fit a junior full-stack TypeScript profile, has an AI
rate and summarize the rest, and mails a digest sorted by relevance.

It runs for free on GitHub Actions, with free APIs only, no credit card, and no scraping of job
boards that forbid it.

## How it works

```mermaid
flowchart LR
    sources["Job sources<br/>JobTech, JobAd Links,<br/>28 company career sites"] --> collect[Collect]
    collect --> score[Keyword score]
    score --> dedupe[Deduplicate]
    dedupe --> seen{Already sent?}
    seen -- yes --> drop([Skipped])
    seen -- no --> ai[AI rating and summary]
    ai --> mail[Digest mail]
    mail --> history[("data/seen.json")]
```

1. **Collect.** Each source runs in isolation: one that fails is reported in the mail and never
   blocks the others.
2. **Score.** Keyword rules keep jobs that mention the stack (TypeScript, React, Node.js) or have
   a developer title, and drop internships, work-study and non-technical roles. Senior titles and
   other stacks are penalized, not excluded.
3. **Deduplicate.** The same ad found on several platforms is merged by id, by ad link and by a
   company, title and city fingerprint.
4. **Rate with AI.** A chain of Gemini and Gemma models rates each job from 0 to 10 against the
   profile, extracts the level, the required language and the work mode, and writes a two-sentence
   summary: in English for Stockholm, in French for Bordeaux.
5. **Mail.** Three blocks (top, review, borderline), Bordeaux first, each job showing both its
   keyword score and its AI rating. The digest is written in French.
6. **Remember.** A job that was sent is not offered again for 90 days.

The AI never blocks the mail: when no model answers, jobs go out with their keyword score and an
excerpt of the ad.

## Highlights

- **Resilient AI chain.** Seven models from the most capable to the most available, per-batch
  fallback on 429 or 503, circuit breakers, a sliding-window rate limiter and per-run budgets
  keep the free tier usable when Google is overloaded.
- **Untrusted input handled as data.** Ads are wrapped in tags with a random nonce, answers are
  validated against a strict schema, and a claimed seniority is only kept when its quote is
  found in the ad.
- **Commitments enforced by code.** Jobs from France Travail can never reach an AI model: a
  branded type, a runtime assertion and tests guard it.
- **Zero cost.** Public APIs without keys, the Gemini free tier, Gmail SMTP and GitHub Actions.
- **Tested.** 113 tests run without network access; strict TypeScript, Prettier and a comment
  checker run in CI.

## Quick start

Requirements: Node.js 22 or later.

```sh
npm install
cp .env.example .env
npm run dev -- --dry-run
```

The dry run writes the mail to `out/mail.html` and the rated jobs to `out/jobs.json`, without
sending anything. Fill in `.env` to enable the AI and the mail delivery:

| Variable                                                   | Purpose                                                 | Required |
| ---------------------------------------------------------- | ------------------------------------------------------- | -------- |
| `GMAIL_USER`                                               | Gmail account sending the digest                        | to send  |
| `GMAIL_APP_PASSWORD`                                       | Gmail app password (2-step verification required)       | to send  |
| `MAIL_TO`                                                  | recipient, a single address                             | to send  |
| `GEMINI_API_KEY`                                           | Google AI Studio key, free tier                         | no       |
| `FRANCE_TRAVAIL_CLIENT_ID`, `FRANCE_TRAVAIL_CLIENT_SECRET` | France Travail API, unused while the source is disabled | no       |

## Commands

| Command                      | Effect                                                                |
| ---------------------------- | --------------------------------------------------------------------- |
| `npm run dev -- --dry-run`   | writes `out/mail.html` and `out/jobs.json`; sends nothing             |
| `npm run dev -- --send-test` | sends the mail with a `[TEST]` subject; the history is left unchanged |
| `npm run dev`                | **sends the real mail** and updates `data/seen.json`                  |
| `npm run check`              | type check, comment rules, formatting and tests                       |
| `npm test`                   | tests only, without network access                                    |

Options, after `--`: `--lookback-days=N` (1 to 365, default 3) and `--ignore-seen` (treat jobs
already sent as new). With an API key, every command except the tests calls the AI and uses the
daily free quota.

## Sources

| Source                                                              | Area                | Status                                   |
| ------------------------------------------------------------------- | ------------------- | ---------------------------------------- |
| JobTech JobSearch (Platsbanken)                                     | Stockholm           | active, no key                           |
| JobTech JobAd Links                                                 | Stockholm           | active, no key, non-Platsbanken ads only |
| Career sites: Greenhouse, Lever, Ashby, SmartRecruiters, Teamtailor | Bordeaux, Stockholm | active, no key, `config/companies.ts`    |
| France Travail                                                      | Bordeaux            | disabled, API access pending             |
| Job alert mails read over IMAP                                      | Bordeaux            | planned                                  |

## Project structure

```
config/          settings: sources, companies, keyword rules, AI chain
data/seen.json   hashes of the jobs already sent (committed by the daily run)
docs/            developer documentation
scripts/         comment rules checker
src/
  index.ts       entry point; cli.ts parses options, run.ts chains the steps
  sources/       one module per source, ats/ with one adapter per ATS
  ai/            prompt, schema validation, Gemini client, model chain, classification
  mail/          French rendering of the digest and SMTP delivery
  lib/           HTTP, HTML, text and URL helpers
test/            unit and integration tests, no network
```

## Documentation

- [Architecture](docs/architecture.md): pipeline, modules, data model, design decisions.
- [Sources](docs/sources.md): APIs used, what was verified, how to add a company.
- [AI stage](docs/ai.md): model chain, safeguards, rate limits, observed behavior.
- [Operations](docs/operations.md): daily workflow, secrets, schedule, troubleshooting.
- [Development](docs/development.md): conventions, tests, adding a source.

## Data and privacy

- `data/seen.json` only holds truncated SHA-256 hashes and the day each job was first sent.
- Ad texts and an anonymous description of the profile are sent to the Gemini API.
- France Travail jobs are never sent to an AI, and only a hash of their id is kept.
- Credentials live in `.env` locally and in GitHub secrets; neither is ever committed.
