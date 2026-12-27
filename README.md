# Ride Finder Pro

A mobile-first, standalone transportation discovery prototype. It is independent of RoadGuardian AI. No RoadGuardian code, database, GPS stream, or tracking integration is included.

## Current release
- Pickup entry and an optional one-time current-location request.
- Destination lookup using OpenStreetMap Nominatim.
- Uber and Lyft launch links. The user confirms pickup, vehicle class (including XL/larger options where offered), availability, passenger details, and final fare inside the provider app.
- Local discovery searches for taxis, airport cars, vans, shuttles, limousines, private drivers, group transport, and accessible rides.
- A device-local provider list with phone, website, optional published fare, service area, and verification notes.
- A shared-directory search on the main trip screen, including passenger count and optional pickup/destination filters; provider results show contact/booking links and verified published USD prices when they match the trip.
- No background location tracking, sign-in, automatic trip history, fare claims, or API secrets in the browser.

## Important limitations
This is an early release, not yet the full nationwide verified provider network or owner-managed multi-user directory. Saved providers live only in the current browser/device. Google search results and provider details must be independently checked. No live Uber/Lyft fare or availability API is connected. Prices are not fabricated or estimated. A blank price means unknown.

## Run locally
Open `index.html` through a local HTTP server or HTTPS host. Browser geolocation requires a secure context (HTTPS or localhost).

## Deploy later
Render deployment is intentionally deferred. The Render configuration has not yet been finalized for the backend and PostgreSQL. Deployment is deferred until the owner approves the service plan and database cost. Do not deploy the current configuration. Do not replace or delete existing Render services to make room.

## Privacy and third-party services
- Current location is requested only after the user taps the location button.
- Destination searches send the typed destination to OpenStreetMap Nominatim.
- Local provider searches open Google Search in a new tab.
- Uber and Lyft links open provider websites/apps; their own terms and privacy policies apply.

## Backend foundation added
- Node.js 22 / Express API with health endpoint and public provider search.
- PostgreSQL schema for shared providers, verified published fares, and owner audit events.
- Owner-only provider inventory, create/update, and fare publishing endpoints protected by the `OWNER_ADMIN_TOKEN` bearer token.
- The owner page can load existing records, search by name/city/state/ZIP/phone/service area, filter by moderation status, edit provider details, and inspect a paginated, filterable owner activity history. Inventory search and status filters run on the server with 50-record pages (maximum 100 per request), so large nationwide directories are not capped at the first 500 rows.
- The main trip screen can query the shared directory using pickup area, destination, and passenger count.
- Provider and fare input validation, HTTP(S)-only URLs, source URL required for verified fares, future-expiry validation, request-size limits, security headers, and API rate limiting.
- GitHub Actions checks install Node.js 22 dependencies, run the tests, and check server syntax on pushes and pull requests.
- Public results sort verified, unexpired published fares cheapest-first. Unknown prices remain unranked after known fares; this is not a live Uber/Lyft quote engine.
- Automated validation tests are included.

## Backend setup (when ready)
1. Create a PostgreSQL database.
2. Apply `schema.sql` to that database.
3. Set `DATABASE_URL`, `OWNER_ADMIN_TOKEN`, and optionally `DATABASE_SSL=true` in the hosting environment. Generate a long random owner token; never put it in GitHub or the browser.
4. Install dependencies with `npm install`, then run `npm test` and `npm start`. The same Node service serves `index.html` and `admin.html`.
5. Check `/api/health`. The API will report that the database is not configured until `DATABASE_URL` is supplied.

The backend and shared-directory search integration are committed but not deployed; no database has been created. The owner token must be kept private. Do not mark a provider or fare verified until its details and source have actually been checked.

## Remaining work
1. Add provider moderation states, fare history management, and richer route/vehicle comparability.
2. Expand database-backed API integration coverage and richer comparable-fare rules.
3. Populate the nationwide directory only from checked, real provider records.
4. Continue expanding API integration tests and monitor operations after database provisioning.
5. Deploy only after the owner approves the hosting plan and database cost.
6. Optional RoadGuardian link later, by a simple link only after explicit approval.


