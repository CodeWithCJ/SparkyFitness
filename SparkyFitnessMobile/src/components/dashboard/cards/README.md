# Create a mobile Dashboard card

Create a folder here with an `index.ts` that exports a `defineDashboardCard` definition and a component exported from its own file. Import the definition into [the Dashboard catalog](../../../constants/dashboardCards.ts) and add it to the ordered `catalog` once. The position in the catalog controls the default Home order and the order within each picker category. Keep the key stable across releases because saved pages and backups use it.

```ts
import { defineDashboardCard } from '../defineDashboardCard';

export default defineDashboardCard({
  key: 'example',
  title: (t) => t('dashboardSettings.example', { defaultValue: 'Example' }),
  description: (t) =>
    t('dashboardSettings.exampleSubtitle', {
      defaultValue: 'Show an example summary',
    }),
  category: 'general',
  preview: 'bars',
  defaultVisible: false,
  loadView: async () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./ExampleCard') as typeof import('./ExampleCard'),
});
```

Add the title, description and any control labels to the English locale. Read `date`, `size`, `instanceId`, `settings`, `isConnected` and optional `onPress` from `DashboardCardProps`. Make data requests from the card using the selected date and existing query keys. Declare `refreshKeys` for pull-to-refresh, or `refresh` for other refresh work. Define `onPress(navigation, { date })` in the definition for a single destination. Put multiple actions in the view. The host mounts the card on the active page and supplies its navigation callback.

Cards default to four columns and intrinsic height. For a grid card, set `heightMode: 'grid'` and declare `defaultSize`, `minSize` and `maxSize` in column and row spans. The card can adapt its contents to the supplied size. Set `feature` to an existing optional feature key when applicable. Set `offline: true` only when the view handles a lost connection. Set `hidesWithoutData: true` when the Dashboard omits the card until it has the data it needs, so Add Card shows the availability badge. Cards can appear once per page by default. Set `singlePage: true` when the entire layout should contain at most one copy.

For presentation settings, declare a strict Zod schema and matching `defaults`. Keep settings JSON-serializable and suitable for sharing in a backup. Add `settings.loadEditor` for controls that receive `DashboardEditorProps` and emit a complete next settings value through `onChange`. Use `loadPreview` for a lightweight picker thumbnail. Add `loadSample` to show a card at its current span in the layout editor and settings. Give it deterministic local values and share the live card’s presentation. Sample components never mount data hooks or run card actions. Keep view, editor and preview imports lazy so preference hydration only loads card definitions and schemas. A deferred, typed `require` also works under the mobile Jest preset. [Sample chart](sampleChart/index.ts) demonstrates resizing, an editor and a shared view and preview with static data.

Test both default and edited settings in the view, including independent copies and recovery from invalid local settings. Version 1 backups round-trip settings for registered cards. Older builds skip unfamiliar card keys but reject settings on production cards they already recognize. Resized or configured Daily Scores cards export as backup version 3. Other layouts continue to export as backup version 1. Version 2 backups and local layouts with `dailyScoresV2` are normalized to `dailyScores`, keeping the resizable card when a page has both. Plan a backup version change before adding exported settings to a previously released key.
