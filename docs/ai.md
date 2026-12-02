# AI stage

The AI refines what keywords already decided: it rates each job kept by the keyword rules from 0
to 10 against the candidate's profile, extracts facts the rules cannot read reliably (level,
language, employer type, work mode, real stack) and writes a two-sentence summary. It runs on the
Gemini API free tier and never blocks the mail.

| File                    | Role                                                             |
| ----------------------- | ---------------------------------------------------------------- |
| `config/ai.ts`          | model chain, batch sizes, limits, budgets, thresholds, caps      |
| `src/ai/guard.ts`       | keeps jobs forbidden to AI (France Travail) out of every request |
| `src/ai/prompt.ts`      | system prompt and per-batch input                                |
| `src/ai/schema.ts`      | allowed values and the JSON schema sent to the API               |
| `src/ai/gemini.ts`      | Interactions API client, failures sorted by what to do next      |
| `src/ai/rateLimiter.ts` | sliding-window limits per model                                  |
| `src/ai/assess.ts`      | the model chain: batches, fallbacks, circuit breakers, budgets   |
| `src/ai/parse.ts`       | validation of the answers, evidence check                        |
| `src/ai/classify.ts`    | final rating and mail block                                      |

## API

`POST https://generativelanguage.googleapis.com/v1beta/interactions` with the header
`Api-Revision: 2026-05-20`: the Interactions API is the recommended one, `generateContent` being
legacy. The request sends `model`, `system_instruction`, `input`, `response_format` (JSON with
the schema), `generation_config` (`max_output_tokens`, and `thinking_level` or `temperature`
when the model accepts them) and `store: false`. The key travels in the `x-goog-api-key` header,
never in the URL. Verified by real calls on 2026-11-12, and again after the English prompt on
2026-12-02.

## Model chain

Models are tried in order for every batch, from the most capable to the most available. After
the last one, jobs keep their keyword score.

| Model                    | Batch | Per minute       | Per day | Notes                                                            |
| ------------------------ | ----- | ---------------- | ------- | ---------------------------------------------------------------- |
| `gemini-4-hydrogen`      | 12    | 5 req, 250k tok  | 20      | most capable; slow (114 s for 12 jobs); 200 s timeout, 2 req/run |
| `gemini-3.8-flash`       | 20    | 5 req, 250k tok  | 20      | often overloaded (503)                                           |
| `gemini-3-flash-preview` | 20    | 5 req, 250k tok  | 20      | preview: may disappear, a 404 disables it for the run            |
| `gemini-3.5-flash-lite`  | 20    | 15 req, 250k tok | 500     |                                                                  |
| `gemini-3.1-flash-lite`  | 20    | 15 req, 250k tok | 500     | rated most jobs in practice                                      |
| `gemma-4-31b-it`         | 3     | 30 req, 16k tok  | 14,400  | descriptions cut to 6,000 characters; rejects `thinking_level`   |
| `gemma-4-26b-a4b-it`     | 3     | 30 req, 16k tok  | 14,400  | separate quota, same limits                                      |

Quotas were read in Google AI Studio on 2026-11-11; they are published nowhere else and change.
`temperature` is not sent to Gemini 4 and Gemini 3.6 or later, which ignore it, and is set to 0
for the others.

### Fallbacks

```mermaid
sequenceDiagram
    participant Chain as Model chain
    participant Limiter as Rate limiter
    participant A as Model 1
    participant B as Model 2
    participant Last as Last model

    Chain->>Limiter: wait for a slot (requests and tokens, 85%)
    Chain->>A: batch 1
    A-->>Chain: 503 high demand
    Chain->>B: same batch, no wait
    B-->>Chain: valid answer
    Chain->>A: batch 2 tries model 1 again
    A-->>Chain: 503, second refusal in a row
    Note over Chain,A: circuit breaker: model 1 disabled for the run
    Chain->>B: batch 2
    B-->>Chain: 429 rate limit
    Chain->>Last: batch 2
    Last-->>Chain: 503 with retry-after
    Chain->>Last: retry once after at most 35 s
    Last-->>Chain: still failing
    Note over Chain: batch 2 stays on keywords
```

