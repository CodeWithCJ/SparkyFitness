::: warning
**Community Contribution:** The Nix flake and NixOS module are community-provided. The SparkyFitness maintainers do not use Nix/NixOS and are unable to test or officially support this installation method. It is provided **as-is** as part of a community contribution.
:::

# NixOS

Run SparkyFitness on NixOS **without Docker** using the Nix flake and the
`services.sparkyfitness` NixOS module. The module runs the backend as a systemd
service, optionally provisions a local PostgreSQL database, and serves the
static frontend through nginx with the same reverse-proxy routes (`/api`,
`/health-data`, `/uploads`, `/mcp`) the Docker deployment uses.

## Prerequisites

- A NixOS host with **flakes enabled** (`nix.settings.experimental-features = [ "nix-command" "flakes" ];`).
- **PostgreSQL 15 or later.** The module defaults to `postgresql_16`. Earlier
  versions reject the migrations (which use `UNIQUE NULLS NOT DISTINCT`) with a
  syntax error near `"NULLS"`.

## 1. Add the flake input

Add SparkyFitness as a flake input and import its NixOS module in your system
configuration:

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

Use `nixosModules.sparkyfitness` to wire in this flake's package builds
automatically, or `nixosModules.default` and set `backendPackage` /
`frontendPackage` (and `garmin.package`, if you enable Garmin) yourself.

## 2. Provide the secrets

`environmentFile` is a systemd `EnvironmentFile` and should contain at least:

```
SPARKY_FITNESS_DB_PASSWORD=...
SPARKY_FITNESS_APP_DB_PASSWORD=...
# SPARKY_FITNESS_API_ENCRYPTION_KEY: openssl rand -hex 32
SPARKY_FITNESS_API_ENCRYPTION_KEY=...
# BETTER_AUTH_SECRET: openssl rand -base64 32
BETTER_AUTH_SECRET=...
```

systemd does not support trailing comments; a `# ...` after a value becomes part of the value.

Keep this file out of the Nix store (e.g. via `sops-nix` or `agenix`). When
`database.createLocally = true` (the default), `SPARKY_FITNESS_DB_PASSWORD` is
also used to provision the local PostgreSQL owner role.

## 3. Build and switch

Prebuilt binaries for `x86_64-linux` and `aarch64-linux` are published to
Cachix on each release (pin a release tag published with this workflow, such as
`github:CodeWithCJ/SparkyFitness/<release-tag>`, in `inputs.sparkyfitness.url`
for cache hits; commits on `main` between releases build locally).

Because `nixos-rebuild` reads `nixConfig` from your top-level system flake
rather than from inputs, add the cache to `nix.settings` in your NixOS
configuration:

```nix
nix.settings = {
  extra-substituters = [ "https://sparkyfitness.cachix.org" ];
  extra-trusted-public-keys = [
    "sparkyfitness.cachix.org-1:NNzR7kHLT63PSP8zabIqT7IZhPwewwkNs4vGcVdqITs="
  ];
};
```

If you enable `services.sparkyfitness` in the same rebuild that adds
`nix.settings`, pass the substituter on the command line for the first build
(otherwise the new `nix.settings` only take effect after that rebuild):

```bash
sudo nixos-rebuild switch --flake .#myhost \
  --option extra-substituters https://sparkyfitness.cachix.org \
  --option extra-trusted-public-keys sparkyfitness.cachix.org-1:NNzR7kHLT63PSP8zabIqT7IZhPwewwkNs4vGcVdqITs=
```

Subsequent rebuilds only need:

```bash
sudo nixos-rebuild switch --flake .#myhost
```

On first activation the module:

- provisions the local PostgreSQL owner role and database (when
  `database.createLocally` is enabled);
- starts the backend systemd service, which runs migrations and creates the
  limited application role automatically;
- serves the frontend through nginx on the configured virtual host.

## Key options

| Option                   | Default                  | Description                                                      |
| ------------------------ | ------------------------ | ---------------------------------------------------------------- |
| `enable`                 | `false`                  | Enable the SparkyFitness service.                                |
| `frontendUrl`            | _(required)_             | Public URL of the site (CORS / Better Auth trusted origins).     |
| `environmentFile`        | _(required)_             | Path to the systemd `EnvironmentFile` holding the secrets above. |
| `port`                   | `3010`                   | Backend API listen port.                                         |
| `stateDir`               | `/var/lib/sparkyfitness` | Persistent state (uploads, backups, temp uploads).               |
| `database.createLocally` | `true`                   | Provision a local PostgreSQL instance, owner role and database.  |
| `database.package`       | `pkgs.postgresql_16`     | PostgreSQL package for the local instance (must be >= 15).       |
| `nginx.enable`           | `true`                   | Serve the frontend and reverse-proxy the API through nginx.      |
| `nginx.virtualHost`      | `localhost`              | nginx virtual host name.                                         |
| `extraEnvironment`       | `{}`                     | Additional environment variables for the backend.                |
| `garmin.enable`          | `false`                  | Run the Garmin Connect microservice (see below).                 |

To point at an external database instead, set `database.createLocally = false`
and configure `database.host`, `database.port`, `database.name`,
`database.user` and the corresponding passwords in `environmentFile`.

## Garmin Connect integration

The Garmin integration needs a separate Python microservice
(`SparkyFitnessGarmin`) that the backend calls over HTTP. Enable it with:

```nix
services.sparkyfitness.garmin.enable = true;
```

That starts a `sparkyfitness-garmin.service` systemd unit and sets
`GARMIN_MICROSERVICE_URL` on the backend for you. No extra secrets are needed:
Garmin credentials are entered per user in the web UI and stored by the backend.

| Option                         | Default                         | Description                                                         |
| ------------------------------ | ------------------------------- | ------------------------------------------------------------------- |
| `garmin.enable`                | `false`                         | Run the microservice as a systemd unit and point the backend at it. |
| `garmin.port`                  | `8000`                          | Listen port.                                                        |
| `garmin.bindAddress`           | `127.0.0.1`                     | Listen address.                                                     |
| `garmin.isCN`                  | `false`                         | Use the Garmin China (CN) region endpoints.                         |
| `garmin.stateDir`              | `/var/lib/sparkyfitness-garmin` | Working directory (holds `mock_data`).                              |
| `garmin.user` / `garmin.group` | `sparkyfitness-garmin`          | Service account, separate from the backend's.                       |
| `garmin.extraEnvironment`      | `{}`                            | Additional environment variables (e.g. `GARMIN_SERVICE_IS_CN`).     |

## Local build and development

```bash
nix build .#sparkyfitness-server
nix build .#sparkyfitness-frontend
nix build .#sparkyfitness-garmin

nix develop   # dev shell with node 26, pnpm and postgresql
```

The `pnpmDeps.hash` values pinned in the flake must be refreshed whenever
`pnpm-lock.yaml` changes (a stale hash surfaces as a `hash mismatch` build
failure). On `main`, the Update Nix pnpm Hashes workflow does this after every
lockfile change and merges the result itself. To recompute them on a branch, run
the helper script:

```bash
nix/update-hashes.sh
# or, if nix is not on PATH:
NIX=/path/to/nix nix/update-hashes.sh
```

The Garmin package needs no hash refresh: its dependencies come from nixpkgs
Python packages rather than a lockfile.

See [`nix/README.md`](https://github.com/CodeWithCJ/SparkyFitness/blob/main/nix/README.md)
in the repository for the full layout and additional detail.
