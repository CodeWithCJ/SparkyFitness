import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { fetchOngoingEpisodes } from '../services/api/symptomsApi';
import {
  resumeSymptomNudges,
  stopSymptomNudges,
} from '../services/symptomReminderService';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';

/**
 * Makes the ongoing symptom episode nudges follow the Symptoms switch in
 * Settings → Features (#3487): turned off, they stop (and those already shown
 * are cleared); turned back on, each one the switch held back comes back at
 * its own time if its episode is still ongoing. While the app cannot tell
 * whether Symptoms is on (the choices are loading, the read failed, or it
 * opened offline), they are left as they are. Never writes a preference, and
 * episodes logged elsewhere (the web, another phone, the assistant) get no
 * new nudge here.
 */
const SymptomNudgeReconciler: React.FC = () => {
  const {
    state: featureState,
    readAt: choicesReadAt,
    refetch: refetchFeatureState,
  } = useFeatureOnState('symptoms');
  // With no server at all there is no switch to read, and nothing to bring
  // back, since resuming reads the episodes from the server.
  const { activeConfigId, isLoading: isLoadingServer } = useServerConfigs();
  const noActiveServer = !isLoadingServer && activeConfigId === null;
  // An account change clears the query cache, which does not tell the
  // choices query above; the account-changed event renders this again, so it
  // reads the new account's switch.
  const readUnderAccount = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );

  useEffect(() => {
    if (featureState === 'off') {
      void stopSymptomNudges();
      return;
    }
    if (featureState === 'unknown' || noActiveServer) return;
    // On: does nothing unless the switch held some back. A read of the
    // choices that comes later (choicesReadAt) tries again after a resume
    // that could not reach the server.
    void resumeSymptomNudges(fetchOngoingEpisodes);
  }, [featureState, choicesReadAt, noActiveServer, readUnderAccount]);

  // A switch made on another phone applies when the app comes back.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetchFeatureState();
    });
    return () => subscription.remove();
  }, [refetchFeatureState]);

  return null;
};

export default SymptomNudgeReconciler;
