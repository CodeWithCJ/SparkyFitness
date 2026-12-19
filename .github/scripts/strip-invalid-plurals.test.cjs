const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  stripInvalidPlurals,
  validPluralSuffixes,
} = require("./strip-invalid-plurals.cjs");

const script = path.join(__dirname, "strip-invalid-plurals.cjs");
const root = path.resolve(__dirname, "../..");

test("Korean keeps only the _other form, at any depth", () => {
  const catalogue = {
    common: {
      itemCount_one: "{{count}} item",
      itemCount_other: "항목 {{count}}개",
      title: "제목",
    },
    nested: { deep: { setCount_one: "1 set", setCount_other: "{{count}}세트" } },
  };
  const removed = stripInvalidPlurals(catalogue, "ko");
  assert.deepEqual(removed.sort(), [
    "common.itemCount_one",
    "nested.deep.setCount_one",
  ]);
  assert.deepEqual(catalogue, {
    common: { itemCount_other: "항목 {{count}}개", title: "제목" },
    nested: { deep: { setCount_other: "{{count}}세트" } },
  });
});

test("a locale keeps every category its language has", () => {
  // Russian selects one/few/many/other, so only _two goes. _zero stays:
  // i18next treats it as an explicit zero override in every locale.
  const catalogue = {
    a_zero: "0",
    a_one: "1",
    a_two: "2",
    a_few: "few",
    a_many: "many",
    a_other: "other",
  };
  assert.deepEqual(stripInvalidPlurals(catalogue, "ru"), ["a_two"]);
  assert.deepEqual(Object.keys(catalogue).sort(), [
    "a_few",
    "a_many",
    "a_one",
    "a_other",
    "a_zero",
  ]);
});

test("the _zero override survives even where _one does not", () => {
  const catalogue = {
    item_zero: "없음",
    item_one: "1 item",
    item_other: "항목 {{count}}개",
  };
  assert.deepEqual(stripInvalidPlurals(catalogue, "ko"), ["item_one"]);
  assert.equal(catalogue.item_zero, "없음");
});

test("an empty or non-string sibling does not license removal", () => {
  const catalogue = {
    a_one: "1 item",
    a_other: "",
    b_one: { nested: "객체" },
    b_other: "{{count}}개",
  };
  assert.deepEqual(stripInvalidPlurals(catalogue, "ko"), []);
  assert.deepEqual(Object.keys(catalogue).sort(), [
    "a_one",
    "a_other",
    "b_one",
    "b_other",
  ]);
});

test("an invalid form with no surviving sibling is kept", () => {
  // Deleting it would lose the only copy of the string; the audit should
  // keep failing on it instead.
  const catalogue = { lonely_one: "{{count}} item", plain: "text" };
  assert.deepEqual(stripInvalidPlurals(catalogue, "ko"), []);
  assert.deepEqual(catalogue, { lonely_one: "{{count}} item", plain: "text" });
});

test("non-plural keys and array values are untouched", () => {
  const catalogue = {
    one: "하나",
    stepOne: "1단계",
    tips: ["첫째", "둘째"],
    count_other: "{{count}}개",
  };
  assert.deepEqual(stripInvalidPlurals(catalogue, "ko"), []);
  assert.deepEqual(catalogue.tips, ["첫째", "둘째"]);
});

test("ordinal forms are judged by ordinal categories", () => {
  // Hindi cardinal is one/other, but its ordinals include two/few/many.
  const hindi = {
    rank_ordinal_one: "1st",
    rank_ordinal_two: "2nd",
    rank_ordinal_other: "{{count}}th",
    item_two: "2 items",
    item_other: "{{count}} items",
  };
  assert.deepEqual(stripInvalidPlurals(hindi, "hi"), ["item_two"]);
  assert.equal(hindi.rank_ordinal_two, "2nd");
  // Korean ordinals are other-only, like its cardinals.
  const korean = {
    rank_ordinal_one: "1st",
    rank_ordinal_other: "{{count}}번째",
  };
  assert.deepEqual(stripInvalidPlurals(korean, "ko"), ["rank_ordinal_one"]);
});

test("valid suffixes come from Intl.PluralRules", () => {
  assert.deepEqual(validPluralSuffixes("ko"), ["_other"]);
  assert.deepEqual(validPluralSuffixes("en").sort(), ["_one", "_other"]);
  assert.throws(() => validPluralSuffixes("not a locale"), RangeError);
});

