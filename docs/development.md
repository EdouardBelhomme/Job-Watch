# Development

## Setup

```sh
npm install
cp .env.example .env
npm run check
```

Node.js 22 or later; TypeScript runs through `tsx`, without a build step. The only runtime
dependency is Nodemailer; HTTP calls use the native `fetch`. Any new runtime dependency should
be discussed before it is added.

| Command                    | Effect                                                        |
| -------------------------- | ------------------------------------------------------------- |
| `npm run check`            | everything CI runs: type check, lint, tests                   |
| `npm run typecheck`        | `tsc --noEmit`, strict mode                                   |
| `npm run lint`             | comment rules, then `prettier --check`                        |
| `npm run format`           | formats the repository with Prettier                          |
| `npm test`                 | `node:test` through `tsx`, no network access                  |
| `npm run dev -- --dry-run` | real collection and AI calls, mail written to `out/mail.html` |

## Conventions

### Language

Code, comments, logs, errors, tests and documentation are in English. The digest mail is read in
French, so its user-facing strings live in `src/mail/` only (`labels.ts` for enum labels, the
templates in `render.ts` and `footer.ts`). The AI writes summaries in English for Stockholm and in
French for Bordeaux.

### Comments

The comment rules adapt the Epitech C coding style to TypeScript, and `npm run lint` enforces
them through `scripts/check-comments.ts`, which walks the TypeScript syntax tree:

- **Every file starts with a header comment** (`/** … */`) saying what the file is for.
- **No comment inside a function body**, whatever the kind of function (declarations, methods,
  arrow functions, callbacks). If code needs explaining, give it a better name, extract a named
  function, or document the declaration.
- **Documentation goes above declarations**, as JSDoc, and only when it says something the code
  cannot: why a value was chosen, a constraint of an external API, a non-obvious rule. A comment
  repeating the code is noise.
- Dated observations (API behavior, quotas, measurements) belong in `docs/`, not in the code.

Explanations in tests follow the same rule: a JSDoc above `test()` for context, and assertion
messages for what each check proves.

### Size

Functions stay short (about 20 lines) with at most 4 parameters, following the same style guide.
These limits are guidelines rather than checks: functions mapping an API answer to a `Job` and the
HTML template of the mail are longer because they list fields, not because they do more.

### TypeScript

- `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`,
  `noImplicitReturns`, `noImplicitOverride`, `noFallthroughCasesInSwitch`.
- ES modules with explicit `.js` extensions in imports.
- Settings live in `config/`, typed and exported as constants; classes receive them through their
  constructor so that tests can pass their own (`new AtsSource(companies, config)`).
- Prettier: single quotes, trailing commas, 100 columns.

### Commits

Commit messages are in English: a title in the imperative mood, then a body as a bullet list.
The daily run commits `data/seen.json` as `chore: update seen.json`; pull before pushing.

## Tests

Tests use `node:test` and `node:assert/strict`, with no network access: HTTP is mocked with
`mock.method(globalThis, 'fetch', …)`, the AI with a fake `LlmClient`, the SMTP transport with
Nodemailer's JSON transport, and time with injected `sleep` and `now` functions.

| File                          | Covers                                                                  |
| ----------------------------- | ----------------------------------------------------------------------- |
| `test/scoring.test.ts`        | keyword rules, on real titles                                           |
| `test/dedupe.test.ts`         | cross-source deduplication, real duplicate cases                        |
| `test/seen.test.ts`           | history format, retention, France Travail hashes                        |
| `test/urls.test.ts`           | ad links, application forms, tracking parameters                        |
| `test/contractLabels.test.ts` | contract labels shown in the mail                                       |
| `test/mail.test.ts`           | mail rendering: blocks, rows, tags, scores, footer                      |
| `test/send.test.ts`           | SMTP delivery and recipient checks                                      |
| `test/sources.test.ts`        | JobTech paging, JobAd Links aliases, ATS filters and isolation          |
| `test/guard.test.ts`          | France Travail commitments                                              |
| `test/collect.test.ts`        | source isolation and skipped sources                                    |
| `test/run.test.ts`            | candidate selection and run counts                                      |
| `test/cli.test.ts`            | command-line options                                                    |
| `test/checkComments.test.ts`  | the comment rules checker                                               |
| `test/ai/*.test.ts`           | model chain, prompt, answer validation, classification, limiter, client |

Many tests replay real cases met in production (the dates are in the test descriptions): when a
rule changes, these cases show what it fixes and what it must not break.

## Adding a source

1. Create `src/sources/<name>.ts` with a class implementing `JobSource`: map the API format to
   `Job`, throw on failure, and set `llmAllowed` from `sourcePolicies`.
2. Add its name to `SourceName` and its policy to `src/policy.ts`, deciding whether its jobs may
   reach an AI, appear in CI logs and leave a content fingerprint in `seen.json`.
3. Register it in `src/sources/index.ts`, and give it a priority in `src/dedupe.ts` if it can
   duplicate other sources.
4. Make a real call first, then cover the mapping and the paging with mocked `fetch` in
   `test/sources.test.ts`, and document the endpoint in [sources](sources.md).

To support a new ATS, add an adapter in `src/sources/ats/` returning `Posting[]`, register it in
`FETCHERS` (`src/sources/ats/index.ts`) and add the ATS name to `Ats` in `config/companies.ts`.
