const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { load } = require("js-yaml");
const { checkReleaseVersion } = require("./check-release-version.cjs");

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
  };
}

function candidate(version, overrides = {}) {
  const files = { ...filesAt(version), ...overrides };
  return (file) =>
    file === "version.txt" ? files[file] : JSON.stringify(files[file]);
}

test("a release must match the committed packages, even when the tag is newer", () => {
  checkReleaseVersion("v1.14.0", candidate("1.14.0"));
  assert.throws(
    () => checkReleaseVersion("v1.14.0", candidate("1.13.2")),
    /SparkyFitnessServer.*1\.13\.2"\nSparkyFitnessFrontend.*1\.13\.2/,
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

test("only manual image builds allow development tags", () => {
  const manual = { manualImage: true };
  const read = candidate("1.13.2");
  checkReleaseVersion("dev", read, manual);
  for (const tag of ["v1.14.0", "1.14.0"]) {
    assert.throws(() => checkReleaseVersion(tag, read, manual), /1\.13\.2/);
  }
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

test("both image workflows check the actual image tag before login", () => {
  for (const name of ["auto-docker-deploy", "manual-docker-deploy"]) {
    const steps = stepsFor(name, "push_to_registries");
    const check = steps.findIndex((step) =>
      step.run?.includes("check-release-version.cjs"),
    );
    const login = steps.findIndex((step) =>
      step.uses?.startsWith("docker/login-action"),
    );
    assert.ok(check > 0 && check < login);
    assert.equal(
      steps[check].run.includes("--manual-image"),
      name === "manual-docker-deploy",
    );
    const metadata = steps.filter((step) =>
      step.uses?.startsWith("docker/metadata-action"),
    );
    assert.equal(metadata.length, 3);
    for (const step of metadata) {
      assert.ok(step.with.tags.includes(steps[check].env.TAG));
    }
  }
});

test("an older release or tag dispatch never borrows the newest version", async () => {
  const steps = stepsFor("auto-docker-deploy", "push_to_registries");
  const { script } = steps.find(
    (step) => step.id === "get_latest_release",
  ).with;
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const select = new AsyncFunction("github", "context", "core", script);
  const getLatestRelease = async () => ({ data: { tag_name: "v1.14.1" } });
  const github = { rest: { repos: { getLatestRelease } } };
  for (const context of [
    { eventName: "release", payload: { release: { tag_name: "v1.14.0" } } },
    { eventName: "workflow_dispatch", payload: {}, ref: "refs/tags/v1.14.0" },
    { eventName: "workflow_dispatch", payload: {}, ref: "refs/heads/main" },
  ]) {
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
    assert.deepEqual(
      outputs,
      context.ref === "refs/heads/main"
        ? { tag: "v1.14.1", latest: "true" }
        : { tag: "v1.14.0", latest: "false" },
    );
  }
});
