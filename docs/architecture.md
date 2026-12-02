# Architecture

job-watch is a batch program: one run per day, started by GitHub Actions, that reads public job
APIs, rates the jobs, sends one mail and records what it sent. There is no server and no
database: the only state is `data/seen.json`, committed back to the repository.

## System context

```mermaid
flowchart LR
    subgraph github["GitHub"]
        actions["Actions runner<br/>daily workflow"]
        repo[("Repository<br/>data/seen.json")]
    end
    jobtech["JobTech APIs<br/>Platsbanken, JobAd Links"]
    ats["ATS job boards<br/>Greenhouse, Lever, Ashby,<br/>SmartRecruiters, Teamtailor"]
    ft["France Travail API<br/>disabled"]
    gemini["Gemini API<br/>Interactions, free tier"]
    gmail["Gmail SMTP"]
    inbox(["Recipient inbox"])

    jobtech --> actions
    ats --> actions
    ft -.-> actions
    actions <--> gemini
    actions --> gmail --> inbox
    repo <--> actions
```

## Pipeline

```mermaid
flowchart TD
    cli["parseCliOptions"] --> collect
    collect["collectJobs<br/>Promise.allSettled, one source each"] --> clean["cleanUrl on every job"]
    clean --> score["scoreJob: keyword rules"]
    score --> dedupe["dedupeJobs<br/>ids, aliases, fingerprint, ad link"]
    dedupe --> seen{"isSeen<br/>data/seen.json"}
    seen -->|"already sent"| counted(["counted, not sent"])
    seen -->|"new"| kept{"keyword block?"}
    kept -->|"none"| counted
    kept -->|"top, review, borderline"| guard["partitionForLlm<br/>France Travail stays out"]
    guard --> chain["assessJobs<br/>model chain"]
    chain --> classify["applyAssessment<br/>caps, top exclusions"]
    classify --> render["renderMail"]
    render --> mode{"run mode"}
    mode -->|"dry run"| files[("out/mail.html, out/jobs.json")]
    mode -->|"test"| testSend["send with a TEST subject"]
    mode -->|"daily"| send["sendMail"]
    send -->|"sent"| update["updateSeen and saveSeen"]
    update --> signal["mail_sent=true for the workflow"]
```

Order matters in two places:

- **Score before deduplication.** When two jobs point to the same ad page, the best-scored one
  wins, so a page also published under a "Senior" title keeps its better version.
- **History updated after sending.** `seen.json` only changes once the mail is sent: a failed
  sending offers the same jobs again the next day.

## Modules

```mermaid
flowchart LR
    index["index.ts"] --> cli["cli.ts"]
    index --> run["run.ts"]
    run --> collect["collect.ts"]
    run --> score["score.ts"]
    run --> dedupe["dedupe.ts"]
    run --> seen["seen.ts"]
    run --> report["report.ts"]
    run --> ai
    run --> mail
    collect --> sources
    subgraph sources["sources/"]
        jobtech["jobtech, jobtechLinks"]
        atsSource["ats/ adapters"]
        ft["franceTravail"]
    end
    subgraph ai["ai/"]
        assess["assess"] --> prompt["prompt"]
        assess --> parse["parse"]
        assess --> gemini["gemini"]
        assess --> limiter["rateLimiter"]
        assess --> guard["guard"]
        classify["classify"]
    end
    subgraph mail["mail/"]
        render["render"] --> tags["tags"]
        render --> footer["footer"]
        tags --> contract["contract"]
        send["send"]
    end
    sources --> lib["lib/: http, html, text, url"]
    dedupe --> lib
    seen --> policy["policy.ts"]
    guard --> policy
```

| Module           | Responsibility                                                            |
| ---------------- | ------------------------------------------------------------------------- |
| `src/run.ts`     | chains the steps and picks the delivery mode                              |
| `src/collect.ts` | runs the active sources in parallel, isolates failures, cleans links      |
| `src/score.ts`   | applies the keyword rules of `config/scoring.ts`                          |
| `src/dedupe.ts`  | merges duplicates across sources and keeps the best version               |
| `src/seen.ts`    | reads, updates and writes the history of jobs sent                        |
| `src/policy.ts`  | usage rules per source, the single place for data-provider commitments    |
| `src/ai/`        | AI stage: safeguard, prompt, Gemini client, model chain, validation, caps |
| `src/mail/`      | French rendering of the digest and SMTP delivery                          |
| `src/sources/`   | one `JobSource` per provider; `ats/` has one adapter per ATS              |
| `src/lib/`       | HTTP with retries and call budgets, HTML decoding, text and URL helpers   |

## Data model

```mermaid
classDiagram
    class Job {
        +id: string
        +source: SourceName
        +area: bordeaux or stockholm
        +title, company, location
        +description: plain text
        +url: link to the ad
        +contractType, salary
        +alsoKnownAs: ids in other sources
        +llmAllowed: boolean
    }
    class ScoredJob {
        +score: number
        +reasons: rules fired
        +tags, flags
        +eligible, excluded, seniorTitle
        +block: top, review, borderline or null
        +aiRating: final AI rating
        +aiCapReasons, topExclusions
    }
    class AiAssessment {
        +model: string
        +relevance: 0 to 10
        +seniority, seniorityEvidence
        +yearsRequired, language
        +employerType, workMode
        +stack: up to 6 names
        +summary, translatedTitle
    }
    class JobSource {
        <<interface>>
        +name: SourceName
        +fetchJobs(context) Job[]
        +skip() SourceSkip
        +warnings() string[]
        +apiCalls() ApiCalls
    }
    class SourceReport {
        +status: ok, skipped or error
        +warnings: string[]
    }
    class AiReport {
        +byModel: jobs per model
        +keywordOnly, forbidden
        +requests, notes
    }
    Job <|-- ScoredJob
    ScoredJob o-- AiAssessment : ai
    JobSource ..> Job : produces
    JobSource ..> SourceReport : summarized as
```

`Job` is the only format the pipeline knows past the sources. Each source maps its own API
format to it, so adding a source never touches the rest of the code.

## Design decisions

**One process, no infrastructure.** A daily batch on GitHub Actions costs nothing, needs no
hosting and keeps its logs. The price is a start time that GitHub may delay (see
[operations](operations.md)).

**History as hashes in the repository.** `seen.json` maps truncated SHA-256 hashes to a day.
Keeping it in git makes every change auditable and needs no database; hashing keeps job content
out of the repository, which matters for the France Travail commitments.

**Keywords first, AI second.** Keyword rules are free, instant and predictable; they decide which
jobs deserve an AI call and remain the fallback when the AI is unavailable. The AI then refines
the order and writes the summaries. Both scores are shown in the mail so that each can be checked
against the other.

**Safeguards in code, not in the prompt.** The model is asked to follow a rating grid, but the
caps (fluent Swedish, senior role, years of experience), the top-block exclusions and the
evidence check are applied after the answer, by code that tests cover.

**Commitments made to providers live in one file.** `src/policy.ts` decides, per source, whether
jobs may reach an AI, appear in CI logs or leave a content fingerprint in `seen.json`. The AI
safeguard checks both the job's flag and its source's policy.

**Code in English, mail in French.** The digest is read in French, so every user-facing string of
the mail lives in `src/mail/`; logs, errors and the rest of the code are in English.
