{
  description = "SparkyFitness - self-hosted nutrition and fitness tracker";

  nixConfig = {
    extra-substituters = [ "https://sparkyfitness.cachix.org" ];
    extra-trusted-public-keys = [
      "sparkyfitness.cachix.org-1:NNzR7kHLT63PSP8zabIqT7IZhPwewwkNs4vGcVdqITs="
    ];
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};

        # Pin the toolchain used across the Docker images: Node 26 + pnpm 10.x.
        # pnpm 10 is required because the repo still uses the `pnpm` field in
        # package.json (overrides/patchedDependencies), which pnpm 11 ignores.
        # Work around NixOS/nixpkgs#575657 on aarch64-linux until upstream fixes V8's missing <climits>.
        # nodejs_26 is a symlinkJoin wrapper around nodejs-slim_26, so patch nodejs-slim_26.
        nodejsSlimAarch64 = pkgs.nodejs-slim_26.overrideAttrs (old: {
          postPatch = (old.postPatch or "") + ''
            if ! grep -q '<climits>' deps/v8/src/base/memcopy.h; then
              sed -i '1i #include <climits>' deps/v8/src/base/memcopy.h
            fi
          '';
        });
        nodejs =
          if pkgs.stdenv.hostPlatform.isAarch64 && pkgs.stdenv.hostPlatform.isLinux then
            pkgs.nodejs_26.override { nodejs-slim = nodejsSlimAarch64; }
          else
            pkgs.nodejs_26;
        # nixpkgs keeps `pnpm_10` frozen at 10.34.0 (insecure) on some releases and ships the maintained
        # 10.x as `pnpm_10_latest`; nixos-unstable made `pnpm_10` the maintained one and dropped the alias.
        pnpm = pkgs.pnpm_10_latest or pkgs.pnpm_10;

        # Bind the top-level pnpm fetcher/hook to the pinned pnpm 10 so both the
        # offline dep fetch and the install hook use the same version.
        fetchPnpmDeps = pkgs.fetchPnpmDeps.override { inherit pnpm; };
        pnpmConfigHook = pkgs.pnpmConfigHook.override { inherit pnpm; };

        sparkyfitness-server = pkgs.callPackage ./nix/backend.nix {
          inherit nodejs pnpm fetchPnpmDeps pnpmConfigHook;
        };

        sparkyfitness-frontend = pkgs.callPackage ./nix/frontend.nix {
          inherit nodejs pnpm fetchPnpmDeps pnpmConfigHook;
        };

        sparkyfitness-garmin = pkgs.callPackage ./nix/garmin.nix { };
      in
      {
        packages = {
          inherit
            sparkyfitness-server
            sparkyfitness-frontend
            sparkyfitness-garmin
            ;
          default = sparkyfitness-server;
        };

        devShells.default = pkgs.mkShell {
          packages = [
            nodejs
            pnpm
            pkgs.postgresql
          ];
        };

        checks = {
          inherit
            sparkyfitness-server
            sparkyfitness-frontend
            sparkyfitness-garmin
            ;
        };
      }
    )
    // {
      # System-independent outputs.
      #
      # `default` is the bare module: set `services.sparkyfitness.backendPackage`
      # and `frontendPackage` yourself.
      nixosModules.default = ./nix/module.nix;

      # Convenience module that also defaults the package options to this flake's
      # builds for the host system.
      nixosModules.sparkyfitness =
        { pkgs, ... }:
        let
          hostPackages = self.packages.${pkgs.stdenv.hostPlatform.system};
        in
        {
          imports = [ ./nix/module.nix ];
          config.services.sparkyfitness = {
            backendPackage = hostPackages.sparkyfitness-server;
            frontendPackage = hostPackages.sparkyfitness-frontend;
            garmin.package = hostPackages.sparkyfitness-garmin;
          };
        };
    };
}
