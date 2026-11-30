import { afterEach, describe, expect, it, vi } from 'vitest';

describe('initializeBlockedUsers', () => {
    afterEach(() => {
        vi.resetModules();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it('resolves username blocklist entries through the backend user lookup API', async () => {
        const lookupUsersByName = vi.fn(async () => ({
            alice: { id: 42, nickname: 'Alice' },
            bob: { id: 84, nickname: 'Bob' },
        }));
        const update = vi.fn();
        const save = vi.fn();

        vi.doMock('@/utils/api/users', () => ({ lookupUsersByName }));
        vi.stubGlobal('window', {
            CHOBITS_UID: '1',
            CHOBITS_USERNAME: 'tester',
            data_ignore_users: ['100', 'alice', 'cached', 'bob'],
        });
        vi.stubGlobal('chiiApp', {
            cloud_settings: {
                getAll: () => ({ dollars_blocked_cache: JSON.stringify({ cached: '300' }) }),
                update,
                save,
            },
        });

        const { blockedUsers, initializeBlockedUsers } = await import('./user');

        await initializeBlockedUsers();

        expect(lookupUsersByName).toHaveBeenCalledWith(['alice', 'bob']);
        expect(blockedUsers.value).toEqual(new Set(['100', '300', '42', '84']));
        expect(update).toHaveBeenCalledWith({
            dollars_blocked_cache: JSON.stringify({ cached: '300', alice: '42', bob: '84' }),
        });
        expect(save).toHaveBeenCalledOnce();
    });
});

function createMemoryStorage(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, String(value)); },
        removeItem: (key: string) => { store.delete(key); },
        store,
    };
}

describe('settings persistence', () => {
    afterEach(() => {
        vi.resetModules();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    function stubSite(cloudValues: Record<string, string>, localValues: Record<string, string> = {}) {
        const update = vi.fn();
        const save = vi.fn();
        const storage = createMemoryStorage(localValues);
        vi.stubGlobal('window', { CHOBITS_UID: '1', CHOBITS_USERNAME: 'tester' });
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('chiiApp', {
            cloud_settings: { getAll: () => cloudValues, update, save },
        });
        return { update, save, storage };
    }

    it('defaults inputLayout to auto and ignores inputLayout synced from cloud settings', async () => {
        stubSite({ inputLayout: 'double', linkPreview: 'false' });

        const { loadSettingsFromCloud, settings } = await import('./user');
        loadSettingsFromCloud();

        expect(settings.value.inputLayout).toBe('auto');
        expect(settings.value.linkPreview).toBe(false);
    });

    it('loads inputLayout per device from localStorage and normalizes invalid values', async () => {
        stubSite({ inputLayout: 'double' }, { 'dollars.inputLayout': 'single' });
        const { loadSettingsFromCloud, settings } = await import('./user');
        loadSettingsFromCloud();
        expect(settings.value.inputLayout).toBe('single');

        vi.resetModules();
        stubSite({}, { 'dollars.inputLayout': 'bogus' });
        const reloaded = await import('./user');
        reloaded.loadSettingsFromCloud();
        expect(reloaded.settings.value.inputLayout).toBe('auto');
    });

    it('still applies the device inputLayout when cloud settings are unavailable', async () => {
        stubSite(undefined as unknown as Record<string, string>, { 'dollars.inputLayout': 'double' });
        const { loadSettingsFromCloud, settings } = await import('./user');
        loadSettingsFromCloud();
        expect(settings.value.inputLayout).toBe('double');
    });

    it('saves inputLayout to localStorage instead of cloud settings', async () => {
        const { update, save, storage } = stubSite({});
        const { saveSettings, settings } = await import('./user');
        settings.value = { ...settings.value, inputLayout: 'double' };

        saveSettings();

        expect(storage.store.get('dollars.inputLayout')).toBe('double');
        expect(update).toHaveBeenCalledOnce();
        expect(update.mock.calls[0][0]).not.toHaveProperty('inputLayout');
        expect(update.mock.calls[0][0]).toHaveProperty('linkPreview', 'true');
        expect(save).toHaveBeenCalledOnce();
    });
});
