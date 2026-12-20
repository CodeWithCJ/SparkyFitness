import { describe, expect, test, vi, beforeEach } from 'vitest';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('https', () => ({ default: { get: vi.fn() } }));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isVersionCheckEnabled: vi.fn(),
}));
import axios from 'axios';
import https from 'https';
import { isVersionCheckEnabled } from '../models/globalSettingsRepository.js';

import announcementService, {
  parseFrontmatter,
} from '../services/announcementService.js';

describe('announcementService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isVersionCheckEnabled).mockResolvedValue(true);
    vi.mocked(axios.get).mockRejectedValue(new Error('offline'));
    vi.mocked(https.get).mockImplementation((() => {
      throw new Error('offline');
    }) as never);
  });

  test('makes no request to GitHub and shows nothing when the release check is turned off', async () => {
    vi.mocked(isVersionCheckEnabled).mockResolvedValue(false);
    const result = await announcementService.getLatestAnnouncement(true);
    expect(axios.get).not.toHaveBeenCalled();
    expect(https.get).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 'none', active: false });
  });

  test('remembers a failed lookup instead of asking GitHub again', async () => {
    process.env.NODE_ENV = 'production';
    try {
      await announcementService.getLatestAnnouncement();
      const calls = vi.mocked(axios.get).mock.calls.length;
      await announcementService.getLatestAnnouncement();
      expect(vi.mocked(axios.get).mock.calls.length).toBe(calls);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  test('should parse YAML frontmatter and markdown body correctly', () => {
    const md = `---
id: notice-test-123
active: true
title: Maintenance Alert
---

### System Update

We will be upgrading servers on **August 1st**.
`;

    const parsed = parseFrontmatter(md);
    expect(parsed.frontmatter.id).toBe('notice-test-123');
    expect(parsed.frontmatter.active).toBe(true);
    expect(parsed.frontmatter.title).toBe('Maintenance Alert');
    expect(parsed.body).toContain('### System Update');
    expect(parsed.body).toContain('August 1st');
  });

  test('should handle frontmatter with extra leading --- lines', () => {
    const md = `---

---
id: notice-test-456
active: true
title: Extra Line Test
---

### Content Here
`;

    const parsed = parseFrontmatter(md);
    expect(parsed.frontmatter.id).toBe('notice-test-456');
    expect(parsed.frontmatter.active).toBe(true);
    expect(parsed.frontmatter.title).toBe('Extra Line Test');
    expect(parsed.body).toContain('### Content Here');
  });

  test('should return local fallback announcement when offline or fetching', async () => {
    const result = await announcementService.getLatestAnnouncement();
    expect(result).toBeDefined();
    expect(typeof result.id).toBe('string');
    expect(typeof result.active).toBe('boolean');
    expect(typeof result.message).toBe('string');
  });
});
