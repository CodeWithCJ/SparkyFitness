import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';
import { poseAssets } from './vite-pose-assets';
import { VitePWA } from 'vite-plugin-pwa';
import { reactClickToComponent } from 'vite-plugin-react-click-to-component';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const backendHost = process.env.VITE_BACKEND_HOST || 'localhost';
  const backendPort = process.env.VITE_BACKEND_PORT || '3010';
  const target = `http://${backendHost}:${backendPort}`;
  const localesDir = path.resolve(__dirname, 'public/locales');
  const availableLocales = fs.existsSync(localesDir)
    ? fs
        .readdirSync(localesDir)
        .filter((dir) =>
          fs.existsSync(path.join(localesDir, dir, 'translation.json'))
        )
        .sort()
    : [];
  return {
    // react-grid-layout reads process.env["NODE_ENV"] at runtime, but the
    // browser has no `process`. Shim just the env object so it resolves in both
    // dev and the production/Docker build (where mode === 'production'). Client
    // code here uses import.meta.env, so nothing else is affected.
    define: {
      'process.env': JSON.stringify({ NODE_ENV: mode }),
      __AVAILABLE_LOCALES__: JSON.stringify(availableLocales),
    },
    server: {
      host: '::',
      port: 8080,
      allowedHosts: true, // Allow all hosts in development to prevent HMR connection failures
      proxy: {
        '/health-data': {
          target: target,
          changeOrigin: true,
          rewrite: (path) => `/api${path}`, // Add /api/ prefix
          timeout: 120000,
          proxyTimeout: 120000,
        },
        '/api': {
          target: target,
          changeOrigin: true,
          timeout: 120000,
          proxyTimeout: 120000,
        },
        '/mcp': {
          target: target,
          changeOrigin: true,
          timeout: 120000,
          proxyTimeout: 120000,
        },
        '/uploads': {
          target: target,
          changeOrigin: true,
          timeout: 120000,
          proxyTimeout: 120000,
        },
      },
    },
    plugins: [
      tailwindcss(),
      react(),
      // Option+Right Click any element in dev to open its source in your editor.
      // Self-guards to `command === 'serve'`, so it's a no-op in production builds.
      reactClickToComponent(),
      poseAssets(),
      // Temporarily disabled for development to debug refresh issue
      // mode === "production" && VitePWA({...})
      mode === 'production' &&
        VitePWA({
          registerType: 'autoUpdate',
          manifest: {
            name: 'SparkyFitness',
            short_name: 'SparkyFitness',
            description: 'Your personal fitness companion',
            theme_color: '#000000',
            icons: [
              {
                src: 'images/icons/icon-192x192.png',
                sizes: '192x192',
                type: 'image/png',
              },
              {
                src: 'images/icons/icon-512x512.png',
                sizes: '512x512',
                type: 'image/png',
              },
            ],
          },
          workbox: {
            maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5MB
            // Rep counting is large and rarely opened: fetched on demand.
            globIgnores: [
              '**/vendor-three*',
              '**/vendor-pose*',
              '**/poseWorker*',
              'pose/**',
            ],
            navigateFallback: '/index.html',
            navigateFallbackDenylist: [/^\/api/, /^\/uploads/], // Don't serve index.html for API or Uploads
          },
        }),
    ].filter(Boolean),
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              // Large independent packages in their own chunks
              // Loaded only when a movement guide is opened.
              if (id.includes('/three/')) return 'vendor-three';
              if (id.includes('@mediapipe')) return 'vendor-pose';
              if (id.includes('recharts')) return 'vendor-recharts';
              if (id.includes('@radix-ui')) return 'vendor-radix';
              if (
                id.includes('@ericblade/quagga2') ||
                id.includes('html5-qrcode') ||
                id.includes('@zxing/library')
              )
                return 'vendor-scanners';
              if (id.includes('@dnd-kit')) return 'vendor-dnd';
              // Everything else (React, utilities, auth ) together to avoid dependency issues
              // This ensures React loads before anything that depends on it
              return 'vendor-others';
            }
          },
        },
      },
      chunkSizeWarningLimit: 1000,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@workspace/shared': path.resolve(__dirname, '../shared'),
      },
      dedupe: ['react', 'react-dom'],
    },
  };
});
