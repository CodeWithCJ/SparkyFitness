// No install needed. Read the target commit as data, never run its scripts.
const { execFileSync } = require("node:child_process");

function checkReleaseVersion(tag, read, { manualImage = false, ref } = {}) {
  if (manualImage) {
    // The manual publisher also accepts Docker-only tags like dev.
    if (!tag || !/^\w[\w.-]{0,127}$/.test(tag))
      throw new Error("Invalid Docker tag");
    if (tag === "latest")
      throw new Error("Only the automatic release workflow may publish latest");
    if (!/^v?\d+\.\d+\.\d+(?:\.\d+)?$/.test(tag)) return;
    if (!tag.startsWith("v")) tag = "v" + tag;
    if (ref !== `refs/tags/${tag}`)
      throw new Error(`Run the manual image workflow from Git tag ${tag}`);
  }

  if (!/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2,3}$/.test(tag)) {
    throw new Error("Expected a release tag like v1.14.1 or v1.14.1.1");
  }
  const version = tag.slice(1);
  const hotfix = version.split(".").length === 4;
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
  ]) {
    check(file, JSON.parse(read(file)).version);
  }
  // Older hotfix branches predate the Home Assistant integration. Only
  // absence is allowed. A present manifest must parse and match the tag.
  const homeAssistant = "custom_components/sparkyfitness/manifest.json";
  const contents = read(homeAssistant, hotfix);
  if (!hotfix || contents !== undefined)
    check(homeAssistant, JSON.parse(contents).version);

  const mobile = "SparkyFitnessMobile/app.json";
  check(mobile, JSON.parse(read(mobile)).expo?.version);

  // set-version.js stamps the apps for four-part hotfixes, leaving
  // Release Please's three-part baseline alone.
  if (!hotfix) {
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
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const read = (file, optional = false) => {
    if (optional && !git("ls-tree", "--name-only", "HEAD", "--", file))
      return undefined;
    return git("show", `HEAD:${file}`);
  };
  try {
    checkReleaseVersion(process.argv[2], read, {
      manualImage: process.argv[3] === "--manual-image",
      ref: process.env.GITHUB_REF,
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkReleaseVersion };
