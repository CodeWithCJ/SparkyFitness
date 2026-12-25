// No install needed. Read the target commit as data, never run its scripts.
const { execFileSync } = require("node:child_process");

function checkReleaseVersion(tag, read, { manualImage = false } = {}) {
  if (manualImage) {
    // The manual publisher also accepts Docker-only tags like dev.
    if (!tag || !/^\w[\w.-]{0,127}$/.test(tag))
      throw new Error("Invalid Docker tag");
    if (!/^v?\d+\.\d+\.\d+(?:\.\d+)?$/.test(tag)) return;
    if (!tag.startsWith("v")) tag = "v" + tag;
  }

  if (!/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2,3}$/.test(tag)) {
    throw new Error("Expected a release tag like v1.14.1 or v1.14.1.1");
  }
  const version = tag.slice(1);
  const mismatches = [];
  function check(file, actual) {
    if (actual !== version)
      mismatches.push(`${file} reports ${JSON.stringify(actual)}`);
  }

  for (const file of [
    "SparkyFitnessServer/package.json",
    "SparkyFitnessFrontend/package.json",
    "SparkyFitnessMobile/package.json",
    "shared/package.json",
    "custom_components/sparkyfitness/manifest.json",
  ]) {
    check(file, JSON.parse(read(file)).version);
  }
  const mobile = "SparkyFitnessMobile/app.json";
  check(mobile, JSON.parse(read(mobile)).expo?.version);

  // set-version.js stamps the apps for four-part hotfixes, leaving
  // Release Please's three-part baseline alone.
  if (version.split(".").length === 3) {
    const manifest = ".release-please-manifest.json";
    check(manifest, JSON.parse(read(manifest))["."]);
    check("version.txt", read("version.txt").trim());
  }

  if (mismatches.length) {
    throw new Error(
      `Expected ${version} for ${tag}:\n${mismatches.join("\n")}\n` +
        "Merge the Release Please PR first, or stamp and commit the hotfix version.",
    );
  }
}

if (require.main === module) {
  const read = (file) =>
    execFileSync("git", ["show", `HEAD:${file}`], { encoding: "utf8" });
  try {
    checkReleaseVersion(process.argv[2], read, {
      manualImage: process.argv[3] === "--manual-image",
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkReleaseVersion };
