// The warm-up options a lifter's settings give each exercise live in
// `@workspace/shared` (`utils/presetLiveStart.ts`), so the server's
// suggested-targets endpoint resolves them the same way; re-exported here so
// the existing import sites keep working.
export { resolveWarmupOptions } from '@workspace/shared';