function tempCatalogues(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strip-plurals-"));
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return dir;
}

test("CLI strips locale directories and skips the English source", () => {
  const dir = tempCatalogues({
    "ko/translation.json": JSON.stringify({
      item_one: "1 item",
      item_other: "항목 {{count}}개",
    }),
    "en/translation.json": JSON.stringify({
      item_one: "1 item",
      item_other: "{{count}} items",
    }),
    "de/translation.json": JSON.stringify({
      item_one: "1 Stück",
      item_other: "{{count}} Stück",
    }),
  });
  const out = execFileSync("node", [script, dir], { encoding: "utf8" });
  assert.match(out, /removed 1 key\(s\) in total/);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(dir, "ko/translation.json"), "utf8")),
    { item_other: "항목 {{count}}개" },
  );
  // English and German both select _one, so their files are not rewritten.
  assert.equal(
    fs.readFileSync(path.join(dir, "en/translation.json"), "utf8"),
    JSON.stringify({ item_one: "1 item", item_other: "{{count}} items" }),
  );
  assert.equal(
    fs.readFileSync(path.join(dir, "de/translation.json"), "utf8"),
    JSON.stringify({ item_one: "1 Stück", item_other: "{{count}} Stück" }),
  );
});

test("CLI accepts single catalogue files named for their locale", () => {
  const dir = tempCatalogues({
    "ko.json": JSON.stringify({ item_one: "1 item", item_other: "{{count}}개" }),
    "en.json": JSON.stringify({ item_one: "1 item", item_other: "{{count}} items" }),
  });
  execFileSync("node", [script, path.join(dir, "ko.json"), path.join(dir, "en.json")]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "ko.json"), "utf8")), {
    item_other: "{{count}}개",
  });
  assert.match(fs.readFileSync(path.join(dir, "en.json"), "utf8"), /item_one/);
});

test("CLI refuses to follow a symbolic link out of the tree", () => {
  const dir = tempCatalogues({
    "outside.json": JSON.stringify({ item_one: "1 item", item_other: "{{count}}개" }),
  });
  fs.mkdirSync(path.join(dir, "ko"));
  fs.symlinkSync(
    path.join(dir, "outside.json"),
    path.join(dir, "ko/translation.json"),
  );
  const run = spawnSync("node", [script, dir], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /symbolic link/);
  assert.match(fs.readFileSync(path.join(dir, "outside.json"), "utf8"), /item_one/);
});

test("CLI output cannot smuggle a workflow command via a file name", () => {
  const dir = tempCatalogues({
    "ko/evil\n::error::pwned ##[error]also.json": JSON.stringify({
      item_one: "1 item",
      item_other: "{{count}}개",
    }),
  });
  const out = execFileSync("node", [script, dir], { encoding: "utf8" });
  assert.ok(!out.includes("\n::error::"), out);
  assert.ok(!out.includes("##[error]"), out);
  assert.match(out, /removed 1 key\(s\) in total/);
});

test("the synced Korean catalogues strip clean", () => {
  // The defect in #4181: ko arrives with English _one keys the audit
  // rejects. Whatever a future sync brings, stripping must leave no
  // invalid form and lose no _other form.
  for (const relative of [
    "SparkyFitnessMobile/src/localization/locales/ko/translation.json",
    "SparkyFitnessFrontend/public/locales/ko/translation.json",
  ]) {
    const catalogue = JSON.parse(
      fs.readFileSync(path.join(root, relative), "utf8"),
    );
    const countOther = (node) =>
      Object.entries(node).reduce(
        (total, [key, value]) =>
          total +
          (key.endsWith("_other") ? 1 : 0) +
          (value && typeof value === "object" && !Array.isArray(value)
            ? countOther(value)
            : 0),
        0,
      );
    const otherBefore = countOther(catalogue);
    const removed = stripInvalidPlurals(catalogue, "ko");
    assert.ok(removed.every((key) => key.endsWith("_one")), relative);
    assert.equal(countOther(catalogue), otherBefore, relative);
    // Idempotent: a second pass finds nothing, which is what makes the
    // stripped catalogue pass the audit's plural-category rule.
    assert.deepEqual(stripInvalidPlurals(catalogue, "ko"), [], relative);
  }
});
