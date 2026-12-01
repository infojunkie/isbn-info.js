# Springer Nature Metadata API — research notes

**Status:** research only, not implemented. On 2026-12-01 we decided to defer a
Springer provider; no `springer` entry exists in `PROVIDER_RESOLVERS` and no
source code was changed for this exploration.

## Summary

- Springer can look up a book by **hyphenated ISBN-13** via its Metadata API
  (`meta/v2`), authenticated with an API key in the query string.
- The `isbn:` query returns **chapter records**, not a book record. Book-level
  fields are repeated on every chapter, so a book has to be assembled by
  aggregating records.
- Good data: book title, editors/authors, publisher, publication date,
  language, subjects, cover, and a SpringerLink URL.
- Missing/unreliable: page count and a book-level description. Chapter
  abstracts are chapter-specific; the first record can even be an erratum.
- Basic-plan quota is **100 requests/minute and 500/day**, so including this
  provider in the default chain would be expensive for non-Springer ISBNs
  (each miss still consumes a request).

## Endpoint and authentication

Base URL:

```
https://api.springernature.com/meta/v2/json
```

Request:

```bash
curl --get \
  --data-urlencode 'q=isbn:978-981-92-2116-5' \
  --data-urlencode "api_key=$SPRINGER_API_KEY" \
  https://api.springernature.com/meta/v2/json
```

- The API key is accepted **only as the `api_key` query parameter**.
  `X-ApiKey`, `api_key:` and `Authorization: Bearer` headers all returned 401.
- Because the key is in the URL, never log request URLs. The existing
  provider-attempt log (`Trying <provider> for ISBN <isbn>`) is safe.
- Suggested environment variable if this is implemented later:
  `SPRINGER_API_KEY`.

### Errors observed

| Status | Meaning | Example body |
|---|---|---|
| 401 | Missing/invalid key | `{"status":"Fail","message":"Authentication failed. API key is invalid or missing",...}` |
| 403 | Premium-only feature | `{"status":"Fail","message":"Access to this resource is restricted. This is a premium feature",...}` |
| 404 | No matching data | `{"status":"Fail","message":"No data was found for the given query.",...}` |

## Query constraints

- **The ISBN must be hyphenated ISBN-13.** Tested with
  `978-981-92-2116-5` (works), `9789819221165` (404), and
  `981-92-2116-1` (ISBN-10, 404).
- The query matches either the print or the electronic ISBN. Responses always
  include both `isbn`/`printIsbn` and `electronicIsbn`.
- `type:Book` filters to book content but still returns chapter records;
  no book-level record is produced.
- `type:Journal` returns 404 for a book.
- `bookdoi:` is a **premium** feature (403 on a Basic key).
- Pagination: `s` is the 1-based start record; `p` is the page size (default
  10). `p=20` worked on Basic; `p=50` and `p=100` returned 403 (premium).
  The default page of 10 is enough to read the repeated book-level fields.
- Query syntax reference:
  <https://dev.springernature.com/docs/supported-query-params/>

## Rate limits

