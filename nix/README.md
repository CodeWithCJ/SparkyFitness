# SparkyFitness on Nix / NixOS

This directory contains a Nix flake and a NixOS module for running SparkyFitness
**without Docker**.

## Layout

- [`../flake.nix`](../flake.nix) — packages, dev shell and NixOS modules.
- [`backend.nix`](./backend.nix) — the Express API server (`node --import tsx index.ts`).
- [`frontend.nix`](./frontend.nix) — the static Vite build.
- [`garmin.nix`](./garmin.nix) — the Garmin Connect microservice
- [`module.nix`](./module.nix) — the `services.sparkyfitness` NixOS module
  (systemd backend service, optional local PostgreSQL, optional Garmin
  microservice, nginx reverse proxy).
- [`update-hashes.sh`](./update-hashes.sh) — recompute the pnpm dependency
  hashes after `pnpm-lock.yaml` changes.

## Building

Prebuilt binaries for `x86_64-linux` and `aarch64-linux` are pushed to
[Cachix](https://app.cachix.org/cache/sparkyfitness) on each release (check out
a release tag published with this workflow, e.g. `<release-tag>`, for cache
hits; unreleased commits on `main` build locally). On a multi-user installation, configure the cache system-wide in
`/etc/nixos/configuration.nix` on NixOS (and rebuild once to activate
`nix.settings` before building SparkyFitness):

```nix
nix.settings = {
  extra-substituters = [ "https://sparkyfitness.cachix.org" ];
  extra-trusted-public-keys = [
    "sparkyfitness.cachix.org-1:NNzR7kHLT63PSP8zabIqT7IZhPwewwkNs4vGcVdqITs="
  ];
};
```

Or in `/etc/nix/nix.conf` on other multi-user systems (single-user
installations can use `~/.config/nix/nix.conf`; on multi-user systems the
daemon ignores user-level `nix.conf` and `flake.nix` `nixConfig` for untrusted
users):

```ini
extra-substituters = https://sparkyfitness.cachix.org
extra-trusted-public-keys = sparkyfitness.cachix.org-1:NNzR7kHLT63PSP8zabIqT7IZhPwewwkNs4vGcVdqITs=
```

```bash
nix build .#sparkyfitness-server
nix build .#sparkyfitness-frontend
nix build .#sparkyfitness-garmin
```

> **Updating dependency hashes:** the `pnpmDeps.hash` values in `backend.nix`
> and `frontend.nix` pin the offline pnpm store and must be refreshed whenever
> `pnpm-lock.yaml` (or a package's dependency set) changes. A stale hash shows
> up as a `hash mismatch` build failure. On `main`, the Update Nix pnpm Hashes
> workflow does this after every lockfile change and merges the result itself.
> To recompute both on a branch, run the helper script:
>
> ```bash
> nix/update-hashes.sh
> # or, if nix is not on PATH:
> NIX=/path/to/nix nix/update-hashes.sh
> ```

## Dev shell

```bash
nix develop
# provides node 26, pnpm and postgresql
```

## NixOS deployment

```nix
{
  inputs.sparkyfitness.url = "github:CodeWithCJ/SparkyFitness";

  outputs = { nixpkgs, sparkyfitness, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        sparkyfitness.nixosModules.sparkyfitness
        {
          services.sparkyfitness = {
            enable = true;
            frontendUrl = "https://fitness.example.com";
            # Secrets (DB passwords, encryption key, auth secret) live here:
            environmentFile = "/run/secrets/sparkyfitness.env";
            nginx.virtualHost = "fitness.example.com";
          };
        }
      ];
    };
  };
}
```

Use `nixosModules.sparkyfitness` to get this flake's package builds wired in
automatically, or `nixosModules.default` and set `backendPackage` /
`frontendPackage` (and `garmin.package`, if Garmin is enabled) yourself.

### Garmin Connect microservice

```nix
services.sparkyfitness.garmin.enable = true;
```

Starts `sparkyfitness-garmin.service` under its own `sparkyfitness-garmin`
system user and sets `GARMIN_MICROSERVICE_URL` on the backend. It listens on
`127.0.0.1:8000` by default.

### Required secrets (`environmentFile`)

The file is a systemd `EnvironmentFile` and should contain at least:

```
SPARKY_FITNESS_DB_PASSWORD=...
SPARKY_FITNESS_APP_DB_PASSWORD=...
# SPARKY_FITNESS_API_ENCRYPTION_KEY: openssl rand -hex 32
SPARKY_FITNESS_API_ENCRYPTION_KEY=...
# BETTER_AUTH_SECRET: openssl rand -base64 32
BETTER_AUTH_SECRET=...
```

systemd does not support trailing comments; a `# ...` after a value becomes part of the value.

When `database.createLocally = true` (the default), `SPARKY_FITNESS_DB_PASSWORD`
is also used to provision the local PostgreSQL owner role.
