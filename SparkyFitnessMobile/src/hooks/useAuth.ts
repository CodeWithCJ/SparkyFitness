import { beginAccountChange } from '../offline/accountGeneration';
import { useManualSyncStatusStore } from '../stores/manualSyncStatusStore';
import { notifyAccountChanged, notifyDiaryDaySaved } from '../offline/events';
import { clearAllOfflineImages } from '../offline/offlineImages';
import { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import {
  clearAuthCookies,
  setOnSessionExpired,
  setOnNoConfigs,
  setOnIdentityChanged,
  suppressSessionExpired,
} from '../services/api/authService';
import {
  clearServerConfigCache,
  setOnServerConfigDeleted,
  setOnServerConfigsChanged,
  takeIdentityChangeServerConfigIds,
} from '../services/storage';
import type { ServerConfig } from '../services/storage';
import { addLog } from '../services/LogService';
import { clearBackgroundWater } from '../services/backgroundWater';
import { refreshClientCertificateHosts } from '../services/clientCertificate';
import { clearAndroidWidgetSnapshots } from '../services/androidWidgetSyncService';
import { clearIosTrackerWidgetSnapshots } from '../services/trackerWidgetStorage';
import { endFastingActivity } from '../services/fastingLiveActivity';
import { cancelMedicationRemindersForAccountChange } from '../services/medicationReminderService';
import { holdRecording } from '../services/repRecordingHolder';
import { cancelSymptomNudgesForAccountChange } from '../services/symptomReminderService';
import { cancelFuelingSession } from '../services/fuelingReminders';
import { cancelBedtimeRemindersForAccountChange } from '../services/bedtimeReminderService';
import { cancelImmunizationRemindersForAccountChange } from '../services/immunizationReminderService';
import { cancelRefillReminders } from '../services/refillReminderService';
import { cancelRoutineRemindersForAccountChange } from '../services/routineReminderService';
import { cancelCoachNotificationsForAccountChange } from '../services/coachNotificationService';
import {
  cancelChallengeWeekNotifications,
  dismissDeliveredChallengeWeekNotifications,
  enqueueChallengeWeekNotificationTask,
} from '../services/challengeWeekNotificationService';
import {
  deleteWatchTelemetryForConfig,
  notifyWatchTelemetryAccountSwitch,
} from '../utils/watchTelemetryPersistence';
import { useFoodSearchSelectionStore } from '../stores/foodSearchSelectionStore';
import { useGuidedCheckInStore } from '../stores/guidedCheckInStore';

export type AuthModalReason = 'session_expired' | 'no_configs' | null;

export function useAuth() {
  const queryClient = useQueryClient();
  const [authModalReason, setAuthModalReason] = useState<AuthModalReason>(null);
  const [expiredConfigId, setExpiredConfigId] = useState<string | null>(null);
  const [switchToApiKeyConfig, setSwitchToApiKeyConfig] =
    useState<ServerConfig | null>(null);

  useEffect(() => {
    setOnSessionExpired((configId) => {
      setSwitchToApiKeyConfig(null);
      setExpiredConfigId(configId);
      setAuthModalReason((prev) => {
        if (!prev) {
          clearServerConfigCache();
          suppressSessionExpired(true);
        }
        return 'session_expired';
      });
    });
    setOnNoConfigs(() => {
      setSwitchToApiKeyConfig(null);
      setAuthModalReason('no_configs');
    });
    // A deleted config's saved watch telemetry and queued batches can never
    // be posted again.
    setOnServerConfigDeleted(async (id) => {
      await deleteWatchTelemetryForConfig(id);
      useManualSyncStatusStore.getState().clearServer(id);
    });
    // The TLS client certificate is only ever shown to the saved servers, so
    // the native side is told whenever that list changes, and once at start.
    const syncClientCertificateHosts = () => {
      void refreshClientCertificateHosts().catch((err: unknown) => {
        addLog(`Failed to update client certificate hosts: ${err}`, 'WARNING');
      });
    };
    setOnServerConfigsChanged(syncClientCertificateHosts);
    syncClientCertificateHosts();
    // Everything cached under the previous account has to go, or the new one
    // reads it until each query happens to refetch.
    setOnIdentityChanged(async () => {
      // Watch telemetry is kept per config, so every config the old identity
      // may have used is purged: the ones switched away from, captured
      // before the switch, and the active one. The reader is retried until it
      // succeeds; restore waits until the ids are read and purged.
      notifyWatchTelemetryAccountSwitch(takeIdentityChangeServerConfigIds);
      useManualSyncStatusStore.getState().clearAll();
      queryClient.clear();
      // The challenge week notices carry the previous account's challenge
      // names, members and totals, and no account to tell them apart. With
      // the cache gone the reconciler waits for the new account's reads and
      // would leave them scheduled, so they are cancelled here, in its queue
      // so a run already under way cannot schedule them again after. Queued
      // before any await, so a run for the new account always comes after.
      // Those already shown are dismissed too.
      void enqueueChallengeWeekNotificationTask(async () => {
        await cancelChallengeWeekNotifications();
        await dismissDeliveredChallengeWeekNotifications();
      });
      // Medication reminders carry the previous account's medication names
      // too, and while the new account's feature choices are not known yet
      // the reconciler leaves the active server's reminders as they are, so
      // two accounts on one server would keep the old one's. They go here, in
      // the reminders' own queue, before any await; the new account's
      // reconcile comes after (the reconciler is told below).
      void cancelMedicationRemindersForAccountChange().catch((err: unknown) => {
        addLog(`Failed to cancel the medication reminders: ${err}`, 'WARNING');
      });
      // Refill reminders name the previous account's medicines.
      void cancelRefillReminders();
      // Vaccine reminders name the previous account's vaccines and are kept
      // while the new account's records load, so they go here too, in their
      // own queue, before any await.
      void cancelImmunizationRemindersForAccountChange().catch(
        (err: unknown) => {
          addLog(`Failed to cancel the vaccine reminders: ${err}`, 'WARNING');
        }
      );
      // Bedtime reminders are the previous account's times.
      void cancelBedtimeRemindersForAccountChange();
      // Routine reminders name the previous account's routines and are kept
      // while the new account's routines load, so they go here too, in their
      // own queue, before any await.
      void cancelRoutineRemindersForAccountChange().catch((err: unknown) => {
        addLog(`Failed to cancel the routine reminders: ${err}`, 'WARNING');
      });
      // The ongoing symptom episode nudges name the previous account's
      // symptoms and carry only the server, so they go here too, with the
      // lists the Symptoms switch held back, in their own queue before any
      // await.
      // The last camera set or video belongs to the previous account.
      holdRecording(null);
      void cancelSymptomNudgesForAccountChange().catch((err: unknown) => {
        addLog(
          `Failed to cancel the symptom episode nudges: ${err}`,
          'WARNING'
        );
      });
      // A running fueling plan names the previous account's product and saved
      // food, so it goes here too, in its own queue before any await.
      void cancelFuelingSession().catch((err: unknown) => {
        addLog(`Failed to cancel the fueling plan: ${err}`, 'WARNING');
      });
      // Coach notifications and alert cursors carry only the saved server,
      // so they are cleared here before any await as well. Keeping the coach
      // cleanup gate open until beginAccountChange and clearAuthCookies finish
      // ensures foreground/resume coach fetches cannot race ahead of the
      // cookie sweep and read the departing account.
      let releaseCoachIdentityGate!: () => void;
      const coachIdentityReady = new Promise<void>((resolve) => {
        releaseCoachIdentityGate = resolve;
      });
      try {
        void cancelCoachNotificationsForAccountChange(coachIdentityReady).catch(
          (err: unknown) => {
            addLog(
              `Failed to cancel the coach notifications: ${err}`,
              'WARNING'
            );
          }
        );
        // Data saved for offline use belongs to the previous account too; the
        // next refresh downloads the new one's. Waiting uploads are kept and
        // stay with the account that made them.
        // Awaited like the cookie sweep below: the documents are keyed by
        // server configuration, not by account, so a read that overtook this
        // DELETE would answer from the previous account's copy. Reads of the
        // saved copy wait for it (and stay closed if it fails, also after a
        // restart), and work under way for the previous account (a refresh, a
        // request that stores its answer) is told to stop writing.
        await beginAccountChange();
        // A Diary read that ran meanwhile is read again.
        notifyDiaryDaySaved();
        // Pictures of the shared exercise library carry no account data, so
        // that sweep does not hold the switch up.
        void clearAllOfflineImages().catch((err: unknown) => {
          addLog(`Failed to clear saved pictures: ${err}`, 'WARNING');
        });
        // The widgets' snapshots carry no account either, and the Quick Settings
        // tile shows the calorie figure on the lock screen. Cleared in the same
        // turn as the cache, so no summary of the previous account is pushed
        // after it.
        void clearAndroidWidgetSnapshots().catch((err: unknown) => {
          addLog(`Failed to clear the widget snapshots: ${err}`, 'WARNING');
        });
        // The iOS fasting and medication snapshots name medicines.
        endFastingActivity();
        try {
          clearIosTrackerWidgetSnapshots();
        } catch (err) {
          addLog(`Failed to clear the iOS widget snapshots: ${err}`, 'WARNING');
        }
        // The Siri and Shortcuts copy holds the previous login and proxy
        // headers; the dashboard writes a fresh one once the new identity's
        // preferences and container load.
        void clearBackgroundWater().catch((err: unknown) => {
          addLog(`Failed to clear the shortcut login copy: ${err}`, 'WARNING');
        });
        // The multi-select food basket store is the same kind of identity-
        // carrying global as the caches and the cookie jar below: it holds the
        // previous account's food ids, meal-type ids, and batch outcomes, and
        // would happily submit them under the new account. cancelBatch also
        // invalidates any submission still in flight — its outcomes are
        // discarded rather than reconciled into the cleared basket.
        useFoodSearchSelectionStore.getState().cancelBatch();
        // The guided check-in left part-way belongs to the account that started
        // it (its saved flags and its mood check-in id), so the next account is
        // never offered to continue it.
        useGuidedCheckInStore.getState().clearProgress();
        // The cookie jar is the third thing carrying identity, and the only one
        // that survives dropping every cache: it belongs to the native HTTP
        // client and is keyed by host, not by configured server, so two accounts
        // on one server share it. The sign-in paths already clear it for exactly
        // this reason; the identity changes that skip sign-in (switching the
        // active server, deleting it) reach here instead. Left in place, the
        // server resolves the stale cookie ahead of the Bearer token this app
        // sends and answers as the account we just left. Awaited, unlike the
        // image sweep below, because the next request must not overtake it.
        // A failure is reported rather than passed over: it leaves a session
        // cookie that a server which prefers it over the Bearer token would
        // answer from, so the reader needs to know the sweep did not happen.
        if (!(await clearAuthCookies())) {
          addLog(
            'Identity changed but the cookie jar was not cleared; requests may still carry the previous session.',
            'ERROR'
          );
        }
      } finally {
        releaseCoachIdentityGate();
      }
      // The cache cleared above does not tell the observers already mounted.
      // Those outside the screens (the medication reminder reconciler, which
      // has no focus to refetch on) render again on this and read the new
      // account, so its reminders are scheduled again after the cancel above
      // without waiting for the app to come back to the foreground.
      notifyAccountChanged();
      // The image caches go too, but for data at rest rather than for what the
      // next account can see: every server-backed image URI carries a uuid --
      // `check-in-photos/file/{uuid}` and `/uploads/{domain}/{id}/{uuid}-name`
      // -- so the new account cannot request a path that resolves to the
      // previous one's bytes. What it can do is leave a departed account's
      // progress photos sitting in the app's disk cache indefinitely, which is
      // why this is deliberately not awaited: nothing on screen depends on it,
      // and blocking a sign-in on a disk sweep would buy nothing. A failure is
      // logged rather than swallowed, since it leaves those files behind.
      void Image.clearMemoryCache().catch((err: unknown) => {
        addLog(`Failed to clear the image memory cache: ${err}`, 'WARNING');
      });
      void Image.clearDiskCache().catch((err: unknown) => {
        addLog(`Failed to clear the image disk cache: ${err}`, 'WARNING');
      });
    });
  }, [queryClient]);

  const dismissModal = useCallback(() => {
    setAuthModalReason(null);
    setExpiredConfigId(null);
    setSwitchToApiKeyConfig(null);
    suppressSessionExpired(false);
  }, []);

  const handleLoginSuccess = useCallback(() => {
    setAuthModalReason(null);
    setExpiredConfigId(null);
    setSwitchToApiKeyConfig(null);
    suppressSessionExpired(false);
  }, []);

  // Transition from ReauthModal to ServerConfigModal in API key mode.
  // Keeps suppressSessionExpired(true) active so 401s don't re-trigger
  // the reauth modal while the user is entering an API key.
  const handleSwitchToApiKey = useCallback((config: ServerConfig) => {
    setAuthModalReason(null);
    setExpiredConfigId(null);
    setSwitchToApiKeyConfig(config);
  }, []);

  const handleSwitchToApiKeyDone = useCallback(() => {
    setSwitchToApiKeyConfig(null);
    suppressSessionExpired(false);
  }, []);

  return {
    authModalReason,
    showReauthModal: authModalReason === 'session_expired',
    showSetupModal: authModalReason === 'no_configs',
    showApiKeySwitchModal: switchToApiKeyConfig !== null,
    expiredConfigId,
    switchToApiKeyConfig,
    dismissModal,
    handleLoginSuccess,
    handleSwitchToApiKey,
    handleSwitchToApiKeyDone,
  };
}