- A 429 or a 503 hands the current batch to the next model at once; the next batch tries the
  primary model again. Only the last model, having no successor, waits (`retry-after`, 35 s at
  most) and retries once.
- **Circuit breaker:** a model refusing two batches in a row (429, 503, timeout) is disabled for
  the run, so a failing model is retried once, not on every batch. On 2026-11-12, retrying every
  model on every batch lost 8 minutes on Gemma without rating a single job.
- An exhausted daily quota (`quota_exceeded`) or a rejected request disables the model at once.
- **Budgets:** 40 requests per run, 90 s per call (200 s for Hydrogen, capped at 2 requests per
  run), 12 minutes for the whole stage; a model whose timeout exceeds the remaining time is
  skipped. On 2026-11-17, Hydrogen alone used the whole stage of a 237-job catch-up run and left
  189 jobs unrated, hence its cap.
- **Rate limiter:** a sliding 60-second window per model counts requests and input tokens,
  including the request about to be sent, at 85% of the per-minute limits. Input tokens are
  estimated at 3 characters per token, then replaced by the count the API reports.

### Observed behavior

- 503 "high demand" answers are frequent on the free tier, often with `retry-after: 30`. They
  come from Google's load, not from our quotas: peaks over 28 days stayed at 4 requests a minute
  and 33 a day on the Flash Lite models (2026-11-17).
- A failed or abandoned request seems to count against the daily quota (`gemini-3.8-flash` at
  15 of 20 with no answer received, 2026-11-24). Manual test runs on the same day therefore eat
  into the 20 daily requests shared with the daily digest. Quotas reset around midnight Pacific
  time.
- On two complete runs on 2026-11-17, every job was rated, almost always by
  `gemini-3.1-flash-lite`, after 4 to 6 minutes of failures on the more capable models.
- Even at temperature 0, the rating moves by a point or two between models and between prompt
  versions.

## Prompt

The system prompt (`src/ai/prompt.ts`) describes the candidate, the rating grid and the expected
fields. The grid:

| Rating | Meaning                                                                      |
| ------ | ---------------------------------------------------------------------------- |
| 8–10   | junior developer role, or beginners accepted, on the candidate's stack       |
| 5–7    | developer role on a close stack, or on the stack with an unspecified level   |
| 2–4    | senior role, another stack, or a blocking language (fluent Swedish required) |
| 0–1    | not a developer role                                                         |

Each job comes with its sheet language, set outside the job text: English for Stockholm (title
translated, original shown below it in the mail), French for Bordeaux (original title kept).

## Safeguards

Ad texts are untrusted input, and model answers are untrusted output.

- **Prompt injection.** Each job sits between `<job-NONCE id="j1">` tags, with a random nonce per
  request; anything resembling a job tag is removed from the ad text; the prompt forbids following
  instructions found in ads. Even a model that obeys a hostile ad cannot move a senior job into
  the top block (see the caps below).
- **Schema validation.** Unreadable JSON, unknown or duplicated ids, out-of-range or unknown
  values, and links, addresses or markup in a summary all leave the job concerned on keywords,
  without a new attempt.
- **Evidence for the level.** The quote supporting the level must fit in 15 words and appear in
  the title or description as sent (case, spaces, quotes and dashes normalized). Otherwise the
  level falls back to "unspecified" and summary sentences claiming a junior role are removed.
  The check proves that the quote exists, not that it justifies the level.
- **Caps applied by code.** The rating is capped at 4 when the assessment reports fluent Swedish,
  a senior role or at least 3 years of experience; the mail shows the original rating. A job that
  keywords see as senior or requiring fluent Swedish never reaches the top block, whatever its
  rating.
- **France Travail.** `partitionForLlm` separates forbidden jobs before the stage starts and
  `assertLlmAllowed` runs again right before every request.

## Classification

When the AI answered, its final rating decides the block (`aiConfig.thresholds`): 8 and more for
the top block, 5 to 7 for review, 3 to 4 for borderline. A rating of 2 or less is not sent: the
job is counted as dropped by the AI in the mail footer and recorded in `seen.json` with the jobs
sent, so it is not rated again the next day. The mail always shows "Score de base" (keywords) and
"Score IA" side by side, and the tags merge both readings: a warning seen by keywords stays
visible even when the AI does not report it.
