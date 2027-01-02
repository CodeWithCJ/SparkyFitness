import {
  loadAllEnabledPermissions,
  enabledWritebackPermissions,
  enabledReadPermissionsForRecordType,
} from '../../../src/services/shared/healthPermissionSets';

describe('healthPermissionSets', () => {
  describe('enabledWritebackPermissions', () => {
    it('returns the write direction only for writeback metrics that are on', () => {
      const perms = enabledWritebackPermissions({
        hydration: true,
        nutrition: false,
      });
      expect(perms).toEqual([{ accessType: 'write', recordType: 'Hydration' }]);
    });

    it('returns nothing when no writeback metric is on', () => {
      expect(enabledWritebackPermissions({})).toEqual([]);
      expect(enabledWritebackPermissions({ hydration: false })).toEqual([]);
    });

    it('scopes to the requested record types', () => {
      const perms = enabledWritebackPermissions(
        { hydration: true, nutrition: true },
        new Set(['Hydration'])
      );
      expect(perms).toEqual([{ accessType: 'write', recordType: 'Hydration' }]);
    });
  });

  describe('enabledReadPermissionsForRecordType', () => {
    it('returns the read direction when that metric is on', () => {
      const perms = enabledReadPermissionsForRecordType(
        { isHydrationSyncEnabled: true },
        'Hydration'
      );
      expect(perms).toEqual([{ accessType: 'read', recordType: 'Hydration' }]);
    });

    it('returns nothing when the read metric is off — an off direction is never requested', () => {
      expect(
        enabledReadPermissionsForRecordType(
          { isHydrationSyncEnabled: false },
          'Hydration'
        )
      ).toEqual([]);
    });

    it('ignores metrics for other record types', () => {
      expect(
        enabledReadPermissionsForRecordType(
          { isHydrationSyncEnabled: true },
          'Nutrition'
        )
      ).toEqual([]);
    });
  });
});

describe('permission inventory', () => {
  const account = {
    current: () => true,
    key: (name: string) => 'wb:owner:' + name,
    importKey: (name: string) => 'wb:destination:' + name,
    check: () => {},
  };

  it('never treats device-wide settings as consent for an unverified account', async () => {
    const load = jest.fn().mockResolvedValue(false);
    load.mockImplementation(async (key: string) => key === 'syncStepsEnabled');
    const local = await loadAllEnabledPermissions(load, null);
    expect(local).toEqual([]);
    expect(load).not.toHaveBeenCalled();
    expect(local.some((p) => p.accessType === 'write')).toBe(false);
    await expect(
      loadAllEnabledPermissions(load, {
        ...account,
        check: () => {
          throw new Error('switched');
        },
      })
    ).rejects.toThrow('switched');
  });

  it('loads both directions for the verified profile and rejects a failed preference read', async () => {
    const load = jest.fn(
      async (key: string) =>
        key === 'wb:owner:writebackHydrationEnabled' ||
        key === 'wb:destination:syncStepsEnabled'
    );
    const permissions = await loadAllEnabledPermissions(
      load as jest.Mock,
      account
    );
    expect(permissions).toContainEqual({
      accessType: 'read',
      recordType: 'Steps',
    });
    expect(permissions).toContainEqual({
      accessType: 'write',
      recordType: 'Hydration',
    });
    expect(load).toHaveBeenCalledWith(
      'wb:owner:writebackHydrationEnabled',
      'permission'
    );
    load.mockRejectedValueOnce(new Error('disk'));
    await expect(
      loadAllEnabledPermissions(load as jest.Mock, account)
    ).rejects.toThrow('disk');
  });
});
