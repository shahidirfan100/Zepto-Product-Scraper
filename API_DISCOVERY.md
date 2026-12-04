# Zepto API Discovery

Last verified: 2026-11-25.

Read this file before changing request code. It records what the live site actually does, which
requests work, and how each failure looks. The actor is built around these facts, so guessing at
new endpoints or headers usually makes reliability worse.

## Selected source

- Current desktop and lite search endpoint:
  `GET https://bff-gateway.zepto.com/search-federator-service/api/v1/search?query=...&mode=SHOW_ALL_RESULTS&pageNumber=N`
  (lite uses the same path on `bff-gateway.zeptonow.com`).
- The older `POST .../user-search-service/api/v3/search` endpoint is still seen in some sessions and
  remains supported. The actor captures whichever one the page actually calls.
- Request body for the older endpoint: `{"query": "...", "pageNumber": 0, "mode": "SHOW_ALL_RESULTS", "userSessionId": "..."}`.
  The federator endpoint uses query parameters and has no body.
- Response: JSON with a `layout` array of widgets. Product cards live in `PRODUCT_GRID` /
  `SEARCHED_PRODUCTS` widgets at `data.resolver.data.items[].productResponse`.
- Pagination: `pageNumber` in the body or URL. `nextPageParams.pageNumber` usually points at the
  next page. `hasReachedEnd` marks the last page. Page sizes vary (30 on page 0, 21-30 on later
  pages in testing).
- Auth: no API key or account. Access is gated by AWS WAF plus per-session request headers. The
  browser obtains both, then the page's own `fetch` replays the request.

Both storefronts return the same payload shape and field set. The desktop host is tried first. The
lite host is the fallback when the desktop session fails without a login wall, because a wall follows
the exit IP.

## Why this source

- It returns the same data the rendered page uses, including brand, category, package, prices,
  stock, ratings, and images. DOM parsing loses fields and breaks when markup changes.
- The response shape is stable across pages and queries.
- Page requests are fast once the session exists (about 0.6 to 1.5 seconds per page).
- A rendered-page fallback exists if replay breaks, so the actor can still finish.

## Request flow

Desktop variant:

1. Launch Firefox headless with the configured proxy.
2. Open the search URL directly. The search page solves the AWS WAF challenge, sets the
   `aws-waf-token` cookie, and resolves a delivery store from the request IP. The homepage warm-up
   was removed on 2026-11-25: a cold search page produced the same session in 8.9 to 22.4 seconds
   across two runs and never needed the extra navigation.
3. If the page shows an unserviceable store, set the `user_position` cookie to the fallback Indian
   location and load the search page once more. The store is then resolved from those coordinates.
4. Capture the search XHR URL, HTTP method, request headers, request body, and page 0 JSON. The
   capture is identified by the payload shape and `SEARCHED_PRODUCTS` widgets, not by a hardcoded
   path.
5. Keep the browser open and replay page 1..N with the page's own `fetch`, using the captured
   headers and the same HTTP method and pagination style.
6. If replay is rejected or unusable, scroll the open page. The site then fires its own page
   requests with fresh signatures, and the actor reads those responses.
7. If the captured endpoint rejects a page, retry that page through the older v3 POST endpoint with
   the same headers. This often works when the federator GET asks for a login.
8. A login wall follows the exit IP. On a wall the actor does not try the other storefront on the
   same IP; it moves straight to a new exit IP. With Apify Proxy configured (the input default is
   residential, any country), each attempt calls `newUrl()` for a fresh exit IP, up to four attempts.
   Without a proxy, the direct IP is followed by three Apify residential proxy URLs. A fixed
   `proxyUrls` list cannot rotate and is used as-is.

Lite variant:

1. Launch Firefox with a mobile Safari user agent and a 390x844 viewport.
2. Open `https://lite.zeptonow.com/search?query=...`.
3. The lite page sets its own guest session and store cookies. The search XHR goes to
   `bff-gateway.zeptonow.com` and returns the same `layout` payload.
4. Capture and replay the same way.

