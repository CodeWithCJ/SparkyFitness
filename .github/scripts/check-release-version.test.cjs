const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { load } = require("js-yaml");
const {
  checkReleaseVersion,
  checkPublishedRelease,
} = require("./check-release-version.cjs");

function filesAt(version) {
  return {
    "SparkyFitnessServer/package.json": { version },
    "SparkyFitnessFrontend/package.json": { version },
    "SparkyFitnessMobile/package.json": { version },
    "SparkyFitnessMobile/app.json": { expo: { version } },
    "shared/package.json": { version },
    "custom_components/sparkyfitness/manifest.json": { version },
    ".release-please-manifest.json": { ".": version },
    "version.txt": version + "\n",
    "helm/chart/Chart.yaml": `version: ${version.split(".").length === 4 ? version.replace(/\.(\d+)$/, "-$1") : version}
appVersion: "v${version}"
dependencies:
  - name: postgresql
    version: 1.9.5
`,
  };
}

function candidate(version, overrides = {}) {
  const files = { ...filesAt(version), ...overrides };
  return (file, optional = false) => {
    if (!optional && files[file] === undefined)
      throw new Error(`Missing ${file}`);
    return typeof files[file] === "string"
      ? files[file]
      : JSON.stringify(files[file]);
  };
}

test("a release must match the committed packages, even when the tag is newer", () => {
  checkReleaseVersion("v1.14.0", candidate("1.14.0"));
  assert.throws(
    () => checkReleaseVersion("v1.14.0", candidate("1.13.2")),
    /SparkyFitnessServer.*1\.13\.2".*\nSparkyFitnessFrontend.*1\.13\.2/,
  );
});

test("a single stale version blocks the release", () => {
  for (const [file, old] of Object.entries(filesAt("1.13.2"))) {
    const read = candidate("1.14.0", { [file]: old });
    assert.throws(
      () => checkReleaseVersion("v1.14.0", read),
      (error) => error.message.includes(file),
    );
  }
});

test("four-part hotfixes update the apps but keep the Release Please baseline", () => {
  const hotfix = candidate("1.7.3.1", {
    ".release-please-manifest.json": { ".": "1.7.3" },
    "version.txt": "1.7.3",
  });
  checkReleaseVersion("v1.7.3.1", hotfix);
  assert.throws(() => checkReleaseVersion("v1.7.3.2", hotfix), /1\.7\.3\.1/);
});

test("Helm checks both top-level fields with the hotfix chart suffix", () => {
  const file = "helm/chart/Chart.yaml";
  const check = (chart) =>
    checkReleaseVersion("v1.7.3.1", candidate("1.7.3.1", { [file]: chart }));
  check('version: 1.7.3-1\nappVersion: "v1.7.3.1"');
  assert.throws(
    () => check('version: 1.7.3.1\nappVersion: "v1.7.3.1"'),
    /Chart.yaml version/,
  );
  assert.throws(
    () => check('version: 1.7.3-1\nappVersion: "v1.7.3"'),
    /Chart.yaml appVersion/,
  );
  assert.throws(
    () => check('appVersion: "v1.7.3.1"\ndependencies:\n  - version: 1.7.3-1'),
    /Chart.yaml version/,
  );
});

test("only hotfixes can omit the Home Assistant manifest", () => {
  const manifest = "custom_components/sparkyfitness/manifest.json";
  const missing = { [manifest]: undefined };
  checkReleaseVersion("v1.13.2.1", candidate("1.13.2.1", missing));
  assert.throws(
    () => checkReleaseVersion("v1.14.1", candidate("1.14.1", missing)),
    /Missing custom_components/,
  );
  const stale = candidate("1.13.2.1", { [manifest]: { version: "1.13.2" } });
  assert.throws(() => checkReleaseVersion("v1.13.2.1", stale), /manifest.json/);
  assert.throws(
    () =>
      checkReleaseVersion("v1.13.2.1", (file) =>
        file === manifest ? "{" : stale(file),
      ),
    SyntaxError,
  );
});

