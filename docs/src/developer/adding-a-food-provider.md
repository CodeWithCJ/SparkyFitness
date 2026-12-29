# Adding a Food Provider

This guide explains how to add a new external food database to SparkyFitness using the generic food provider framework.

## Architecture

Food data sources in SparkyFitness provide search, nutritional detail lookups, and optional barcode matching.
The provider framework decouples provider implementations via a clean adapter contract:

```
SparkyFitnessServer/integrations/foodProviders/
  types.ts           FoodProviderAdapter, ProviderCallContext, MappedProviderFood
  registry.ts        FOOD_PROVIDER_ADAPTERS mapped type registry
  httpClient.ts      providerFetchJson (safe logging, SSRF protection, Zod validation)
  per100gMapper.ts   buildPer100gFood (scales 100g base into portion variants)
  detailCache.ts     24h in-memory LRU cache to respect vendor rate limits
```

## Adding a Provider in 5 Steps

### 1. Register Type in `@workspace/shared`

In `shared/src/constants/foodProviderTypes.ts`:

- Add provider ID to `FOOD_PROVIDER_TYPES`.
- Add an entry in `FOOD_PROVIDER_REGISTRY` configuring display name, shortName, credentials type (`'none'`, `'api_key'`, `'app_id_and_key'`, `'base_url_and_key'`), portalUrl, apiKeyUrl, and optional `foodPageUrl`.

### 2. Implement the Server Adapter

Create `SparkyFitnessServer/integrations/<name>/<name>Service.ts` implementing `FoodProviderAdapter`:

- `search(ctx, query, page, pageSize)`: queries vendor search endpoint, returns items with `PARTIAL_SERVING_DATA`. Never enrich every row with a detail call during search (protects API quota).
- `getDetails(ctx, externalId, opts)`: fetches full nutritional profile, mapped via `buildPer100gFood`, with results cached in `foodProviderDetailCache`.
- `lookupBarcode(ctx, barcode)` (optional): returns matching food or null.

Register the adapter in `SparkyFitnessServer/integrations/foodProviders/registry.ts`. TypeScript's mapped type requires all registered provider types to have an adapter.

### 3. Add Database Migration

Create an idempotent migration in `SparkyFitnessServer/db/migrations/<timestamp>_add_<name>_provider_type.sql` inserting a row into `external_provider_types`:

- `categories = ARRAY['food']`
- `required_fields`, `field_labels`
- `is_strictly_private = FALSE`
- `supports_barcode = TRUE` (if supported)

### 4. Automated Tests

- Write unit tests in `SparkyFitnessServer/tests/<name>Service.test.ts` using recorded sanitized fixtures (strip API keys).
- Add a test case to `tests/chatbotToolsFood.test.ts` verifying tool invocation.
- Ensure `tests/foodProviderRegistry.test.ts` passes.

### 5. Frontend & Documentation

- Add English localization keys in `SparkyFitnessFrontend/public/locales/en/translation.json` under `settings.foodProviders.<name>`.
- Create user-facing documentation in `docs/src/features/settings/<name>.md`.
- Update `docs/src/features/settings/external-providers.md` and `docs/src/developer/food-provider-images.md`.

## Catalog-backed sources (mass imports, #3478)

A file-only database (no query API, like the BLS) does not get a live adapter. It is imported by an admin into the shared catalog tables `system.food_catalog_sources` / `system.food_catalog_items` (migration `20261218210000_add_food_catalog.sql`) and served through the generic catalog adapter `createCatalogAdapter(sourceKey)` in `SparkyFitnessServer/integrations/foodProviders/catalogAdapter.ts`. Fineli (#2244) is the second source, uploaded by the admin because its site refuses automated downloads. Matvaretabellen (#4657) is the third: its API only returns whole tables, so the server downloads them (`integrations/foodProviders/catalogDownload.ts`, the guarded download it shares with the BLS; its importer writes several files next to each other) and its dialog leaves out `texts.upload`. A new catalog source needs: its provider type in `shared/src/constants/foodProviderTypes.ts`, one registry line `bls: createCatalogAdapter('bls')` style in `integrations/foodProviders/registry.ts`, a parser passed to `createCatalogImporter` (`services/catalogImportService.ts`, which owns the lock per source, staging, the release switch and delete; see `services/fineliBulkImportService.ts`), one `registerCatalogAdminRoutes` call in `routes/foodIntegrationRoutes.ts`, and on the web a `createCatalogApi` client, hooks over `hooks/Foods/useCatalog.ts` and a wrapper of `CatalogBulkImportDialog`, then wire both into `pages/Settings/ProviderCard.tsx` (recognise the provider type, read its status hook, open the dialog from the import button and mount it), or the dialog cannot be reached. Search, details, custom-nutrient matching and the save flow need no per-source code. Catalog sources ship disabled (the migration seeds the provider row with `is_active = FALSE` — a file import has nothing to search before data exists); the import service enables the provider row inside the release-switch transaction when the first release goes live, and on a re-import leaves an existing row alone, so the admin's provider toggle survives (it only recreates a global row that was removed or retyped, and never takes over a row of another provider). That toggle is the only on/off switch, as for every other provider; the catalog tables hold no visibility flag. The server enforces it where the catalog is read (the joined read in `models/foodCatalogRepository.ts` requires the global provider row to be active), so a switched-off catalog serves nothing even to a search that names no provider id. The adapter bounds a caller's search string (a few words of limited length) before it becomes one `ILIKE` clause and bind parameter per word, and the BLS downloader only follows `https` links. The shared importer passes a URL straight to the source's own download, so a new source that downloads must enforce `https` on every redirect itself. An import writes its foods under a hidden staging release key and publishes them, the source row switch and the completed status in one transaction, so a failed import (also one of an unchanged version label) leaves the live release as it was; a delete names the release id the administrator confirmed and removes the catalog and deactivates the provider in one transaction.

**Carbohydrate basis.** Foods store total carbohydrate. A source that reports available carbohydrate (fibre not included), as BLS does, registers with `createCatalogAdapter(key, { carbsExcludeFiber: true })` so fibre is added back.
