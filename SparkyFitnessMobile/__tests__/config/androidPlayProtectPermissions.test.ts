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

function stripXmlComments(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->/g, '');
}

function extractActiveQueriesBlock(xml: string): string {
  const withoutComments = stripXmlComments(xml);
  const match = withoutComments.match(/<queries\b[^>]*>([\s\S]*?)<\/queries>/);
  return match ? match[1] : '';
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

  it('keeps SparkyWearListenerService and omits NotificationListenerService and custom phone media bridge', () => {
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
    expect(fs.existsSync(bridgePath)).toBe(false);
  });

  it('keeps the Wear OS manifest free of Play Protect blocked permissions and QUERY_ALL_PACKAGES', () => {
    const wearManifestPath = path.join(
      MOBILE_ROOT,
      'targets/wearos/src/main/AndroidManifest.xml'
    );
    const wearManifest = fs.readFileSync(wearManifestPath, 'utf8');
    const wearManifestWithoutComments = stripXmlComments(wearManifest);

    for (const token of [
      ...PLAY_PROTECT_BLOCKED_TOKENS,
      'QUERY_ALL_PACKAGES',
    ]) {
      expect(wearManifestWithoutComments).not.toContain(token);
    }

    // Specific active (uncommented) zero-permission <queries> entries replace QUERY_ALL_PACKAGES.
    expect(
      extractActiveQueriesBlock(
        '<!-- <queries><package android:name="com.samsung.android.mediacontroller" /></queries> -->'
      )
    ).toBe('');

    const queriesBlock = extractActiveQueriesBlock(wearManifest);
    expect(queriesBlock).toMatch(
      /<intent\b[^>]*>[\s\S]*?<action\s+android:name="com\.google\.android\.wearable\.action\.MEDIA_CONTROLS"\s*\/>[\s\S]*?<\/intent>/
    );
    expect(queriesBlock).toMatch(
      /<intent\b[^>]*>[\s\S]*?<action\s+android:name="com\.google\.android\.wearable\.action\.MEDIA_CONTROLS_GATEWAY"\s*\/>[\s\S]*?<\/intent>/
    );
    expect(queriesBlock).toMatch(
      /<package\s+android:name="com\.google\.android\.wearable\.media\.sessions"\s*\/>/
    );
    expect(queriesBlock).toMatch(
      /<package\s+android:name="com\.samsung\.android\.mediacontroller"\s*\/>/
    );
    expect(queriesBlock).toMatch(
      /<package\s+android:name="com\.google\.android\.wearable\.app"\s*\/>/
    );
  });
});
