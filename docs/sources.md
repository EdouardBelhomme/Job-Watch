# Sources

Every source implements `JobSource` (`src/types.ts`): it maps its own API format to the common
`Job` type and throws on failure, and the collector isolates it with `Promise.allSettled`. Free
API terms change quickly: two sources planned at the start died within weeks. Before changing a
source, read its official documentation again and make a real call.

The dates below are those of the last real calls.

## Stockholm

### JobTech JobSearch

Platsbanken ads of the Swedish Public Employment Service, with their full description.
`src/sources/jobtech.ts`.

- `GET https://jobsearch.api.jobtechdev.se/search`, no key.
- Filters: `region=01` (Stockholms län), `occupation-field=apaJ_2ja_LuF` (Data/IT),
  `published-after=<minutes>`. Paging: `limit` up to 100, `offset` up to 2000.
- 2026-11-11: 148 ads over 3 days.
- The application link usually leads to the employer's own page and is preferred when it shows
  the ad. For an application form (`/apply/…`, `/apply:1`, `/ansok`, `apply.recman.page`,
  `pnty-apply.…`) or a job list, the Platsbanken page is kept instead: 65 jobs out of 207 on
  2026-11-11.

### JobTech JobAd Links

Ads of other Swedish job sites (thehub.io and others) on top of Platsbanken, with a truncated
description. `src/sources/jobtechLinks.ts`.

- `GET https://links.api.jobtechdev.se/joblinks`, no key. Regions are taxonomy ids
  (`CifL_Rzy_Mku` for Stockholms län); same paging as JobSearch.
- Fields: `id`, `headline`, `brief` (70 to 750 characters), `employer`, `workplace_addresses`,
  `publication_date`, `source_links[{label, url}]`.
- `exclude_source=arbetsformedlingen.se` only asks for ads missing from Platsbanken, since
  JobSearch already provides those with their full description. Measured on 2026-11-11: 5 ads
  over 3 days and 64 over 30 days with the filter, far from the "about 30% more" of the
  documentation; 89 over 3 days without it, 84 of them from Platsbanken.
- When the filter is removed, a Platsbanken link gives the job a `jobtech:<id>` alias, and the
  deduplication keeps the JobSearch version.
- Keyword scoring is less reliable here: the description is only an excerpt.

## Company career sites (ATS)

`src/sources/ats/`, one adapter per applicant tracking system, companies listed in
`config/companies.ts`. Each ATS returns every open posting: postings are filtered on our side by
area (whole words on the normalized location, against `searchConfig.ats.zones`) and by
publication date (the look-back window). A posting older than the window when its company is
added therefore never shows up. Each company is isolated: a career site that is down appears as
a warning in the mail and costs only its own postings.

| ATS             | Endpoint                                                                                    | Notes (verified 2026-11-11)                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Greenhouse      | `GET https://boards-api.greenhouse.io/v1/boards/{site}/jobs?content=true`                   | `content` is HTML encoded as entities, decoded twice; `first_published` is present though undocumented; an unknown board answers 404.                                                |
| Lever           | `GET https://api.lever.co/v0/postings/{site}?mode=json` (`api.eu.lever.co` for `lever-eu`)  | `createdAt` in milliseconds, undocumented; an unknown site answers an HTTP error.                                                                                                    |
| Ashby           | `GET https://api.ashbyhq.com/posting-api/job-board/{site}?includeCompensation=true`         | Large answers; unlisted postings are skipped.                                                                                                                                        |
| SmartRecruiters | `GET https://api.smartrecruiters.com/v1/companies/{site}/postings?country=fr\|se&limit=100` | Paged per country, up to 15 pages; no description in the list, so one detail call per posting kept. **An unknown company answers 200 with no posting**: validate ids without filter. |
| Teamtailor      | `GET https://{career site}/jobs.json`                                                       | Public JSON Feed of the career site; the documented API needs a key held by the company. The feed seems capped at 100 postings.                                                      |

### Coverage

- 28 companies, each validated by a call without location filter (at least one posting).
- Bordeaux is poorly covered. A survey of about a hundred Bordeaux employers and consulting firms
  on Greenhouse, Lever, Ashby, SmartRecruiters, Teamtailor, Recruitee and Workable
  (2026-11-24) found that Cdiscount, ManoMano, Betclic and Lectra use none of them, and that only
  Alan, Back Market, Pennylane, Devoteam, Talan and Zenika publish Bordeaux jobs there, rarely
  junior developer ones. Job alert mails are planned as the main Bordeaux source.
- Teamtailor has no public directory of its customers, but many of them also publish on
  Platsbanken: 249 of 928 JobTech ads (Stockholm, Data/IT, 31 days) had a Teamtailor application
  link, so JobSearch already collects them.

### Adding a company

1. Open the company's career page and identify the ATS from its address: `boards.greenhouse.io`,
   `jobs.lever.co`, `jobs.ashbyhq.com`, `careers.smartrecruiters.com` or a Teamtailor site
   answering `/jobs.json`.
2. Call the endpoint above without location filter and check that it returns postings. For
   SmartRecruiters, a 200 answer is not enough: it must contain postings.
3. Add an entry to `config/companies.ts` with the areas where the company is of interest.

## Bordeaux

### Job alert mails (planned)

Alerts from job boards, read over IMAP from a dedicated Gmail label, unread mails only, with one
parser per sender. An unknown format will be reported in the mail, never ignored. Not written
yet: it needs sample mails from each platform first, and a check that Gmail accepts IMAP
connections from GitHub Actions runners.

### France Travail (disabled)

The "Offres d'emploi v2" API is no longer self-service; access has been requested.
`src/sources/franceTravail.ts` stays in the repository, disabled by `franceTravail.enabled` in
`config/search.ts`, and shows as "pending access" in the mail rather than as an error.

Commitments made in the access request, enforced by code (`src/policy.ts`):

- no France Travail job is sent to an AI model: `llmAllowed: false` on the jobs and in the source
  policy, checked again right before every AI request;
- the content of the jobs is not kept: `seen.json` only keeps a hash of their id for 90 days, and
  their details never appear in CI logs;
- fewer than 20 calls a day: at most 9 per run, token included, whatever the configuration says.

### Jooble (optional)

`POST https://jooble.org/api/{key}`, 100 requests a day per key, one key per country, truncated
excerpts and redirected links. The service targets website publishers: a key for personal use
is not guaranteed.

## Discarded

| Service       | Why                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------ |
| Adzuna        | 25 trial calls, then a paid plan.                                                                |
| Careerjet     | every call must forward an end user's IP and browser: built for display on a website.            |
| Arbeitnow     | jobs in Germany only.                                                                            |
| GitHub Models | service shut down on 2026-07-30.                                                                 |
| Scraping      | LinkedIn, Indeed, Welcome to the Jungle, HelloWork, APEC and francetravail.fr are never scraped. |