The actor tries the desktop variant first, then the lite variant. A login wall skips the other
storefront because the wall follows the exit IP, so the actor moves to a new IP instead. The lite
variant is used when the desktop variant fails without a wall (no serviceable store, or no product
data). If the current session later expires, the refresh keeps the variant and location that were
working.

## Storefront variants

| Variant | URL | User agent | API host | Store behavior |
|---|---|---|---|---|
| desktop | `https://www.zepto.com/search?query=...` | Firefox default | `bff-gateway.zepto.com` | Store from IP geolocation |
| lite | `https://lite.zeptonow.com/search?query=...` | iPhone Safari 18.5 | `bff-gateway.zeptonow.com` | Sets its own store cookies on load |

Evidence from live testing on 2026-11-06:

- The search call moved from the v3 `user-search-service` POST to the federator GET. The rendered
  page still returned products, but an actor listening only for the old path captured nothing. This
  was the main cause of intermittent "Search page returned no product data" failures.
- From a non-India IP, the homepage returned no serviceable store. Setting `user_position` to
  Bengaluru (`12.96902, 77.75395`) produced a serviceable store and 30 products on page 0.
- The desktop storefront still answered `299 LOGIN_REQUIRED` on some attempts even after the
  location fallback. The lite storefront returned 30 products in the same run.
- The lite payload had the same top-level keys and the same `PRODUCT_GRID` / `SEARCHED_PRODUCTS`
  nesting. Brand, pack, price, rating, and description were all present.
- GET replay worked immediately with the captured headers: page 0 and page 1 both returned 30
  products. Replaying the same headers minutes later returned `299 LOGIN_REQUIRED`, so the session
  is short lived and must be used promptly.
- The lite storefront does not need the desktop store-selection step. It sets `marketplace` and
  `serviceability` cookies during load.
- The lite run used two different `store_id` values across pages, while desktop runs kept one. Prices
  can therefore mix stores on lite. Keep desktop first for consistent pricing and use lite as the
  recovery path.

Evidence from live testing on 2026-11-13:

- The `299 LOGIN_REQUIRED` wall is decided per exit IP, not per storefront or per browser. The same
  desktop search URL returned `200` with 30 products from a residential IP while an Apify cloud run
  was walled on both `zepto.com` and `lite.zeptonow.com` minutes earlier. Rotating the exit IP is
  therefore the only recovery that changes the outcome; changing the storefront, user agent, or
  location does not.
- Setting a delivery location before the first search is not required from a non-India IP: the site
  resolved a serviceable Bengaluru store (`storeServiceableResponse.serviceable: true`) and sent
  `lms/api/v2/get_page` with `latitude=12.96902&longitude=77.75395` on its own.
- A walled guest session holds no cookies worth replaying. `x-amzn-waf-action` was absent and the
  search XHR answered `299`, so the v3 recovery has nothing to reuse unless `get_page` captured a
  cookie first.

## Header requirements

Replay works only with the captured session headers. The values are short lived, produced by the
page, and must never be hardcoded.

Required in practice:

- `cookie` (includes `aws-waf-token`, `device_id`, `session_id`, `csrfSecret`, `XSRF-TOKEN`)
- `request-signature`
- `x-csrf-secret`
- `x-xsrf-token`
- `store_id`, `storeid`, `store_ids`, `store_etas`
- `device_id`, `deviceid`, `session_id`, `sessionid`
- `app_version`, `appversion`, `platform`, `app_sub_platform`, `tenant`, `source`
- `marketplace_type`, `x-timezone`, `compatible_components`

Not required: `user-agent`, `accept`, `accept-language`, `accept-encoding`, `sec-fetch-*`,
`sec-ch-*`. The actor drops those and lets the browser supply a coherent set.
`content-type` is sent only for POST replays; the federator GET has no body.

Tests that established this:

| Header set | Page 0 | Page 1 | Result |
|---|---|---|---|
| Full captured set | 200 | 200 | Works |
| Captured set minus `request-signature` | 429 | 429 | Signature is required |
| Captured set minus browser fingerprint headers | 200 | 200 | Works, cleaner fingerprint |
| Cookie only, no app headers | 429 | 429 | App headers are required |