## Moderation, fare history, and vehicle comparison
- Provider records enter `pending` moderation by default and remain hidden from public search until an owner approves them.
- Owners can approve, reject, or suspend provider records. Public search only returns approved and active providers.
- Fare submissions are append-only history records: a new price is never silently substituted for an older one. Each fare starts pending moderation; owners can review the dated history and approve a fare after checking its source.
- Fare records include vehicle class (sedan, premium, SUV, XL, van, minibus, accessible), minimum and maximum passenger capacity, large-bag capacity, pickup/destination area, source URL, and expiry.
- Search can filter by passenger count, bag count, and vehicle class. A fare is only comparable when the published fare meets those constraints; the cheapest comparable verified USD fare is shown first. Unknown prices are not treated as zero.
- Existing provider/fare rows receive new moderation fields through the idempotent `schema.sql` ALTER statements. Previously entered records should be reviewed and approved again before appearing publicly.
- Fare history is retained in `provider_fares`; moderation changes are recorded in `admin_audit_log`.

## Database update before use
Run the full updated `schema.sql` against the PostgreSQL database before starting the updated API. The SQL uses `IF NOT EXISTS` so it can add the new columns to an existing installation. This project is still not deployed and no hosted database has been created.


## Owner verification queue and expiry warnings
- The owner dashboard has a review queue for pending providers and pending fares, with approve and reject actions. Rejections require a written reason, retained in the record.
- Approved providers receive a 90-day re-verification date. The queue warns 14 days before that date and provides an owner action to confirm the review and reset the 90-day cycle.
- Approved verified fares with an expiry date appear in a 30-day warning queue. Expired fares are automatically excluded from public fare ranking by the public search query.
- Provider and fare moderation changes are recorded in the audit log. Review dates and rejection reasons are stored in PostgreSQL.
- Run the updated `schema.sql` migration before starting the updated service. No hosted database has been created and no Render deployment has been performed.


## Duplicate detection and fare freshness
- Provider submissions are compared with existing non-rejected records using normalized names, phone numbers, website domains, category, and service area. Strong matches are flagged for owner review; the system never automatically merges or deletes provider records.
- Possible duplicates are withheld from public search until the owner marks them as distinct or confirms the duplicate. Confirming a duplicate disables that provider record while preserving its record and fare history.
- Every new fare requires an HTTP(S) source URL and an expiry date no more than 30 days in the future.
- Public fare ranking requires an approved, verified USD fare with a source URL, a recent effective date (within 30 days), and an expiry date within the next 30 days.
- The owner review queue flags stale, expired, missing-source, missing-expiry, and excessively long-expiry fare records. Historical fare records are retained; submit a new dated record instead of silently rewriting an old price.
- These safeguards do not perform live website uptime checks or guarantee that a provider still honors a listed price. The owner must check the source and conditions before approving a fare.
- Apply the updated full `schema.sql` before starting the API. This project remains undeployed; Render and RoadGuardian have not been changed.


## Nationwide directory intake and source verification
- Owners can bulk-import up to 100 provider records per request through `/api/owner/providers/import` using the owner token. Each record must include `directory_source_url` pointing to an official provider page or another source the owner can inspect.
- Bulk imports are transactional: if a row fails validation, the batch is rolled back instead of partially imported.
- All imported records are pending and hidden from public search. Strong duplicate matches are flagged and must be resolved in the duplicate review queue.
- Provider approval requires a directory source URL and explicit owner verification. The source URL is evidence for manual review, not proof of current operation; the system does not scrape directories or claim to have live-checked a website.
- The admin page includes a JSON import box. Use only real listings and review phone, service area, accessible-transport claims, and booking details before approval.
- Apply the updated `schema.sql` before running the updated service. Deployment remains deferred.


## Nationwide directory refresh and re-verification
- Each provider record tracks directory-check status, last check time, next due date, and owner notes.
- The owner dashboard shows approved listings that have never been checked or are due for refresh. Open the source, website, and booking page, and inspect the published phone/contact information before recording a result.
- The owner can record: reachable (next check in 30 days), changed (suspend), unreachable (suspend), or needs manual review (next check in 7 days).
- Changed or unreachable records are automatically suspended, deactivated, and unverified, so they disappear from public results until the owner separately resolves and re-approves them.
- A reachable check does not automatically approve or re-activate a provider. It records the owner check only.
- This release does not run background web crawlers or claim to verify business status automatically. The refresh queue is ready for operational use after deployment, but the owner currently records checks manually. A working website is not proof that rides are available.
- Apply the updated full `schema.sql` before starting the service. No Render deployment or hosted database has been created.

