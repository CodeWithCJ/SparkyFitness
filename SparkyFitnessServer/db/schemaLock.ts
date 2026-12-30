/**
 * Held while migrations and policies are applied, by a boot and by a restore
 * in place upgrading the live database, so two never apply the same one. Its
 * own module, so a restore can take it without importing the boot code.
 */
export const SCHEMA_INITIALIZATION_LOCK = 'sparkyfitness:schema-initialization';