`request-signature` changed on each page request in testing, but replaying page 1 with the page-0
signature still returned 200. The server does not appear to bind it to the body or page today. Keep
reusing the captured set, but do not assume this will always hold. The browser fallback covers the
case where it changes.

The captured session is short lived. Replaying the same headers a few minutes later returned
`299 LOGIN_REQUIRED`, so replay page 1+ immediately after capture.

## Browser fetch replay

Pages 1..N are fetched with the browser's own `fetch` from the open Firefox page, not with a separate
HTTP client. The browser already holds the WAF token, cookies, TLS fingerprint, origin, referer, and
`sec-fetch-*` headers, so replay uses the same network identity that passed the challenge.

- GET federator: set `query`, `mode`, and `pageNumber` in the URL and send no body.
- POST v3: send `{"query","pageNumber","mode":"SHOW_ALL_RESULTS","userSessionId"}`.
- Drop `cookie`, `user-agent`, `accept-language`, `origin`, `referer`, `sec-*`, `host`, and
  `content-length` from the captured headers; the browser supplies them.
- Keep `store_id`, `storeid`, `request-signature`, `x-csrf-secret`, `x-xsrf-token`,
  `marketplace_type`, `x-timezone`, `compatible_components`, and the app/device headers.

Verified live on 2026-11-06: federator page 1 returned 200 with 30 products, v3 page 0 returned 66
products, and v3 page 1 returned 36 products from the same page context. This replaced the earlier
impit TLS-profile matrix; browser fetch avoids TLS fingerprint mismatches and profile-specific
connection resets.

## Failure map

| Symptom | Meaning | Actor response |
|---|---|---|
| HTTP `202` with `x-amzn-waf-action: challenge` | WAF challenge on the request. The token is missing, expired, or bound to a different session. | Refresh the browser session, then retry the page. |
| HTTP `299` with `{"error_code":"LOGIN_REQUIRED"}` | The guest session is not authenticated, expired, or the IP is being asked to log in. | Recover page 0 through the v3 POST endpoint. On setup, move straight to a new exit IP (up to four attempts with a rotating Apify Proxy pool, or three Apify residential URLs when no proxy is configured); the other storefront is not tried on a walled IP. Mid-run, refresh the session on a fresh exit IP. |
| Search page renders products but no XHR is captured | The search microservice path changed (v3 -> federator) or the request was not XHR/fetch. | Detect the response by payload shape and `SEARCHED_PRODUCTS` widgets, not by URL. |
| Replay returns `400` or `405` | Replay used the wrong HTTP method or sent a body to a GET endpoint. | Match the captured method and pagination style: GET query parameters or POST JSON body. Fall back to the v3 POST endpoint. |
| HTTP `429`, empty body | Missing or invalid signature/CSRF headers, not simple rate limiting. | Refresh the session. |
| HTTP `429` with a JSON body | Rate limited. | Bounded backoff, then retry. |
| HTTP `401` or `403` | Session rejected. | Refresh the session. |
| HTTP `5xx` | Upstream failure. | Bounded retry with backoff. |
| Connection reset / `ECONNRESET` / timeout | CDN or TLS connection dropped. | Retry, then refresh the session if it continues. |
| HTTP `200` with no `layout` | Response shape changed or a partial body was returned. | Stop the structured path and use the rendered-page fallback. |
| HTTP `200`, `pageProductCount: 0`, `totalProductCount: 0` | The query has no results. | Stop and fail with a clear message if nothing was saved. |
| Page shows `Sit Tight` or `Coming Soon` | No serviceable store for the request IP. | Apply the Indian `user_position` location fallback, then try the lite variant. If both fail, fail with the store message. |
| Page shows a CAPTCHA or access-denied page | Browser challenge escalation. | Try the other storefront, then the automatic residential proxy fallback (when no proxy was configured). If it still fails, fail with a proxy hint. |

## Failure log

- 2026-11-25, build 1.0.21: five cloud runs with the default input and the default Apify residential
  proxy all succeeded on the desktop storefront with 20 products each. Session setup took 20.6 to
  32.8 s, down from 35 s before the homepage warm-up was removed. No run hit a login wall, so the
  four-exit rotation was not exercised in this batch. First test run: `4G4cnZwx18UvbFbCX`.
