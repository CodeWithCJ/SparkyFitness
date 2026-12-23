# Food Provider Images

How food photos flow from an external provider into SparkyFitness, which providers actually supply them, and how to verify a provider yourself instead of guessing.

## Support matrix

| Provider          | Images?                    | How this was verified                                                                  |
| ----------------- | -------------------------- | -------------------------------------------------------------------------------------- |
| **OpenFoodFacts** | **Yes — working**          | Live API call, plus confirmed end-to-end in the app                                    |
| **Mealie**        | **Yes — working**          | Confirmed end-to-end against a live instance                                           |
| **Tandoor**       | **Yes — working**          | Confirmed end-to-end against a live instance                                           |
| **FatSecret**     | API supports it, but gated | Live API call with real credentials — see [FatSecret](#fatsecret) below                |
| **Nutritionix**   | Expected yes               | Official docs (`photo.thumb` / `photo.highres`); not yet verified live                 |
| **Yazio**         | Unverified                 | Code maps an image field; never tested against the live API                            |
| **Norish**        | Unverified                 | Recipe `image` is mapped and resolved against the instance URL; no instance to test on |
| **USDA**          | **No**                     | Live API call — the FDC response has no image fields at all                            |
| **SwissFood**     | **No**                     | Live API call — no image fields in the response                                        |

Treat every "unverified" row as unproven: mapping code reading an image field proves the plumbing, **not** that the upstream API populates it.

Mealie, Tandoor, and Norish are self-hosted, so their pictures sit on the user's own instance, often on a LAN address, behind an auth proxy or on plain `http`. A phone or browser cannot be expected to load them itself (#4031), so for these three providers the server fetches the picture:

- Search results and food details carry `/api/v2/food-provider-images/<providerId>?src=<path>&sig=<signature>` instead of the instance URL (`toProviderImagePath` in `utils/foodProviderImagePath.ts`, applied in `services/foodIntegrationService.ts`; contract in `shared/src/schemas/api/FoodProviderImage.api.zod.ts`). The route is `routes/v2/foodProviderImageRoutes.ts`; it needs a signed-in request and streams the picture without storing it. The answer may be cached by the browser for a day but varies on `Cookie`, `Authorization` and `X-API-Key`, so a different sign-in asks the server again. A picture on the provider's host whose path the route would refuse (`isFoodProviderImageSrc`) is dropped (`null`), never handed out as the instance URL.
- Saving a recipe as a food, or importing it as a meal (`services/recipeImportService.ts`), downloads that one picture into `uploads/` through the same fetch, so the saved copy no longer depends on the instance. If that download fails, the food or meal keeps the route path: the picture then still loads through the server, but only while the instance answers and only for people who can use the provider (anyone else gets a 404 and the app's placeholder), and it stops once the provider is pointed at another origin.
- A picture on another origin than the provider's base URL (a CDN, S3) stays a plain URL and takes the ordinary public-only download below.

One fetch path, `openProviderImage` in `services/foodProviderImageService.ts`, serves both the route and the save-time download, with the same rules as the provider's own API calls. It fetches only paths the server signed itself (`utils/foodProviderImageSignature.ts`: an HMAC over the provider id, the provider's origin and `src`, made in `toProviderImagePath` from the provider's own recipe answer), so someone who may use a shared or global provider cannot have it fetch or save other files from that host with the provider's credentials (a forged or stale path is a 403 `invalid_signature`), and a stored path stops working once the provider is pointed at another origin (scheme, host or port). The HMAC key is derived from `SPARKY_FITNESS_API_ENCRYPTION_KEY` with HKDF, so rotating that key also invalidates stored route paths. Further: the provider must be one the signed-in person can use (own, global or family-shared; anything else is a 404), the provider's credentials are sent (and only to the provider's origin; a redirect elsewhere is refused), private addresses are reachable only where the food-provider network policy allows them (`utils/foodProviderPolicy.ts`: admins, the admin toggle or `ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS`), `src` must be a path on the provider's origin, and only png, jpeg, gif and webp up to 10 MB are served. Errors are short codes (`provider_not_found`, `blocked`, `upstream_status`, `not_an_image`, `too_large`, `timeout`, ...) that never name the instance URL or key. For a provider the person does not own, the network policy is the stricter of the requester's and the owner's, so a shared provider cannot make an admin's view reach an internal host the owner may not. A picture URL on the provider's host but another scheme (Tandoor behind a TLS proxy answers `http://host/...` for `https://host`) is routed too; the path is still fetched from the provider's own origin. The upstream `Content-Length` is never forwarded: `fetch` decodes gzip/br bodies, so the declared size is the compressed one and would cut the picture short or desync the keep-alive socket.

**Older apps and older foods.** A mobile build from before this change shows no picture for these search results (it maps the path under `/uploads/foods/`); saving still works and the saved copy shows. Foods saved before this change keep their old instance URL (no backfill), and a re-import that matches one keeps its image (see below); the user page says so.

## The pipeline

A provider photo takes the same path regardless of provider:

1. **Provider mapper** sets `image_url` (and optionally `image_source_url` for a full-size variant) on the mapped food — for example `integrations/openfoodfacts/openFoodFactsService.ts`.
2. **Response schema** must declare the image keys. `NormalizedFoodSchema` in `SparkyFitnessServer/schemas/foodSchemas.ts` is a plain `z.object()`, so **any key it doesn't declare is silently stripped** from the search, barcode, and details responses.
3. **Search card** renders it — `FoodResultCard` resolves `images[]`, then the `imageUrl` prop, then `image_url`.
4. **Edit form** seeds the image picker. A provider result has no `images` array yet, so `useFoodForm` falls back to `image_source_url || image_url`.
5. **Save payload** sends the ordered `images` array. Both the create and update branches of `api/Foods/enhancedCustomFoodFormService.ts` must include it.
6. **Persistence** — `resolveImageInput` in `SparkyFitnessServer/utils/imageLocalizer.ts` normalizes `images` / `image_url` / `image_source_url` into one array.
7. **Localization** — after commit, `localizeImages` downloads remote `http(s)` URLs into `/uploads/foods/<id>/` and rewrites the column. A provider route path (`/api/v2/food-provider-images/...`) is downloaded through `openProviderImage` as the signed-in person; every other URL goes through the public-only guard. Failures are non-fatal and leave the URL or route path in place (a route path then loads only while the instance answers and only for people who can use the provider, as described above). Both `createFood` and `updateFood` in `models/food.ts` do this, and a recipe-import meal does it after its transaction commits (`mealRepository.localizeMealImages`).

Every hop must carry the field. A break at any one of them looks identical from the UI: no image.

### Re-importing an existing food

`createFood` in `services/foodCoreService.ts` de-duplicates by barcode and by provider external id. When a match is found it returns the existing row through `refreshExistingExternalFoodMetadata`, which **backfills the provider photo only when the stored food has none**. An image already on the food is the user's and is never overwritten.

This means a food imported while images were broken will pick one up on re-import, without needing to be deleted first.

### The MCP / assistant path

Foods logged through the MCP server or the in-app assistant do **not** use the web form's save path. `log_external_food` in `ai/tools/foodTools.ts` builds its own `createFood` payload field by field, so image keys have to be listed there explicitly — the same trap the web create branch fell into.

MCP and the chatbot share one tool registry (`routes/mcpRoutes.ts` mounts it via `registerRegistryTools`), so a fix in `foodTools.ts` covers both surfaces at once.

`create_food` is deliberately excluded: it exists for custom and AI-estimated foods that have no provider and therefore no photo.

When adding any new food-creation entry point, prefer passing the mapped provider object through rather than re-listing fields. Every image bug so far has been a hand-enumerated payload quietly omitting `image_url`.

## FatSecret

FatSecret images require **three** things, and all three must line up:

1. **Premier OAuth scope.** `getFatSecretAccessToken` defaults to `basic`. `getFatSecretNutrients` requests `premier` first and falls back to `basic` on failure, so Basic-plan installs keep working and simply get no photo. A failed premier attempt is cached per credential for an hour so Basic accounts don't repeat the handshake on every enrichment call.
2. **The `include_food_images=true` parameter.** Without it the API returns no image element regardless of plan. This applies to `food.get.v4` and to `foods.search` v3/v5 alike.
3. **The images add-on enabled on the account.** This is the one that cannot be solved in code. FatSecret's docs state: _"Requires separate premier offering, please contact us in order for this feature to be enabled for your account."_

On the plan comparison page, **Food images** and **Allergens and Dietary Preferences** both carry a `**` footnote. Those two features are withheld until FatSecret provisions them, even on Premier Free.

A quick way to tell whether an account is provisioned — request all three premier flags at once:

- `include_sub_categories` returning `food_sub_categories` proves the premier scope is working.
- `include_food_images` and `include_food_attributes` coming back empty **while sub-categories work** means the account is missing the `**` add-ons, not that the request is wrong.

SparkyFitness calls the **v1 `foods.search`** method, whose response has no image fields at all — it does not accept `include_food_images`. (The newer v3/v5 `foods.search` do accept it under the premier scope; we do not use them, see the warning below.) So a search result only gains an image through the detail-enrichment call, `applyDetailToItem` in `services/externalFoodSearchService.ts`, which fetches `food.get.v4` per result. Only the top `ENRICH_SYNC_COUNT` results are enriched, so images can only ever appear on those.

::: warning
Do not migrate the search to `foods.search.v5`. It requires premier scope and hard-fails for Basic accounts with `Missing scope: scope 'premier'`, and it returns no images that `food.get.v4` doesn't already return.
:::
## Verifying a provider yourself

Read the mapper, then **call the real API** — the two answer different questions.

```bash
# OpenFoodFacts: the fields= list is mandatory, images are omitted without it
curl -s -A "SparkyFitness/1.0 (https://github.com/CodeWithCJ/SparkyFitness)" \
  "https://world.openfoodfacts.org/cgi/search.pl?search_terms=nutella&search_simple=1&action=process&json=1&page_size=1&fields=product_name,image_front_url,image_url"

# USDA: confirms there is nothing to map
curl -s "https://api.nal.usda.gov/fdc/v1/foods/search?query=cheddar&pageSize=1&api_key=DEMO_KEY"
```

For an OAuth provider, fetch a token first, then request one known food and grep the raw JSON for `image`. Testing a provider's **own documentation example food id** is the strongest check available: if their docs show images for that id and your call doesn't, the difference is account entitlement, not code.


## Diary entries own their photo

A diary entry does not display the food's photo live. It snapshots it, exactly
as it snapshots nutrition:

- `models/foodEntry.ts` copies the food's `images` onto `food_entries.images`
  when the entry is logged, and `models/foodEntryMealRepository.ts` does the
  same from the meal template.
- Editing the food afterwards therefore does **not** change past entries.
  `POST /foods/update-snapshot` is the only thing that refreshes them, and it is
  opt-in — both clients ask "Update past entries?" after a save.
- Migration `20260814000000_backfill_diary_entry_images_from_parent.sql`
  backfilled rows logged before this behaviour existed. The photo an old entry
  was *originally* logged with is unrecoverable — it was never stored — so the
  backfill stamps the parent's current image. It freezes history going forward
  rather than restoring it.

### Telling an inherited photo from a diary-set one

Both live in `food_entries.images`, so they are distinguished by upload
directory rather than a flag. `finalizeUploadedImages` writes
`/uploads/<domain>/<entityId>/<file>`, so:

- `/uploads/foods/…`, a remote provider URL or a provider route path
  (`/api/v2/food-provider-images/…`) — inherited at log time. A sync may
  refresh it. A route path is replaced by the local copy once it is saved:
  after the background download, the entries (and logged meals) the saving
  person can edit (their own, and those of anyone whose diary they manage)
  that still hold exactly the food's pre-download value are moved to it, even
  when the food or meal itself was edited meanwhile. Rows in a diary the saving
  person cannot edit keep the route path: other people's rows logged from a
  shared food or meal, and a meal someone copied into their own diary through
  a family grant that does not also let the saving person manage theirs (a
  one-way grant). Moving those would mean writing another person's diary
  outside row-level security; `tests/diaryImageSnapshotLock.integration.test.ts`
  checks both the one-way and the two-way case. A diary write in flight at that
  moment is waited for: it holds a shared advisory lock per food or meal from
  before it reads the pictures until it commits, and the save takes it
  exclusively (`models/diaryImageSnapshotLock.ts`; not `SELECT ... FOR SHARE`,
  which RLS refuses on a food or meal the person may only read). "Update past
  entries" with photos (`updateFoodEntriesSnapshot`) is such a write too: it
  holds the same lock and reads the food's pictures inside its transaction,
  not the value the caller read before, so it never puts the route path back
  over a copy the save just handed out. The key is
  the lowercased id, since PostgreSQL compares uuids regardless of case. The
  bulk food import saves its copies through the same write. The reviewed
  family copy reads the template in a SERIALIZABLE snapshot, which a lock
  taken inside it cannot make newer, so it takes its templates' locks on the
  connection before BEGIN and releases them after COMMIT; a meal relinked to
  another template in between is refused (409) and the copy can be retried.
  This is best
  effort: when the download fails, or the update of the diary rows fails
  (logged; the food's or meal's own update is kept), those rows keep the
  route path and depend on the provider as described above.
- `/uploads/food_entries/…` — the user chose this photo for this entry. A sync
  must never touch it.

`updateFoodEntriesSnapshot` in `models/foodMisc.ts` encodes exactly that with a
`NOT EXISTS … LIKE '/uploads/food_entries/%'` guard. If upload paths are ever
restructured, that guard has to move with them.

### Deleting images that history still uses

Because entries store the food's path rather than a copy of the file, dropping
an image from a food would delete a file past entries still render.
`removeOrphanedImages` checks `food_entries` / `food_entry_meals` for the path
first and keeps the file when it is still referenced — and keeps it on any error
too, since an unreferenced file on disk is cheaper than a broken thumbnail in
someone's history. For a food's or saved meal's own folder the check
also asks the food or meal itself, and the check and the unlink run under the
same exclusive picture lock as the background save
(`models/diaryImageSnapshotLock.ts`): that save can land the same bytes on the
same file name and hand it out again, so it must come wholly before or after
the cleanup. The save checks its copy is still on disk under that lock and,
if the cleanup removed it first, writes nothing and keeps the original value,
which still loads.

A saved file never changes either. `downloadImage` writes to a temporary file
of its own and moves it into place, and the saved name carries a hash of the
picture's address and of its bytes (`<name>_<address hash>_<bytes hash>.<ext>`).
The same picture saved again lands on the same file with the same bytes; a
picture changed at the source under the same address gets a file of its own, so
an older entry still shows what was logged. Two saves of the same address still downloading at
once (the picture picked again before the first save finished) both fetch that
address; the one that writes first moves the food and the entries holding the
address, and the other finds nothing left to move. The food and its entries
always end on the same file.

Food *deletion* was already safe: the food is either hard-deleted along with its
entries, or hidden (`is_quick_food`) with its row and images intact.

## Gotchas

- **Search a branded product, not a dish.** "chicken pasta" returns generic entries that have no photo on any provider. Use `nutella`, `oreo`, or a specific packaged item to actually exercise the image path. Absent images there mean the food has no photo upstream, not that something is broken.
- **Restart the server** after changing provider code — integration services are server-side.
- **`NormalizedFoodSchema` strips undeclared keys.** Adding a new image-ish field to a mapper without declaring it in the schema means it will never reach the client.
- Local uploads are stored server-relative (`/uploads/foods/<id>/...`); provider images that failed to download stay absolute, and a self-hosted provider picture is a route path (`isFoodProviderImagePath`), a third form. `resolveFoodImageSrc` in the frontend handles all three.