## Automated directory link monitoring (prepared; not yet active)
- `directory-monitor.js` checks the official/source, website, and booking URLs for approved active providers that are due for review. It checks response headers only and does not download page content.
- The checker restricts requests to HTTP/HTTPS on standard ports, resolves and pins public IPv4 addresses, rejects private/reserved destinations, revalidates every redirect, and limits redirects and request time. This reduces server-side request forgery risk; it is not a guarantee against every network-level threat.
- HTTP 404/410 on the directory source is recorded as `changed`. Other failed or unavailable links are flagged for `needs_manual_review`. A healthy check is recorded as `reachable`.
- Automated checks do not approve, reject, or delete providers and do not change their moderation approval or active flag. A non-reachable status removes a listing from public search until an owner reviews it and records a successful check; the owner still controls approval and reactivation.
- Every automated and manual check is retained in `provider_directory_checks`; the owner dashboard can display the latest 50 check records for a provider.
- A daily GitHub Actions workflow is prepared. It skips safely until the repository secret `DATABASE_URL` exists. After the database is provisioned, apply the full updated `schema.sql`, add `DATABASE_URL` (and `DATABASE_SSL=true` if required) as repository Actions secrets, and verify a manual workflow run before relying on the daily schedule.
- This monitor has not yet run against a live directory because the hosted database is not provisioned. Render deployment remains deferred.

## Structured nationwide provider locations
- Provider records now store country code, US state code, city, and ZIP/postal code in separate fields, in addition to the human-readable service area.
- The owner provider form accepts these fields. Bulk JSON imports can include `country_code`, `state_code`, `city`, and `postal_code`; country defaults to `US`.
- Public directory search supports optional `state`, `city`, `postal_code`, and `country` filters. The mobile trip screen includes a US state filter and transportation category filter.
- Run the full updated `schema.sql` before using this release. Existing provider rows receive the default country code `US`; state, city, and postal code remain blank until the owner updates them. No geographic values are guessed from the old free-text service area.
- State and location fields improve filtering but do not establish that a provider serves every ZIP code in a state. The provider's service area still requires owner verification.



## Owner activity history
- Owner actions are recorded in `admin_audit_log`, including provider creation/import, provider edits, moderation decisions, fare creation/moderation, duplicate decisions, and directory checks.
- The owner-only `GET /api/owner/audit-log` endpoint supports action and record-type filters plus server-side pagination (10–100 records per page).
- The admin page includes an activity-history panel. It displays action, record type, record ID, timestamp, and structured action details.
- Audit history is read-only from the admin interface; it does not expose owner credentials.
- PostgreSQL CI integration tests verify that provider, fare, moderation, and directory-check actions are recorded and can be filtered.

## Fare comparability and ranking

Public fare results are ranked by trip fit before price. The comparison checks:

- Requested passenger count against the fare's minimum and maximum passenger capacity.
- Requested large-bag count against the published luggage capacity.
- Requested vehicle class against the fare's published vehicle class.
- Pickup and destination coverage against published route areas.

A fare with missing capacity, luggage, vehicle-class, or route information is returned with a `comparability_status` that identifies the missing detail. It remains visible when otherwise eligible, but it is ranked after fully comparable fares. A general rate is labeled separately from a route-specific fare; it is not represented as a confirmed quote for the requested trip.

The public directory still displays only approved providers and approved, verified, current USD fares. Live Uber/Lyft estimates are not claimed by this comparison. The user must confirm the final fare, vehicle and availability with the provider.

## Group-trip comparison