- 2026-11-25: a cold search page with no homepage warm-up returned the federator GET with 30
  products. Two runs captured the session 8.9 s and 22.4 s after navigation. Replay returned 30
  products per page for pages 1 to 5 at 1.0 to 1.7 s per page, and page 5 still returned 200 after a
  90 s pause. Setup is the flaky part, not pagination or session lifetime. The homepage warm-up was
  removed, the capture wait was raised from 12 s to 20 s, and the session budget from 120 s to 180 s.
- 2026-11-25: a walled IP cost two browser launches because the actor also tried the lite storefront
  on the same walled IP, and the 120 s budget ran out after about two IPs. A wall now skips the other
  storefront and moves to a new exit IP, and the route list has four attempts instead of three.
- 2026-11-13: a cloud run was walled on the direct IP, on both storefronts, and again on the first
  Apify Indian residential IP. The run was aborted after two minutes with no data. The wall follows
  the exit IP, so the actor now retries on two residential proxy URLs before failing.
- 2026-11-13, build 1.0.17: the same wall appeared on one cloud run and the lite storefront recovered
  it in the same run (`saved=60`, three pages). The wall is per session, not permanent.
- 2026-11-06, builds 1.0.12 and 1.0.15: 3 of 38 runs failed during session setup. Two were
  `LOGIN_REQUIRED` on the direct IP for both storefronts; one was a datacenter proxy that never
  rendered the storefront (`Search page returned no product data`). No run failed after a session had
  been captured.
- 2026-12-04: cold HTTP probes to `https://www.zepto.com/search?query=Chocolate` and the federator
  API both returned HTTP 202 with `x-amzn-waf-action: challenge` and an empty body. Symptom: no data
  without a browser. Cause: WAF challenge; confirmed again today, so the browser-captured session is
  still the only evidence-backed source. Fix: none needed to the request contract; kept the browser
  replay path and recorded the probe as the reason a standalone HTTP client cannot replace it. Check:
  `isWallText` and the capture listeners are covered by `test/session-routes.test.js`.
- 2026-12-04: setup could report `Search page returned no product data` when an unrelated XHR
  returned any `error_code` before the real search XHR. Cause: `waitForCapture` started its 1.5 s
  abort timer on every error code, so a slow-but-valid capture was cut short. Fix: the timer now
  starts only on `LOGIN_REQUIRED`, which is the documented warm-up/wall signal. Check:
  `isWarmupLoginError` unit test asserts that other error codes do not trigger the abort.
- 2026-12-04: a `429` with a `Retry-After` header was retried on the actor's own fixed backoff.
  Cause: the header was never read from the in-page response. Fix: `Retry-After` seconds are parsed
  and used for the transient page wait, capped at `MAX_RETRY_DELAY_MS` (8 s). Check:
  `parseRetryAfter` unit test covers numeric, capped, zero, and malformed values.
- 2026-12-04: one malformed product could abort a whole page before any batch was pushed. Cause:
  `mapProductItem` ran outside a per-item guard. Fix: the mapping is wrapped in `try/catch`; a bad
  item is warned and skipped. Check: lint passes and the batch test input still returns products.
- 2026-12-04: setup could outlive the shared 180 s budget when a navigation finished near the
  deadline. Cause: `waitForCapture` used the full 20 s wait regardless of time left. Fix: the wait is
  now clamped to the remaining budget with a 1 s floor. Check: session budget is still checked before
  every variant/attempt in `setupSessionWithRetry`.
- 2026-12-04, verification: `npm start` could not complete on this machine (no valid Apify Proxy
  password, pinned Firefox build missing), so verification moved to the Apify cloud. Push of build
  `1.0.22` (actor `5hYmprzeTSnceJWSE`) succeeded. Two cloud runs on that build both returned
  `SUCCEEDED` with 20 products: run `xeb2jjYFBDgPBAnZf` with the local test input
  (`query=Chocolate`, `results_wanted=20`) in 38 s, and run `8jsWIlEjgAz1Iw7Ew` with empty input in
  46 s, which confirms the schema default resolves a search. Check: dataset counts 20 and 20 in
  datasets `eGDR26W9TZ39TLjEO` and `IzuoSgmiwGYuFbeMH`.

