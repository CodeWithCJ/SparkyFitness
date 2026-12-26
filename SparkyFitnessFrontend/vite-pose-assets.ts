import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Serves the body tracker (WebAssembly and model) from this site under
 * `/pose/`, so no part of it is fetched from another server.
 */
export function poseAssets(): Plugin {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const require = createRequire(import.meta.url);
  const wasmDir = path.join(
    path.dirname(require.resolve('@mediapipe/tasks-vision')),
    'wasm'
  );
  const files = new Map<string, string>([
    [
      'pose/pose_landmarker_full.task',
      path.resolve(
        here,
        '../SparkyFitnessMobile/modules/pose-tracking/assets/pose_landmarker_full.task'
      ),
    ],
    ...[
      'vision_wasm_module_internal.js',
      'vision_wasm_module_internal.wasm',
    ].map((name): [string, string] => [
      `pose/wasm/${name}`,
      path.join(wasmDir, name),
    ]),
  ]);
  return {
    name: 'sparky-pose-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0].slice(1);
        const file = files.get(url);
        if (!file) return next();
        res.setHeader(
          'Content-Type',
          url.endsWith('.wasm')
            ? 'application/wasm'
            : url.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream'
        );
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [fileName, source] of files) {
        this.emitFile({
          type: 'asset',
          fileName,
          source: fs.readFileSync(source),
        });
      }
    },
  };
}