From the official rate-limit table
(<https://dev.springernature.com/docs/rate-limit-details/rate-limits/>):

| API | Basic req/min | Basic req/day | Premium req/min | Premium req/day |
|---|---|---|---|---|
| Meta API (Versioned Metadata) | 100 | 500 | 300 | 10,000 |

Exceeding a limit returns 429 (`Throttling Policies` recommends exponential
backoff). A book lookup is a single request because the first page already
contains the book-level fields.

## Response shape

Top level:

```json
{
  "apiMessage": "This JSON was provided by Springer Nature",
  "query": "isbn:978-981-92-2116-5",
  "result": [
    { "total": "10", "start": "1", "pageLength": "10", "recordsDisplayed": "10" }
  ],
  "records": [ ... ],
  "facets": { ... }
}
```

Each record has `contentType: "Chapter"`. Fields observed:

| Scope | Fields |
|---|---|
| Book-level (consistent across chapters) | `publicationName`, `publisher`, `publisherName`, `publicationDate`, `language`, `isbn`, `printIsbn`, `electronicIsbn`, `subjects`, `bookEditors` (edited volumes only) |
| Chapter-level (varies per record) | `title`, `creators`, `abstract`, `doi`, `identifier`, `url`, `onlineDate`, `keyword`, `conferenceInfo`, `genre` |
| Other | `copyright`, `openaccess`, `seriesId`, `disciplines`, `sntsubjects` |

Notes:

- `bookEditors` is an array of `{ "bookEditor": "Last, First" }` for edited
  volumes, and `null` for monographs.
- `creators` is an array of `{ "creator": "Last, First" }` and contains the
  **chapter** authors, which differ from the book editors in edited volumes.
- `abstract` is chapter-specific. For some monographs the Introduction chapter
  repeats the book abstract, but this is not guaranteed; in an edited handbook
  the first record was an `Erratum` with an empty abstract.
- The API exposes no page-count field for books.
- `publicationDate` can be year-only in practice (often `YYYY-01-01`).
- Records are not guaranteed to be in chapter order.

## Verified examples

### 978-981-92-2116-5 — General Design Theory

- 10 chapters (`contentType: "Chapter"`).
- Print ISBN: `978-981-92-2115-8`; electronic ISBN: `978-981-92-2116-5`.
- Publisher: Springer Nature Singapore.
- `publicationDate`: `2026-01-01`; language `en`.
- `bookEditors`: `null`; `creators`: `Yoshikawa, Hiroyuki`.
- Subjects: Engineering, Engineering Design, Circuits and Systems, Nanoscale
  Science and Technology.

### 978-3-319-32552-1 — Springer Handbook of Robotics

- 81 chapters.
- Print ISBN: `978-3-319-32550-7`; electronic ISBN: `978-3-319-32552-1`.
- Publisher: Springer International Publishing.
- `publicationDate`: `2016-01-01`; language `en`.
- `bookEditors`: `Siciliano, Bruno`; `Khatib, Oussama`.
- The first record was an `Erratum` chapter, not the Introduction.

## Proposed mapping to `BookMetadata`

| Springer | `BookMetadata` | Notes |
|---|---|---|
| `publicationName` | `title` | Book title, repeated on chapters |
| `bookEditors` if present, else deduplicated `creators` | `authors` | Normalize `Last, First` → `First Last` (reuse the ISBNdb helper) |
| `publisherName`, fallback `publisher` | `publisher` | `publisherName` is more specific |
| `publicationDate` | `publishedDate` | `%Y` extracts the year |
| `printIsbn`/`isbn` and `electronicIsbn` | `industryIdentifiers` | Both are ISBN-13; put the queried ISBN first so `%I3` matches the input |
| `subjects`, fallback `disciplines[].term` | `categories` | |
| `language` | `language` | Already `en`-style codes |
| Derived cover URL | `imageLinks` | See below |
| Derived book URL | `infoLink` | See below |
| — | `printType: 'BOOK'` | |
| — | `pageCount: null` | Not available |
| — | `description: null` | Recommended; see below |
| — | `subtitle: undefined` | No separate subtitle |

### Cover URL

The public Springer Media CDN works with a hyphenated ISBN-13:

```
https://media.springernature.com/w306/springer-static/cover-hires/book/978-981-92-2116-5
```

Tested with both print and electronic ISBNs (returns an image). Prefer the
queried ISBN first, then fall back to `electronicIsbn`/`printIsbn`.

### Book URL

Derive the book DOI from any chapter `doi` by stripping the trailing `_N`
suffix, then use:

```
https://link.springer.com/book/10.1007/978-981-92-2116-5
```

The URL returned 200 in testing.

### Description

There is no reliable book-level description. Options considered:

1. **Omit** (`description: null`) — recommended; avoids showing chapter text
   (or an erratum) as the book description.
2. Use the free-text `abstract` of the chapter whose DOI ends in `_1`
   (usually Introduction) — best effort, not guaranteed to be book-level.
3. Use the longest abstract — not recommended; still chapter-specific.

## Integration options considered

1. **Opt-in provider** — register `springer`, select with `-p springer`, not in
   the default chain. No quota spent on non-Springer lookups.
2. **Last-resort fallback** — append to the default chain when
   `SPRINGER_API_KEY` is set; only consulted after the other providers fail.
3. **Key-gated default provider** — include in the chain when configured.
   Automatic, but every non-Springer ISBN costs one 404 request (500/day
   Basic quota).
4. **Publisher-aware enrichment** — resolve through the normal chain first,
   then query Springer only when the publisher is Springer and merge fields.
   Best data for Springer books, but adds a second lookup and merge rules.

Because the API is chapter-oriented and the quota is small, the preferred
starting point if this is revived is **option 1 (opt-in)**, with option 2 as a
possible follow-up.

## Implementation notes (if revived)

- Hyphenate the ISBN with `isbn3` (`isbn3.parse(isbn).isbn13h`) before
  querying; the resolver currently receives an unhyphenated ISBN-13.
- Aggregate book-level fields across records; do not assume the first record
  is the Introduction or that it has an abstract.
- Normalize `bookEditors`/`creators` with the existing `Last, First` helper.
- Deduplicate author names.
- Do not log the request URL (it contains `api_key`).
- Add a fixture from a real response and a live test gated on
  `SPRINGER_API_KEY`, following the existing ISBNLab/ISBNdb pattern.
- Expected `-p` name: `springer`; expected env var: `SPRINGER_API_KEY`.

## References

- Metadata API: <https://dev.springernature.com/docs/api-endpoints/metadata-api/>
- Supported query parameters:
  <https://dev.springernature.com/docs/supported-query-params/>
- Rate limits and quotas:
  <https://dev.springernature.com/docs/rate-limit-details/rate-limits/>
- Throttling policies:
  <https://dev.springernature.com/docs/rate-limit-details/throttling-policies/>
