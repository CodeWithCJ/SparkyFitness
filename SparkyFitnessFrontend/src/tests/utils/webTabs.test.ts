import type { TFunction } from 'i18next';
import type { FeatureKey, WebHideableTabId } from '@workspace/shared';
import {
  choiceFeatureLabel,
  cycleTabLabel,
  knownHiddenWebTabs,
  visibleModuleTabs,
  webTabFeature,
  withWebTabHidden,
} from '@/constants/webTabs';
import { translateForTest } from '@/tests/mocks/reactI18next';

const t = translateForTest as unknown as TFunction;
const none = new Set<WebHideableTabId>();
const cycleSettings = { mode: 'standard', discreet_mode: false } as const;
const allOn = () => true;

const ids = (
  hidden: Set<WebHideableTabId>,
  isFeatureOn: (key: FeatureKey) => boolean = allOn
) =>
  visibleModuleTabs(t, hidden, isFeatureOn, cycleSettings).map((tab) => tab.id);

describe('visibleModuleTabs', () => {
  it('shows every module tab when nothing is hidden and every feature is on', () => {
    expect(ids(none)).toEqual([
      'journal',
      'checkin',
      'cycle',
      'medications',
      'labs',
      'immunizations',
      'injuries',
      'reports',
      'foods',
      'exercises',
      'goals',
    ]);
  });

  it('shows the cycle tab only while the cycle feature is on', () => {
    const asked: FeatureKey[] = [];
    const cycleOff = (key: FeatureKey) => {
      asked.push(key);
      return key !== 'cycle';
    };
    expect(ids(none, cycleOff)).not.toContain('cycle');
    expect(ids(none, cycleOff)).toContain('checkin');
    expect(asked).toContain('cycle');
  });

  it('shows the lab results tab only while its feature is on', () => {
    const labsOff = (key: FeatureKey) => key !== 'labResults';
    expect(ids(none, labsOff)).not.toContain('labs');
    expect(ids(none, labsOff)).toContain('medications');
  });

  it('shows the medications tab and its + menu entry only while its feature is on', () => {
    const medicationsOff = (key: FeatureKey) => key !== 'medications';
    const tabs = visibleModuleTabs(t, none, medicationsOff, cycleSettings);
    expect(tabs.map((tab) => tab.id)).not.toContain('medications');
    expect(
      tabs.filter((tab) => tab.inPlusMenu).map((tab) => tab.id)
    ).not.toContain('medications');
    expect(ids(none, medicationsOff)).toContain('labs');
  });

  it('names the cycle tab from its settings, also before they load', () => {
    const cycleTab = (settings: Parameters<typeof visibleModuleTabs>[3]) =>
      visibleModuleTabs(t, none, allOn, settings).find(
        (tab) => tab.id === 'cycle'
      )?.label;
    expect(cycleTab({ ...cycleSettings, discreet_mode: true })).toBe(
      'Wellness'
    );
    expect(cycleTab(null)).toBe('Cycle');
  });

  it('leaves out the tabs the person hid', () => {
    expect(ids(new Set<WebHideableTabId>(['labs', 'reports']))).toEqual([
      'journal',
      'checkin',
      'cycle',
      'medications',
      'immunizations',
      'injuries',
      'foods',
      'exercises',
      'goals',
    ]);
  });

  it('keeps Reports out of the + menu and the rest in it', () => {
    const plusMenu = visibleModuleTabs(t, none, allOn, cycleSettings)
      .filter((tab) => tab.inPlusMenu)
      .map((tab) => tab.id);
    expect(plusMenu).not.toContain('reports');
    expect(plusMenu).toContain('labs');
  });

  it('shows Challenges only while they are available', () => {
    expect(ids(none)).not.toContain('challenges');
    const withChallenges = visibleModuleTabs(
      t,
      none,
      allOn,
      cycleSettings,
      true
    );
    expect(withChallenges.map((tab) => tab.id)).toContain('challenges');
    expect(withChallenges.find((tab) => tab.id === 'challenges')).toMatchObject(
      { path: '/challenges', label: 'Challenges', inPlusMenu: true }
    );
    expect(
      visibleModuleTabs(
        t,
        new Set<WebHideableTabId>(['challenges']),
        allOn,
        cycleSettings,
        true
      ).map((tab) => tab.id)
    ).not.toContain('challenges');
  });

  it('gives each tab its label and path', () => {
    const labs = visibleModuleTabs(t, none, allOn, cycleSettings).find(
      (tab) => tab.id === 'labs'
    );
    expect(labs).toMatchObject({ path: '/labs', label: 'Lab results' });
  });
});

describe('webTabFeature', () => {
  it('names the feature a tab belongs to', () => {
    expect(webTabFeature('labs')).toBe('labResults');
    expect(webTabFeature('medications')).toBe('medications');
    expect(webTabFeature('goals')).toBeUndefined();
  });
});

describe('choiceFeatureLabel', () => {
  it('names a feature like its tab', () => {
    expect(choiceFeatureLabel(t, 'labResults')).toBe('Lab results');
    expect(choiceFeatureLabel(t, 'medications')).toBe('Medications');
  });

  it('names oral care, which has no tab of its own', () => {
    expect(choiceFeatureLabel(t, 'oralCare')).toBe('Oral care');
  });

  it('names fasting like its report, as its Check-In tab is shared with mood', () => {
    expect(choiceFeatureLabel(t, 'fasting')).toBe('Fasting');
  });

  it('names mindfulness like its Check-In tab', () => {
    expect(choiceFeatureLabel(t, 'mindfulness')).toBe('Mindfulness');
    const keyOf = ((key: string) => key) as unknown as TFunction;
    expect(choiceFeatureLabel(keyOf, 'mindfulness')).toBe(
      'checkIn.tabs.mindfulness'
    );
  });

  it('names symptoms like its Check-In tab, as it has no module tab', () => {
    expect(choiceFeatureLabel(t, 'symptoms')).toBe('Symptoms');
    const keyOf = ((key: string) => key) as unknown as TFunction;
    expect(choiceFeatureLabel(keyOf, 'symptoms')).toBe('checkIn.tabs.symptoms');
  });
});

describe('cycleTabLabel', () => {
  it('never says Cycle in discreet mode', () => {
    expect(cycleTabLabel(t, { ...cycleSettings, discreet_mode: true })).toBe(
      'Wellness'
    );
    expect(cycleTabLabel(t, { ...cycleSettings, mode: 'pregnant' })).toBe(
      'Pregnancy'
    );
    expect(cycleTabLabel(t, cycleSettings)).toBe('Cycle');
  });
});

describe('knownHiddenWebTabs', () => {
  it('keeps known ids in bar order and ignores anything else', () => {
    expect(knownHiddenWebTabs(['goals', 'fasting', 'labs', 3])).toEqual([
      'labs',
      'goals',
    ]);
    expect(knownHiddenWebTabs(null)).toEqual([]);
    expect(knownHiddenWebTabs('labs')).toEqual([]);
  });
});

describe('withWebTabHidden', () => {
  it('adds or removes one tab and keeps bar order', () => {
    expect(withWebTabHidden(['goals'], 'labs', true)).toEqual([
      'labs',
      'goals',
    ]);
    expect(withWebTabHidden(['labs', 'goals'], 'labs', false)).toEqual([
      'goals',
    ]);
    expect(withWebTabHidden(['labs'], 'labs', true)).toEqual(['labs']);
    expect(withWebTabHidden([], 'labs', false)).toEqual([]);
  });
});
