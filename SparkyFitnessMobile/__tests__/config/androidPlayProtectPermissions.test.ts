import fs from 'fs';
import path from 'path';

const MOBILE_ROOT = path.resolve(__dirname, '../..');

/**
 * Permissions and service bindings that trigger Google Play Protect Enhanced
 * Fraud Protection's hard block on sideloaded APKs (GitHub Releases / Downloads).
 */
const PLAY_PROTECT_BLOCKED_TOKENS = [
  'BIND_NOTIFICATION_LISTENER_SERVICE',
  'android.service.notification.NotificationListenerService',
  'RECEIVE_SMS',
  'READ_SMS',
  'BIND_ACCESSIBILITY_SERVICE',
  'android.accessibilityservice.AccessibilityService',
];

function collectFiles(dir: string, predicate: (filePath: string) => boolean) {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'build' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, predicate));
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

describe('Android sideloading Play Protect permission guard', () => {
  it('does not declare Play Protect Enhanced Fraud Protection permissions in phone manifests, plugins, or config', () => {
    const manifestFiles = collectFiles(
      path.join(MOBILE_ROOT, 'modules'),
      (filePath) => filePath.endsWith('AndroidManifest.xml')
    );
    const pluginFiles = collectFiles(
      path.join(MOBILE_ROOT, 'plugins'),
      (filePath) => filePath.endsWith('.ts') || filePath.endsWith('.js')
    );
    const filesToCheck = [
      path.join(MOBILE_ROOT, 'app.config.ts'),
      path.join(MOBILE_ROOT, 'app.json'),
      ...manifestFiles,
      ...pluginFiles,
    ];

    expect(manifestFiles.length).toBeGreaterThan(0);

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const token of PLAY_PROTECT_BLOCKED_TOKENS) {
        expect({
          file: path.relative(MOBILE_ROOT, filePath),
          content,
        }).not.toEqual(
          expect.objectContaining({
            content: expect.stringContaining(token),
          })
        );
      }
    }
  });

  it('keeps SparkyWearListenerService and the AudioManager phone media bridge without NotificationListenerService', () => {
    const watchManifestPath = path.join(
      MOBILE_ROOT,
      'modules/watch-connectivity/android/src/main/AndroidManifest.xml'
    );
    const watchManifest = fs.readFileSync(watchManifestPath, 'utf8');
    expect(watchManifest).toContain('SparkyWearListenerService');
    expect(watchManifest).not.toContain('SparkyMediaListenerService');

    const listenerPath = path.join(
      MOBILE_ROOT,
      'modules/watch-connectivity/android/src/main/java/expo/modules/watchconnectivity/SparkyMediaListenerService.kt'
    );
    expect(fs.existsSync(listenerPath)).toBe(false);

    const bridgePath = path.join(
      MOBILE_ROOT,
      'modules/watch-connectivity/android/src/main/java/expo/modules/watchconnectivity/PhoneMediaBridge.kt'
    );
    const bridgeSource = fs.readFileSync(bridgePath, 'utf8');
    expect(bridgeSource).not.toContain('NotificationListenerService');
    expect(bridgeSource).not.toContain('ACTION_NOTIFICATION_LISTENER_');
    expect(bridgeSource).toContain('dispatchMediaKeyEvent');
    expect(bridgeSource).toContain('adjustStreamVolume');
  });
});