## Diagnostics when a run fails

1. Read the run log for the first warning. Only terminal errors and genuinely degraded conditions log
   at `WARN`; recovery steps log at `DEBUG`, so set `APIFY_LOG_LEVEL=DEBUG` to see them. A `WARN`
   `Session setup failed` or `Page N rejected` is real trouble. `No serviceable Zepto store for this
   IP; retrying with an Indian delivery location`, `Direct IP could not open a search session;
   retrying with an Apify residential proxy`, `Proxy exit N could not open a search session`,
   `Residential exit N could not open a search session`, and `login walled IP, trying a new exit IP`
   are normal recovery/rotation steps.
2. Check whether the failure is `299` (guest session) or `202`/`429` empty (WAF or headers). The log
   records the HTTP status. `(same IP, no retry)` means the attempt was deterministic, so the actor
   moved to the next storefront or the next exit IP instead of repeating it. A `login walled IP`
   line means the actor skipped the other storefront and rotated the exit IP.
3. If every route was login-walled, the run cannot recover: the wall follows the exit IP. Use a
   residential proxy the actor can rotate (pin `apifyProxyCountry: IN` for an Indian store), or retry
   later. A walled `299` also means the v3 recovery had nothing to replay; the log says
   `v3 recovery skipped: the page wall left no captured cookie.`
4. Confirm the endpoint path still exists. The actor uses the URL it captured from the page, so a
   path change inside the site is picked up automatically. A hardcoded path is only mentioned in
   docs. If the page renders products but no request is captured, compare the live network tab with
   the payload guard in `attachCaptureListeners`.
5. Confirm the captured request method. Federator search is a GET with query parameters; the older
   v3 endpoint is a POST with a JSON body. Replaying one in the other shape returns `400`/`405`.
6. Confirm the response still has `layout[].data.resolver.data.items[].productResponse`. If the
   widget nesting changed, the generic fallback still finds `product` + `productVariant` nodes, but
   inspect the payload before changing the extractor.
7. Re-run the actor with `max_pages: 1` and `results_wanted: 5`. If that succeeds, the session
   works and the problem is pagination. If it fails, the problem is session setup.
8. Check the input. `query` wins over `startUrl`. A `startUrl` without a `query` parameter falls back
   to the default search URL.

## Response shape

- `layout[]`: ordered widgets. `PRODUCT_GRID` and `SEARCHED_PRODUCTS_*` widgets hold products.
- `pageProductCount`: products on this page.
- `totalProductCount`: total matching products.
- `currentPage`: page index.
- `hasReachedEnd`: last page flag.
- `nextPageParams.pageNumber`: suggested next page.
- Product entry: `productResponse` with `objectId`, `id`, `storeId`, `product`, `productVariant`,
  `mrp`, `sellingPrice`, `discountedSellingPrice`, `discountAmount`, `discountPercent`,
  `availableQuantity`, `outOfStock`, `superSaverSellingPrice`, `zeptoPassPrice`,
  `productCardTags`, `primaryCategoryName`, `primaryCategoryId`, `primarySubcategoryId`.
- `product`: `id`, `name`, `brand`, `countryOfOrigin`, `manufacturerName`, `description`,
  `howToUse`, `primarySubcategory`.
- `productVariant`: `id`, `formattedPacksize`, `packsize`, `unitOfMeasure`, `weightInGms`,
  `maxAllowedQuantity`, `shelfLifeInHours`, `fssaiLicense`, `images[]`, `ratingSummary`.

All prices are paise. The actor divides by 100 and drops non-positive optional prices.

Sponsored brand carousels also contain `productResponse` objects nested under a brand item. Reading
only `PRODUCT_GRID` items avoids adding those to the dataset. A recursive fallback exists only for a
changed payload shape and stops descending once it matches a product node.

## Rejected candidates