test("manual versioned builds require the matching Git tag and package versions", () => {
  const read = candidate("1.14.0");
  const manual = { manualImage: true, ref: "refs/tags/v1.14.0" };
  for (const tag of ["v1.14.0", "1.14.0"]) {
    assert.equal(checkReleaseVersion(tag, read, manual), "v1.14.0");
    for (const ref of ["refs/heads/main", "refs/tags/v1.13.2", undefined]) {
      assert.throws(
        () => checkReleaseVersion(tag, read, { ...manual, ref }),
        /Git tag/,
      );
    }
    assert.throws(
      () => checkReleaseVersion(tag, candidate("1.13.2"), manual),
      /1\.13\.2/,
    );
  }
});

test("manual builds accept dev but reserve latest for release automation", () => {
  const manual = { manualImage: true, ref: "refs/heads/main" };
  const read = candidate("1.13.2");
  assert.equal(checkReleaseVersion("dev", read, manual), undefined);
  assert.throws(
    () => checkReleaseVersion("latest", read, manual),
    /publish latest/,
  );
  for (const tag of [
    "dev",
    "latest",
    "v1.13",
    "v1.13.2.01",
    "v1.13.2\nextra",
  ]) {
    assert.throws(
      () => checkReleaseVersion(tag, read),
      /Expected a release tag/,
    );
  }
});

test("an older published release is valid only at its tagged commit", () => {
  const release = {
    tag_name: "v1.14.0",
    draft: false,
    published_at: "2026-12-25T00:35:56Z",
    target_commitish: "main",
  };
  const sha = "a".repeat(40);
  const api = (path) => {
    if (path === "releases/tags/v1.14.0") return release;
    assert.equal(path, "commits/refs/tags/v1.14.0");
    return { sha };
  };
  checkPublishedRelease("v1.14.0", sha, api);
  assert.throws(
    () => checkPublishedRelease("v1.14.0", "b".repeat(40), api),
    /checked-out commit/,
  );
});

test("an existing tag alone, a draft, or a failed lookup cannot authorize publishing", () => {
  const tag = "v1.14.1";
  const sha = "a".repeat(40);
  const published = {
    tag_name: tag,
    draft: false,
    published_at: "2026-12-25T00:35:56Z",
  };
  for (const release of [
    { ...published, draft: true },
    { ...published, published_at: null },
    { ...published, tag_name: "v1.14.0" },
  ]) {
    assert.throws(
      () => checkPublishedRelease(tag, sha, () => release),
      /No published/,
    );
  }
  for (const failed of ["releases/", "commits/"]) {
    assert.throws(
      () =>
        checkPublishedRelease(tag, sha, (path) => {
          if (path.startsWith(failed)) throw new Error("lookup failed");
          return published;
        }),
      /lookup failed/,
    );
  }
});

function stepsFor(name, job) {
  const path = join(__dirname, "../workflows", name + ".yml");
  return load(readFileSync(path, "utf8")).jobs[job].steps;
}

test("the draft and notes use the exact commit checked before creation", () => {
  const steps = stepsFor("draft-release", "draft");
  const target = steps.find((step) => step.id === "target");
  assert.equal(target.with.ref, "${{ inputs.target }}");
  const check = steps.findIndex((step) =>
    step.run?.includes("check-release-version.cjs"),
  );
  assert.ok(check > steps.indexOf(target));
  assert.equal(steps[check]["working-directory"], target.with.path);
  assert.equal(steps[check].env.TAG, "${{ inputs.tag }}");
  for (const command of ["releases/generate-notes", "gh release create"]) {
    const index = steps.findIndex((step) => step.run?.includes(command));
    assert.ok(index > check);
    assert.equal(steps[index].env.TARGET, "${{ steps.target.outputs.commit }}");
  }
});

