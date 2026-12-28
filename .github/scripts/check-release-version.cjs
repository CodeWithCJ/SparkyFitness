// Read the target commit as data. Use the runner's yq and gh without
// installing packages or running scripts from the release candidate.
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
  function check(file, actual, expected = version) {
    if (actual !== expected)
      mismatches.push(
        `${file} reports ${JSON.stringify(actual)} (expected ${expected})`,
      );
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

  // Match set-version.js: Helm uses a dash for the fourth component.
  // Parse top-level fields only; the PostgreSQL dependency has its own version.
  const chartFile = "helm/chart/Chart.yaml";
  const chart = JSON.parse(
    execFileSync("yq", ["-o=json", ".", "-"], {
      input: read(chartFile),
      encoding: "utf8",
    }),
  );
  const chartVersion = hotfix ? version.replace(/\.(\d+)$/, "-$1") : version;
  check(`${chartFile} version`, chart.version, chartVersion);
  check(`${chartFile} appVersion`, chart.appVersion, tag);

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
  return tag;
}

// Release Please creates tags while the release is still a draft. Check
// publication separately from the decision to move the latest image alias.
function checkPublishedRelease(tag, head, api) {
  const release = api(
    `releases/tags/${tag}`,
    "{tag_name, draft, published_at}",
  );
  if (
    release.tag_name !== tag ||
    release.draft !== false ||
    !release.published_at
  ) {
    throw new Error(`No published GitHub release for ${tag}`);
  }
  // The commits endpoint dereferences annotated tags too. target_commitish
  // can be a moving branch and does not identify the commit of an existing tag.
  const { sha } = api(`commits/refs/tags/${tag}`, "{sha}");
  if (!sha || sha !== head) {
    throw new Error(
      `Release tag ${tag} does not point to checked-out commit ${head}`,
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
  const api = (path, fields) =>
    JSON.parse(
      execFileSync(
        "gh",
        [
          "api",
          `repos/${process.env.GITHUB_REPOSITORY}/${path}`,
          "--jq",
          fields,
        ],
        { encoding: "utf8" },
      ),
    );
  try {
    const mode = process.argv[3];
    if (mode && !["--image", "--manual-image"].includes(mode)) {
      throw new Error(`Unknown check mode: ${mode}`);
    }
    const tag = checkReleaseVersion(process.argv[2], read, {
      manualImage: mode === "--manual-image",
      ref: process.env.GITHUB_REF,
    });
    // Draft checks have no mode. Development images have no release tag.
    if (mode && tag)
      checkPublishedRelease(tag, git("rev-parse", "HEAD").trim(), api);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkReleaseVersion, checkPublishedRelease };