- The trip screen supports parties of 1–100 passengers and 0–50 large bags.
- The API returns smaller individual vehicle fares for multi-vehicle comparison while marking each individual fare's fit for the entire party.
- The comparison can combine up to eight distinct provider listings, subject to confirmed seat capacity, each fare's minimum passenger requirement, requested luggage capacity, route-specific coverage when a route is entered, and any requested wheelchair spaces.
- It shows combined published USD fare, per-passenger cost, total seats, minimum passenger count across the selected bookings, and large-bag capacity.
- It evaluates up to 24 capacity/value candidates with a bounded search budget. If that budget is reached, the interface warns that results may not be globally optimal.
- Airport-transfer and accessible-transport quick actions filter the shared directory and open broader local web searches.
- Accessible fare records can specify wheelchair spaces and ramp or lift boarding. When a wheelchair-space count is requested, results must confirm enough spaces and a ramp or lift. This does not verify vehicle dimensions, securement hardware, transfer assistance, or the exact service arrangements; confirm these directly with the operator.
- A directory listing represents one vehicle only. The app does not assume a provider can supply multiple vehicles and does not guarantee same-trip booking, airport fees, availability, or final prices.
- Unknown prices and unconfirmed capacities are never treated as zero or assumed to fit.


- The trip screen supports parties of 1–100 passengers.
- The API can return smaller individual vehicle fares for multi-vehicle comparison while still marking each individual fare as insufficient for the entire group when appropriate.
- The comparison can combine up to eight distinct provider listings, subject to confirmed passenger capacity, each fare's minimum passenger requirement, requested luggage capacity, and route-specific coverage when a route is entered.
- It shows combined published USD fare, per-passenger cost, total seats, minimum passenger count across the selected bookings, and large-bag capacity.
- It evaluates up to 24 capacity/value candidates and has a bounded search budget to keep the mobile app responsive. When the search budget is reached, the interface warns that results may not be globally optimal.
- Airport-transfer and accessible-transport quick actions filter the shared directory and also open a broader local web search. Selecting wheelchair-accessible transport requires the fare record to identify the wheelchair-accessible vehicle class.
- A directory listing represents one vehicle only. The app does not assume a provider can supply multiple vehicles, and it does not guarantee same-trip booking, airport fees, accessibility features, vehicle availability, or final prices. Confirm all details directly with each provider.
- Unknown prices and unconfirmed capacities are never treated as zero or assumed to fit.


- The trip screen can compare one suitable vehicle against combinations of up to four different provider listings.
- It shows combined verified USD fare and cost per passenger, plus total published passenger and large-bag capacity.
- Multi-vehicle options are only built from fares that have confirmed seat capacity, the requested luggage capacity, and route-specific coverage when pickup or destination is entered.
- Unknown prices and unconfirmed capacities are excluded from the group total rather than treated as zero or assumed to fit.
- The comparison uses distinct provider listings and does not assume a provider can supply multiple vehicles. Users must confirm that each provider can accept the same trip, coordinate pickup times, and honor the published fare.
- The result is a comparison of eligible published fares, not a live quote or availability guarantee.


## Wheelchair-accessibility comparison
- Fare records can state the number of wheelchair spaces (0–8) and boarding method (ramp or lift).
- Accessible vehicle fare records must identify the wheelchair-accessible vehicle class and a confirmed wheelchair-space count.
- A trip can request up to four wheelchair spaces. The public search excludes fares without enough confirmed spaces or a confirmed ramp/lift when this requirement is set.
- These fields are provider-supplied and owner-reviewed; they do not establish vehicle dimensions, wheelchair securement, transfer assistance, driver training, or current vehicle availability. Confirm those details with the provider.
- Apply the updated idempotent `schema.sql` migration to the existing database before relying on the new fields.

## Ride Finder AI web research
- The trip page includes a Ride Finder AI chat panel. It uses the OpenAI Responses API with the hosted web-search tool to research current provider pages and published fares, then displays source links and the check time.
- Configure `OPENAI_API_KEY` as a secret environment variable on the existing Render web service. Never put the key in GitHub, browser JavaScript, or a committed file. Optional `OPENAI_MODEL` defaults to `gpt-6.3-astra`.
- OpenAI API usage is billed separately from ChatGPT subscriptions and may incur API charges. The AI status endpoint reports whether the server key is configured without exposing it.
- Web search can find current published prices, but it does not create a live Uber/Lyft fare quote, verify a seat, or confirm a booking. The AI must label direct provider quotes, published prices, third-party listings, estimates, and missing prices separately. Live provider quotes require authorized provider APIs or booking integrations.
- The AI research endpoint is rate-limited and calls OpenAI only from the server. It does not expose API credentials to the browser.