test("manual publishes queue all services together for each tag", () => {
  const path = join(__dirname, "../workflows/manual-docker-deploy.yml");
  const { concurrency } = load(readFileSync(path, "utf8"));
  assert.equal(concurrency.group, "manual-docker-${{ inputs.tag }}");
  assert.equal(concurrency.queue, "max");
  assert.equal(concurrency["cancel-in-progress"] ?? false, false);
});

test("both image workflows check the actual image tag before login", () => {
  for (const name of ["auto-docker-deploy", "manual-docker-deploy"]) {
    const steps = stepsFor(name, "push_to_registries");
    const check = steps.findIndex((step) =>
      step.run?.includes("check-release-version.cjs"),
    );
    const checkout = steps.find((step) =>
      step.uses?.startsWith("actions/checkout"),
    );
    assert.equal(checkout.with.ref, "${{ github.sha }}");
    const login = steps.findIndex((step) =>
      step.uses?.startsWith("docker/login-action"),
    );
    assert.ok(check > 0 && check < login);
    const mode = name === "manual-docker-deploy" ? "--manual-image" : "--image";
    assert.ok(steps[check].run.endsWith(mode));
    assert.equal(steps[check].env.GH_TOKEN, "${{ github.token }}");
    const metadata = steps.filter((step) =>
      step.uses?.startsWith("docker/metadata-action"),
    );
    assert.equal(metadata.length, 3);
    for (const step of metadata) {
      assert.ok(step.with.tags.includes(steps[check].env.TAG));
    }
  }
});

async function selectTag(context) {
  const steps = stepsFor("auto-docker-deploy", "push_to_registries");
  const { script } = steps.find(
    (step) => step.id === "get_latest_release",
  ).with;
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const select = new AsyncFunction("github", "context", "core", script);
  const getLatestRelease = async () => ({ data: { tag_name: "v1.14.1" } });
  const github = { rest: { repos: { getLatestRelease } } };
  const outputs = {};
  await select(
    github,
    { ...context, repo: {} },
    {
      setOutput: (key, value) => {
        outputs[key] = value;
      },
    },
  );
  return outputs;
}

test("a branch dispatch cannot publish the latest release from another SHA", async () => {
  await assert.rejects(
    selectTag({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      sha: "a".repeat(40),
    }),
    /release tag/,
  );
  await assert.rejects(
    selectTag({
      eventName: "release",
      ref: "refs/tags/v1.14.0",
      payload: { release: { tag_name: "v1.14.1" } },
    }),
    /does not match/,
  );
});

test("only the newest release tag moves latest, including on rebuild", async () => {
  for (const tag of ["v1.14.0", "v1.14.1"]) {
    const ref = "refs/tags/" + tag;
    const expected = { tag, latest: String(tag === "v1.14.1") };
    assert.deepEqual(
      await selectTag({ eventName: "workflow_dispatch", ref }),
      expected,
    );
    assert.deepEqual(
      await selectTag({
        eventName: "release",
        ref,
        payload: { release: { tag_name: tag } },
      }),
      expected,
    );
  }
});

test("release consumers only follow successful same-repository release runs", () => {
  for (const [file, job] of [
    ["helm-release", "release-chart"],
    ["helm-chart-version", "update-chart-version"],
    ["release-published-notifier", "notify-resolved-issues"],
    ["umbrel-app-update", "update"],
  ]) {
    const path = join(__dirname, "../workflows", file + ".yml");
    const workflow = load(readFileSync(path, "utf8"));
    assert.deepEqual(workflow.on.workflow_run.workflows, ["Publish Docker Images"]);
    const condition = workflow.jobs[job].if;
    assert.match(condition, /workflow_run\.conclusion == 'success'/);
    assert.match(condition, /workflow_run\.head_repository\.full_name == github\.repository/);
    assert.match(condition, /workflow_run\.event == 'release'/);
  }

  const checkout = stepsFor("helm-release", "release-chart").find((step) =>
    step.uses?.startsWith("actions/checkout@"),
  );
  assert.equal(
    checkout.with.ref,
    "${{ github.event_name == 'workflow_run' && github.event.workflow_run.head_sha || github.sha }}",
  );
});