- Cold HTTP to the search API without a browser session: `202` challenge. The WAF needs a real
  browser to solve its challenge. Re-probed on 2026-12-04 on both `www.zepto.com` and
  `bff-gateway.zepto.com`: still `202`, empty body, `x-amzn-waf-action: challenge`.
- Replacing the in-page `fetch` with a standalone HTTP client (impit or got-scraping) and building a
  TLS-profile matrix: not applicable. There is no standalone HTTP client in the actor to replace,
  and a cold client cannot reach the payload before the WAF is solved. Profiles `chrome` and
  `firefox` are documented for impit, but neither is evidence that it can answer this challenge, so
  claiming a winning row would be invented. The actor keeps one browser session per run and replays
  pages through that page's own `fetch`.
- Search page HTML without JavaScript: the SPA shell only, no product data.
- `_next/data` route: no build data is exposed for these pages.
- `www.zeptonow.com`, `shop.zeptonow.com`, `bff-gateway.zeptonow.com` at the root: same WAF
  challenge as the desktop host. The root is not usable, but the lite storefront paths are.
- `lite.zeptonow.com`: not rejected. It is the selected fallback and returns the same payload with a
  mobile Safari user agent. See the storefront variants section.
- `api.zepto.com` and `api.zepto.co.in`: every probed path returned `404` with an empty body. They
  are not the mobile search surface.
- `cdn.zeptonow.com`: image CDN only.
- Zepto MCP (`mcp.zepto.co.in`): requires OAuth with an Indian mobile number. Not usable for an
  unattended Actor.
- Third-party APIs (Upscrape, Scrape.do, Bright Data): they work, but they need a paid key and add a
  dependency the Actor does not need.
- DOM-only parsing: it works but loses fields and is fragile. It is used only as a fallback.

## Session lifetime and pacing

- The WAF token and session headers lasted at least 90 seconds in testing (2026-11-25: page 5 still
  returned 200 after a 90 s pause), not hours. A run that finishes in under about two minutes
  usually needs one session.
- The captured session can still expire mid-run. A long run may need a session refresh; the actor
  does that automatically.
- The actor does not slow successful requests. Backoff is limited to retries.
- Each run reuses one proxy URL for both the browser and its fetches so the store and IP stay
  consistent. A mid-run proxy rotation would change prices and availability.

## Store and location

- The delivery store normally comes from Zepto's IP geolocation. Datacenter and non-India IPs often
  resolve no serviceable store.
- When no store is serviceable, the actor sets the `user_position` cookie to
  `{"latitude":12.96902,"longitude":77.75395}` (Bengaluru) and reloads the search page. The
  unserviceable state is detected from the page text, so no homepage visit is needed. The cookie is
  set before navigation on later attempts and applies to both `zepto.com` and `zeptonow.com`.
- This fallback is used only after the natural IP attempt fails, so a run from a good Indian IP
  keeps its own store. When the fallback is used, the log says
  `No serviceable Zepto store for this IP; retrying with an Indian delivery location`.
- Prices, stock, and delivery estimates belong to the resolved store. The dataset records `store_id`
  so rows from different runs can be compared correctly.
- An Indian residential proxy changes the store. With the location fallback, a proxy is optional for
  getting data, but an Indian residential proxy still gives the most accurate local pricing.
- The input default routes through Apify residential proxies of any country, because Zepto's login
  wall is per exit IP and datacenter IPs are walled more often. Pin `apifyProxyCountry: IN` for Indian
  exits. Turning the proxy off is supported and free, but a direct run is more likely to hit
  `LOGIN_REQUIRED`.
- Datacenter proxy IPs are often blocked by Zepto's WAF or login wall. Prefer residential when a
  proxy is required.
- There is no location input in the current contract. Adding one would require replicating the
  site's address flow, which is a separate project.

## Reproduction notes

The discovery scripts used to verify this file were temporary and are not part of the actor. To
re-check the live behavior, use the actor itself with a small input and read the log. For raw
inspection, open the search page in Firefox, watch the Network tab for the search request (federator
GET or v3 POST), and compare the request headers with the list above.
