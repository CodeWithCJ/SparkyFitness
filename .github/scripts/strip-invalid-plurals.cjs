// Drop plural forms a locale does not have from synced translation
// catalogues.
//
// Weblate exports every plural form of the English source, so a locale
// whose language has fewer cardinal categories arrives carrying forms it
// can never select: Korean has only "other", yet its catalogues sync in
// with hundreds of untranslated English "_one" keys. The mobile i18n audit
// rightly rejects those once the locale is registered, and the catalogues
// cannot be fixed by hand here because the next sync overwrites them.
// Stripping the invalid forms during the sync keeps the audit strict and
// the catalogues clean, for Korean and for the next locale in this spot.
//
// Usage: node strip-invalid-plurals.cjs <path>...
//   A directory path holds one subdirectory per locale, each containing
//   JSON catalogues (public/locales/<locale>/translation.json). A file
//   path is a single catalogue named for its locale (locales/<locale>.json).
//   The English source is never touched.

const fs = require("node:fs");
const path = require("node:path");

const PLURAL_SUFFIXES = ["_zero", "_one", "_two", "_few", "_many", "_other"];
const SOURCE_LOCALE = "en";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The suffixes i18next can select for this locale, e.g. ["_other"] for ko.
// Throws RangeError for a tag Intl does not recognise, so a mistyped locale
// directory fails the sync loudly instead of syncing in unchecked.
function validPluralSuffixes(locale, type = "cardinal") {
  return new Intl.PluralRules(locale, { type })
    .resolvedOptions()
    .pluralCategories.map((category) => `_${category}`);
}

// i18next marks ordinal forms with an "_ordinal" infix (rank_ordinal_two),
// and ordinal categories differ from cardinal ones, so the two are judged
// against their own PluralRules. Returns { base, suffix, ordinal } or null.
function parsePluralKey(key) {
  const suffix = PLURAL_SUFFIXES.find((candidate) => key.endsWith(candidate));
  if (suffix === undefined) return null;
  const stem = key.slice(0, -suffix.length);
  return { base: stem, suffix, ordinal: stem.endsWith("_ordinal") };
}

// A translation leaf: a non-empty string, or an array of them. Anything
// else (an empty string, a nested object) is not a usable plural form.
function isUsableLeaf(value) {
  if (typeof value === "string") return value.trim() !== "";
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string" && item.trim() !== "")
  );
}

// Remove, in place, every plural key whose category the locale does not
// have, provided a usable form the locale can select survives for the same
// base key. Without a surviving sibling the key is the only copy of that
// string, so it stays and the audit keeps failing loudly on it. "_zero" is
// never removed: i18next treats it as an explicit override for a count of
// zero in every locale, and the audit exempts it the same way. Returns the
// dotted paths of the removed keys.
function stripInvalidPlurals(catalogue, locale) {
  const valid = {
    cardinal: new Set(validPluralSuffixes(locale)),
    ordinal: new Set(validPluralSuffixes(locale, "ordinal")),
  };
  const removed = [];

  const walk = (node, prefix) => {
    const basesWithValidForm = new Set();
    for (const [key, value] of Object.entries(node)) {
      const parsed = parsePluralKey(key);
      if (
        parsed !== null &&
        valid[parsed.ordinal ? "ordinal" : "cardinal"].has(parsed.suffix) &&
        isUsableLeaf(value)
      ) {
        basesWithValidForm.add(parsed.base);
      }
    }
    for (const [key, value] of Object.entries(node)) {
      const parsed = parsePluralKey(key);
      const dotted = prefix ? `${prefix}.${key}` : key;
      if (
        parsed !== null &&
        parsed.suffix !== "_zero" &&
        !valid[parsed.ordinal ? "ordinal" : "cardinal"].has(parsed.suffix) &&
        isUsableLeaf(value) &&
        basesWithValidForm.has(parsed.base)
      ) {
        delete node[key];
        removed.push(dotted);
      } else if (isPlainObject(value)) {
        walk(value, dotted);
      }
    }
  };

  if (isPlainObject(catalogue)) walk(catalogue, "");
  return removed;
}

// The catalogues arrive from the translations repository, which this
// workflow does not control, so refuse anything that is not a regular file
// or directory rather than following it out of the tree.
function lstatChecked(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) {
    throw new Error(`refusing to follow symbolic link: ${target}`);
  }
  return stat;
}

function stripFile(file, locale) {
  if (!lstatChecked(file).isFile()) {
    throw new Error(`not a regular file: ${file}`);
  }
  const catalogue = JSON.parse(fs.readFileSync(file, "utf8"));
  const removed = stripInvalidPlurals(catalogue, locale);
  if (removed.length === 0) return removed;
  // The sync formats with Prettier afterwards; two-space JSON keeps the
  // file readable even if that step is ever dropped. Files with nothing
  // to strip are left byte-for-byte alone.
  fs.writeFileSync(file, `${JSON.stringify(catalogue, null, 2)}\n`);
  return removed;
}

// Every (file, locale) pair under one CLI argument.
function cataloguesUnder(target) {
  if (lstatChecked(target).isFile()) {
    return [{ file: target, locale: path.basename(target, ".json") }];
  }
  const found = [];
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === SOURCE_LOCALE) continue;
    const localeDir = path.join(target, entry.name);
    if (!lstatChecked(localeDir).isDirectory()) continue;
    for (const name of fs.readdirSync(localeDir)) {
      if (name.endsWith(".json")) {
        found.push({ file: path.join(localeDir, name), locale: entry.name });
      }
    }
  }
  return found;
}

// File names come from the translations repository. A name carrying a
// newline or a legacy "##[" marker could otherwise smuggle a workflow
// command into the runner log, so neither reaches the output intact.
function safeForLog(text) {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]/g, "?")
    .replace(/##\[/g, "# #[")
    .replace(/::/g, ": :");
}

function main(argv) {
  if (argv.length === 0) {
    console.error("usage: strip-invalid-plurals.cjs <path>...");
    return 2;
  }
  let total = 0;
  for (const target of argv) {
    for (const { file, locale } of cataloguesUnder(target)) {
      if (locale === SOURCE_LOCALE) continue;
      const removed = stripFile(file, locale);
      if (removed.length > 0) {
        total += removed.length;
        console.log(
          `${safeForLog(file)}: removed ${removed.length} plural form(s) ${safeForLog(locale)} does not have`,
        );
      }
    }
  }
  console.log(`strip-invalid-plurals: removed ${total} key(s) in total`);
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`strip-invalid-plurals: ${safeForLog(error.message)}`);
    process.exitCode = 1;
  }
}

module.exports = { stripInvalidPlurals, validPluralSuffixes };
