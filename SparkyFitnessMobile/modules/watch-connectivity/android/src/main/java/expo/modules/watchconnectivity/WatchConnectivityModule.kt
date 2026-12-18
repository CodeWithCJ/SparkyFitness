package expo.modules.watchconnectivity

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.wear.remote.interactions.RemoteActivityHelper
import com.facebook.react.bridge.ReadableMap
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.watchconnectivity.garmin.GARMIN_TYPE_REQUEST_CONTEXT
import expo.modules.watchconnectivity.garmin.GarminLink
import expo.modules.watchconnectivity.garmin.GarminOutboundMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyStore
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.IdentityHashMap
import java.util.LinkedHashMap
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val TAG = "WatchConnectivity"
private const val WEAR_COMPANION_CAPABILITY = "sparky_wear_companion"
internal const val PREFS_NAME = "sparky_watch_connectivity"
private const val TELEMETRY_OWNER_KEY = "sparky.watchTelemetryOwner"
private const val PAIRED_CACHE_KEY = "sparky.watchPairedCache"
private const val SERVER_URL_KEY = "sparky.serverBaseUrl"
private const val SERVER_HEADERS_KEY = "sparky.serverHeadersJson"
private const val ENCRYPTED_HEADERS_KEY = "sparky.serverHeadersEncrypted"
private const val CREDENTIALS_GENERATION_KEY = "credentials_generation"
private const val CREDENTIALS_TRANSPORT_REV_KEY = "sparky.credentialsTransportRevision"
private const val LAST_RECORDED_TRANSPORT_GEN_KEY = "sparky.lastRecordedTransportGen"
private const val LAST_RECORDED_MTLS_KEY = "sparky.lastRecordedRequiresMtls"
private const val PENDING_REVOCATION_GENERATION_KEY = "sparky.pendingRevocationGeneration"
private const val LAST_REVOKED_CONTEXT_GEN_KEY = "sparky.lastRevokedContextGeneration"
private const val LAST_REVOKED_CREDENTIALS_GEN_KEY = "sparky.lastRevokedCredentialsGeneration"
private const val LAST_REVOKED_MARKER_GEN_KEY = "sparky.lastRevokedMarkerGeneration"
private const val SETTLED_FAST_END_IDS_KEY = "sparky.settledFastEndClientIds"
private const val SETTLED_FAST_START_IDS_KEY = "sparky.settledFastStartClientIds"
private const val CANCELLED_WATER_TAP_IDS_KEY = "sparky.cancelledWaterTapIds"
private const val CREATED_WATER_ENTRY_IDS_KEY = "sparky.createdWaterEntryIds"
private const val UNCERTAIN_WATER_WRITES_KEY = "sparky.uncertainWaterWrites"
private const val CREDENTIALS_KEY_ALIAS = "sparky_watch_credentials_key"
private const val LAST_CONTEXT_JSON_KEY = "sparky.lastContextJson"
private const val LAST_CACHED_CONTEXT_SEQ_KEY = "sparky.lastCachedContextSeq"
private const val LAST_CACHED_FAST_REV_KEY = "sparky.lastCachedFastRev"
private const val LAST_CACHED_FAST_SNAPSHOT_KEY = "sparky.lastCachedFastSnapshot"
private const val LAST_PUBLISHED_CONTEXT_GEN_KEY = "sparky.lastPublishedContextGen"
private const val LAST_PUBLISHED_CONTEXT_SEQ_KEY = "sparky.lastPublishedContextSeq"
private const val LAST_ACKED_CREDENTIALS_GEN_KEY = "sparky.lastAckedCredentialsGen"
private const val LAST_ACKED_CREDENTIALS_REV_KEY = "sparky.lastAckedCredentialsRev"
private const val PENDING_FORCED_CRED_REPUBLISH_GEN_KEY = "sparky.pendingForcedCredRepublishGen"
private const val PENDING_FORCED_CRED_REPUBLISH_REV_KEY = "sparky.pendingForcedCredRepublishRev"
private const val PENDING_ACKED_CRED_CLEANUP_GEN_KEY = "sparky.pendingAckedCredCleanupGen"
private const val PENDING_ACKED_CRED_CLEANUP_REV_KEY = "sparky.pendingAckedCredCleanupRev"
private const val PENDING_DEFERRED_DISK_PURGE_KEY = "sparky.pendingDeferredDiskPurgeRetainOwner"
private const val DEFERRED_MIN_VALID_GEN_KEY = "sparky.deferredMinValidGeneration"
private const val DEFERRED_SWITCH_GEN_KEY = "sparky.deferredSwitchGeneration"
private const val DEFERRED_SWITCH_RETAIN_OWNER_KEY = "sparky.deferredSwitchRetainOwner"
private const val COMPLETED_RETAINED_SCAN_EPOCH_KEY = "sparky.completedRetainedScanEpoch"
private const val DATA_ITEM_FIRST_SEEN_EPOCHS_KEY = "sparky.dataItemFirstSeenEpochs"
private const val MEDICATION_DOSE_WATERMARKS_KEY = "sparky.medicationDoseWatermarks"
private const val WATCH_ACCOUNT_GEN_OWNER_MAP_KEY = "sparky.watchAccountGenOwners"
private const val KNOWN_WORKOUT_SESSION_OWNERS_KEY = "sparky.knownWorkoutSessionOwners"
private const val MAX_OBSERVED_WATCH_ACCOUNT_GEN_KEY = "sparky.maxObservedWatchAccountGen"
private const val RETIRED_WATCH_ACCOUNT_GEN_FLOOR_KEY = "sparky.retiredWatchAccountGenFloor"
private const val MAX_OBSERVED_WATCH_ACCOUNT_GEN_BY_NODE_KEY = "sparky.maxObservedWatchAccountGenByNode"
private const val RETIRED_WATCH_ACCOUNT_GEN_FLOOR_BY_NODE_KEY = "sparky.retiredWatchAccountGenFloorByNode"
private const val HR_OWNER_SWITCH_OCCURRED_KEY = "sparky.hrOwnerSwitchOccurred"
private const val LAST_COMPLICATION_CONFIG_JSON_KEY = "sparky.lastComplicationConfigJson"
private const val LAST_COMPLICATION_CONFIG_REV_KEY = "sparky.lastComplicationConfigRevision"
private const val HEART_RATE_QUEUE_LIMIT = 10_080
private const val HEART_RATE_BATCH_BYTE_LIMIT = 1_048_576
private const val RUN_QUEUE_LIMIT = 50
private const val INBOUND_QUEUE_LIMIT = 100
private const val DATA_ITEM_DELETE_PASS_BUDGET_MS = 2_000L
private const val DATA_ITEM_DELETE_ITEM_TIMEOUT_MS = 1_500L
private const val NODE_REFRESH_COOLDOWN_MS = 5_000L
private const val WEARABLE_UNAVAILABLE_COOLDOWN_MS = 30_000L
private const val FOREGROUND_FAST_START_TTL_MS = 60_000L
private const val HEADLESS_HTTP_OWNER_RETIRED = -2
private const val COMMITTED_WATER_TAP_NO_ROW_ID = "__committed_no_row_id__"

internal object WatchConnectivityHub {
  private data class InFlightForegroundFastStart(
    val ownerId: String,
    val clientId: String,
    val dispatchedAtMs: Long
  )

  private val coroutineExceptionHandler = CoroutineExceptionHandler { _, throwable ->
    Log.e(TAG, "Uncaught exception in WatchConnectivityHub coroutine", throwable)
  }

  val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + coroutineExceptionHandler)
  private val remoteExecutor = Executors.newSingleThreadExecutor()

  val isSupportedFlag = AtomicBoolean(false)
  val isPairedFlag = AtomicBoolean(false)
  val isReachableFlag = AtomicBoolean(false)
  val wearableApiUnavailableFlag = AtomicBoolean(false)
  private val wearableRecoverySyncPending = AtomicBoolean(false)
  val isAppInForeground = AtomicBoolean(false)
  val lastWorkoutArmedAtMs = AtomicLong(0L)
  val workoutStartOrderSeq = AtomicLong(0L)
  val workoutSessionLifecycleSeq = ConcurrentHashMap<String, AtomicLong>()
  private val workoutLifecycleChannel = Channel<suspend () -> Unit>(Channel.UNLIMITED)
  private val workoutLifecycleWorkerStarted = AtomicBoolean(false)

  fun enqueueWorkoutLifecycle(block: suspend () -> Unit) {
    workoutLifecycleChannel.trySend(block)
    if (workoutLifecycleWorkerStarted.compareAndSet(false, true)) {
      scope.launch {
        for (task in workoutLifecycleChannel) {
          try {
            task()
          } catch (e: CancellationException) {
            throw e
          } catch (e: Throwable) {
            Log.w(TAG, "workout lifecycle task failed: ${e.message}")
          }
        }
      }
    }
  }
  private val pairingStateLock = Any()
  private val reachabilityEventLock = Any()
  private var pairingObservedEpoch = 0L
  private var liveReachableEpoch = 0L
  private var pairingRemovalEpoch = 0L
  private var reachabilityNegativeEpoch = 0L

  private fun emitCurrentReachability() {
    synchronized(reachabilityEventLock) {
      val currentReachable = synchronized(pairingStateLock) {
        isReachableFlag.get()
      }
      activeModule?.emitEvent("onReachabilityChange", mapOf("isReachable" to currentReachable))
    }
  }
  private val refreshStateLock = Any()
  private var refreshInFlight = false
  private var refreshFollowUpRequested = false
  private var lastRefreshFinishedMs = 0L
  private val lifecycleRegistered = AtomicBoolean(false)
  private var startedActivitiesCount = 0

  internal data class ConnectivityEpochSnapshot(
    val pairingEpoch: Long,
    val liveReachableEpoch: Long,
    val removalEpoch: Long,
    val disconnectEpoch: Long
  )

  internal data class ConnectivityTransition(
    val reachableChanged: Boolean,
    val pairedBecameTrue: Boolean,
    val pairedBecameFalse: Boolean,
    val currentReachable: Boolean,
    val removalApplied: Boolean = false
  )

  private fun snapshotConnectivityEpochs(): ConnectivityEpochSnapshot =
    synchronized(pairingStateLock) {
      ConnectivityEpochSnapshot(
        pairingEpoch = pairingObservedEpoch,
        liveReachableEpoch = liveReachableEpoch,
        removalEpoch = pairingRemovalEpoch,
        disconnectEpoch = reachabilityNegativeEpoch
      )
    }

  internal fun snapshotConnectivityEpochsIfPaired(): ConnectivityEpochSnapshot? =
    synchronized(pairingStateLock) {
      if (!isPairedFlag.get()) return@synchronized null
      ConnectivityEpochSnapshot(
        pairingEpoch = pairingObservedEpoch,
        liveReachableEpoch = liveReachableEpoch,
        removalEpoch = pairingRemovalEpoch,
        disconnectEpoch = reachabilityNegativeEpoch
      )
    }

  internal fun isPairedAndRemovalEpochCurrent(snapshot: ConnectivityEpochSnapshot): Boolean =
    synchronized(pairingStateLock) {
      isPairedFlag.get() && shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch)
    }

  private fun recordLiveReachableLocked(appCtx: Context): ConnectivityTransition {
    pairingObservedEpoch += 1L
    liveReachableEpoch += 1L
    val prevReachable = isReachableFlag.getAndSet(true)
    val wasPaired = isPairedFlag.getAndSet(true)
    if (!wasPaired) {
      appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putBoolean(PAIRED_CACHE_KEY, true)
        .apply()
    }
    return ConnectivityTransition(
      reachableChanged = !prevReachable,
      pairedBecameTrue = !wasPaired,
      pairedBecameFalse = false,
      currentReachable = true
    )
  }

  private fun recordLiveReachable(
    appCtx: Context,
    snapshot: ConnectivityEpochSnapshot? = null
  ): ConnectivityTransition =
    synchronized(pairingStateLock) {
      if (snapshot != null && !shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch)) {
        return@synchronized ConnectivityTransition(
          reachableChanged = false,
          pairedBecameTrue = false,
          pairedBecameFalse = false,
          currentReachable = isReachableFlag.get()
        )
      }
      if (
        snapshot != null &&
          !shouldApplyPositiveReachabilitySnapshot(snapshot.disconnectEpoch, reachabilityNegativeEpoch)
      ) {
        return@synchronized ConnectivityTransition(
          reachableChanged = false,
          pairedBecameTrue = false,
          pairedBecameFalse = false,
          currentReachable = isReachableFlag.get()
        )
      }
      recordLiveReachableLocked(appCtx)
    }

  private fun markUnreachableIfEpochUnchangedLocked(
    snapshot: ConnectivityEpochSnapshot
  ): ConnectivityTransition {
    if (!shouldApplyNegativeRefreshSnapshot(snapshot.liveReachableEpoch, liveReachableEpoch)) {
      return ConnectivityTransition(
        reachableChanged = false,
        pairedBecameTrue = false,
        pairedBecameFalse = false,
        currentReachable = isReachableFlag.get()
      )
    }
    reachabilityNegativeEpoch += 1L
    val prevReachable = isReachableFlag.getAndSet(false)
    return ConnectivityTransition(
      reachableChanged = prevReachable,
      pairedBecameTrue = false,
      pairedBecameFalse = false,
      currentReachable = false
    )
  }

  private fun applyRefreshTransition(
    appCtx: Context,
    snapshot: ConnectivityEpochSnapshot,
    connected: Boolean,
    capabilityPaired: Boolean?
  ): ConnectivityTransition = synchronized(pairingStateLock) {
    if (connected) {
      if (
        !shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch) ||
          !shouldApplyPositiveReachabilitySnapshot(snapshot.disconnectEpoch, reachabilityNegativeEpoch)
      ) {
        return@synchronized ConnectivityTransition(
          reachableChanged = false,
          pairedBecameTrue = false,
          pairedBecameFalse = false,
          currentReachable = isReachableFlag.get()
        )
      }
      return@synchronized recordLiveReachableLocked(appCtx)
    }
    val canUpdateReachability =
      shouldApplyNegativeRefreshSnapshot(snapshot.liveReachableEpoch, liveReachableEpoch)
    val reachableChanged = if (canUpdateReachability) {
      reachabilityNegativeEpoch += 1L
      isReachableFlag.getAndSet(false)
    } else {
      false
    }
    val currentReachable = isReachableFlag.get()

    val wasPaired = isPairedFlag.get()
    val nextPaired = reconcilePairingState(wasPaired, connected = false, capabilityPaired = capabilityPaired)
    var pairedBecameTrue = false
    var pairedBecameFalse = false
    if (capabilityPaired == true && nextPaired) {
      if (shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch)) {
        pairingObservedEpoch += 1L
        if (!wasPaired) {
          isPairedFlag.set(true)
          pairedBecameTrue = true
          appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PAIRED_CACHE_KEY, true)
            .apply()
        }
      }
    } else if (
      capabilityPaired == false &&
        !nextPaired &&
        shouldApplyNegativeRefreshSnapshot(snapshot.pairingEpoch, pairingObservedEpoch)
    ) {
      pairingRemovalEpoch += 1L
      if (wasPaired) {
        isPairedFlag.set(false)
        pairedBecameFalse = true
        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .remove(PAIRED_CACHE_KEY)
          .apply()
      }
    }
    ConnectivityTransition(
      reachableChanged = reachableChanged,
      pairedBecameTrue = pairedBecameTrue,
      pairedBecameFalse = pairedBecameFalse,
      currentReachable = currentReachable
    )
  }

  private fun handleWearableUnavailableRefresh(
    appCtx: Context,
    snapshot: ConnectivityEpochSnapshot,
    error: Throwable
  ): ConnectivityTransition? {
    if (!isWearableApiUnavailable(error)) return null
    return synchronized(pairingStateLock) {
      val reachCurrent =
        shouldApplyNegativeRefreshSnapshot(snapshot.liveReachableEpoch, liveReachableEpoch)
      val pairCurrent =
        shouldApplyNegativeRefreshSnapshot(snapshot.pairingEpoch, pairingObservedEpoch)
      val removalCurrent =
        shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch)
      if (!reachCurrent || !pairCurrent || !removalCurrent) {
        return@synchronized ConnectivityTransition(
          reachableChanged = false,
          pairedBecameTrue = false,
          pairedBecameFalse = false,
          currentReachable = isReachableFlag.get()
        )
      }
      noteWearableApiUnavailable(error)
      reachabilityNegativeEpoch += 1L
      pairingRemovalEpoch += 1L
      val prevReachable = isReachableFlag.getAndSet(false)
      val wasPaired = isPairedFlag.getAndSet(false)
      if (wasPaired) {
        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .remove(PAIRED_CACHE_KEY)
          .apply()
      }
      ConnectivityTransition(
        reachableChanged = prevReachable,
        pairedBecameTrue = false,
        pairedBecameFalse = wasPaired,
        currentReachable = false,
        removalApplied = true
      )
    }
  }

  internal fun shouldApplyNegativeRefreshSnapshot(
    expectedEpoch: Long,
    currentEpoch: Long
  ): Boolean = expectedEpoch == currentEpoch

  internal fun shouldApplyPositiveQuerySnapshot(
    removalEpochAtStart: Long,
    currentRemovalEpoch: Long
  ): Boolean = removalEpochAtStart == currentRemovalEpoch

  internal fun shouldApplyPositiveReachabilitySnapshot(
    disconnectEpochAtStart: Long,
    currentDisconnectEpoch: Long
  ): Boolean = disconnectEpochAtStart == currentDisconnectEpoch

  internal fun reconcilePairingState(
    wasPaired: Boolean,
    connected: Boolean,
    capabilityPaired: Boolean?
  ): Boolean = when {
    connected || capabilityPaired == true -> true
    capabilityPaired == false -> false
    else -> wasPaired
  }

  internal fun isWearableApiUnavailable(error: Throwable?): Boolean {
    var cur: Throwable? = error
    var depth = 0
    while (cur != null && depth < 16) {
      if (cur is ApiException) {
        if (cur.status.connectionResult?.errorCode == ConnectionResult.API_UNAVAILABLE) {
          return true
        }
        if (
          cur.statusCode == CommonStatusCodes.API_NOT_CONNECTED &&
            cur.status.statusMessage?.contains("not available", ignoreCase = true) == true
        ) {
          return true
        }
      }
      cur = cur.cause
      depth += 1
    }
    return false
  }

  private fun noteWearableApiUnavailable(error: Throwable?): Boolean {
    if (!isWearableApiUnavailable(error)) return false
    val wasUnavailable = wearableApiUnavailableFlag.getAndSet(true)
    if (!wasUnavailable) {
      Log.i(TAG, "Wearable API unavailable on this device (no Wear OS companion)")
    }
    return true
  }

  private fun markWearableApiAvailable(
    appCtx: Context,
    launchRecovery: Boolean = true,
    snapshot: ConnectivityEpochSnapshot? = null
  ): Boolean {
    val recovered = synchronized(pairingStateLock) {
      if (snapshot != null && !shouldApplyPositiveQuerySnapshot(snapshot.removalEpoch, pairingRemovalEpoch)) {
        return@synchronized false
      }
      val wasUnavailable = wearableApiUnavailableFlag.getAndSet(false)
      val recoveryPending = wearableRecoverySyncPending.getAndSet(false)
      wasUnavailable || recoveryPending
    }
    if (recovered && launchRecovery) {
      scope.launch {
        resetRevocationRetryBudgetOnReconnect()
        syncCredentialsTransport(appCtx, forcePublish = false)
      }
      drainRetainedWatchDataItems(appCtx)
    }
    return recovered
  }

  @Volatile
  var activeModule: WatchConnectivityModule? = null

  private val hrLock = Any()
  private var hrQueueLoaded = false
  private val hrQueue = mutableListOf<QueuedHrBatch>()
  private var droppedHrBatches = 0

  private val runLock = Any()
  private var runQueueLoaded = false
  private val runQueue = mutableListOf<Map<String, Any?>>()

  private val inboundLock = Any()
  private val inFlightForegroundFastStarts = mutableListOf<InFlightForegroundFastStart>()
  private val recentlyExpiredForegroundFastStarts = LinkedHashMap<String, String>()
  private val waterCancelLock = Any()
  private var waterCancelStateLoaded = false
  private val cancelledWaterTapIdsByOwner = HashMap<String, LinkedHashSet<String>>()
  private val createdWaterEntryIdByOwnerClient = HashMap<String, LinkedHashMap<String, String>>()
  private val uncertainWaterWritesByOwnerClient = HashMap<String, LinkedHashMap<String, String>>()
  private val credentialPublishRetryLock = Any()
  private var credentialPublishRetryJob: Job? = null
  private var credentialPublishRetryGeneration = 0L
  private var credentialPublishRetryRevision = 0L
  private var credentialPublishRetryAttempt = 0
  private val complicationConfigMutex = Mutex()
  private val credentialsStateLock = Any()
  private val credentialsMutex = Mutex()
  private var pendingRevocationGeneration = 0L
  private var lastRevokedContextGeneration = 0L
  private var lastRevokedCredentialsGeneration = 0L
  private var lastRevokedMarkerGeneration = 0L
  private var lastRevokedTransportGeneration = 0L
  private var lastPublishedTransportGeneration = 0L
  private var lastPublishedTransportRevision = 0L
  private var lastPublishedRequiresMtls: Boolean? = null
  private var lastPublishedContextGeneration = 0L
  private var lastPublishedContextSeq = 0L
  val nextContextIngressSeq = AtomicLong(0L)
  private var highestAcceptedIngressSeq = 0L

  private val REVOCATION_RETRY_DELAYS_MS = longArrayOf(2_000L, 5_000L, 12_000L, 30_000L)
  private val revocationRetryLock = Any()
  private var revocationRetryJob: Job? = null
  private var revocationRetryGeneration = 0L
  private var revocationRetryAttempt = 0

  private data class RevocationWatermarks(
    val pending: Long,
    val revokedCtx: Long,
    val revokedCreds: Long,
    val revokedMarker: Long
  ) {
    val hasUnfinished: Boolean
      get() = pending > revokedCtx || pending > revokedCreds || pending > revokedMarker
  }

  private val headlessMedicationMutexLock = Any()
  private val headlessMedicationMutexes = LinkedHashMap<String, Mutex>(64, 0.75f, true)
  private val headlessWaterMutexLock = Any()
  private val headlessWaterMutexes = LinkedHashMap<String, Mutex>(32, 0.75f, true)
  private val headlessCheckInMutexLock = Any()
  private val headlessCheckInMutexes = LinkedHashMap<String, Mutex>(32, 0.75f, true)
  private data class FastReconcileEntry(
    val generation: Long,
    val job: Job
  )

  private val headlessFastMutexLock = Any()
  private val headlessFastMutexes = LinkedHashMap<String, Mutex>(32, 0.75f, true)
  private val fastReconcileLock = Any()
  private val activeFastReconcileJobs = HashMap<String, FastReconcileEntry>()

  data class HeadlessCredentials(
    val appCtx: Context,
    val ownerId: String,
    val baseUrl: String,
    val headers: Map<String, String>,
    val generation: Long
  )

  private data class CredentialTransportSnapshot(
    val generation: Long,
    val ownerId: String,
    val baseUrl: String?,
    val headersObj: JSONObject?
  )

  private data class CredentialSyncEval(
    val snap: CredentialTransportSnapshot,
    val unfinishedRevokeNow: Boolean,
    val transportRev: Long,
    val alreadyAcked: Boolean
  )

  data class QueuedHrBatch(
    val event: Map<String, Any?>,
    val fileName: String,
    var stored: Boolean,
    val legacyTransferKey: String = ""
  )

  fun initialize(context: Context) {
    val appCtx = context.applicationContext
    if (lifecycleRegistered.compareAndSet(false, true)) {
      (appCtx as? Application)?.registerActivityLifecycleCallbacks(
        object : Application.ActivityLifecycleCallbacks {
          override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
          override fun onActivityStarted(activity: Activity) {
            val enteredForeground = synchronized(this) {
              val wasBackground = startedActivitiesCount == 0
              startedActivitiesCount += 1
              isAppInForeground.set(startedActivitiesCount > 0)
              wasBackground
            }
            if (enteredForeground) {
              if (isSupportedFlag.get()) {
                refreshNodes(appCtx, force = true)
              }
              if (activeModule != null) {
                flushQueuedInboundEvents(appCtx)
              }
            }
          }
          override fun onActivityResumed(activity: Activity) {
            isAppInForeground.set(true)
          }
          override fun onActivityPaused(activity: Activity) {}
          override fun onActivityStopped(activity: Activity) {
            synchronized(this) {
              startedActivitiesCount = (startedActivitiesCount - 1).coerceAtLeast(0)
              isAppInForeground.set(startedActivitiesCount > 0)
            }
          }
          override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
          override fun onActivityDestroyed(activity: Activity) {}
        }
      )
    }
    val gmsAvailable = try {
      GoogleApiAvailability.getInstance()
        .isGooglePlayServicesAvailable(appCtx) == ConnectionResult.SUCCESS
    } catch (_: Throwable) {
      false
    }
    isSupportedFlag.set(gmsAvailable)
    ensureClientCertificateInstalled(appCtx)
    synchronized(pairingStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      if (prefs.getBoolean(PAIRED_CACHE_KEY, false)) {
        isPairedFlag.set(true)
      }
    }
    if (!gmsAvailable) return

    refreshNodes(appCtx, force = true)
    scope.launch {
      syncCredentialsTransport(appCtx, forcePublish = false)
    }
    drainRetainedWatchDataItems(appCtx)
  }

  private fun credentialsKey(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getEntry(CREDENTIALS_KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val spec = KeyGenParameterSpec.Builder(
      CREDENTIALS_KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(spec)
      generateKey()
    }
  }

  private fun encryptHeaders(headersJson: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, credentialsKey())
    val ct = cipher.doFinal(headersJson.toByteArray(Charsets.UTF_8))
    val ivB64 = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
    val ctB64 = Base64.encodeToString(ct, Base64.NO_WRAP)
    return "$ivB64:$ctB64"
  }

  private fun decryptHeaders(blob: String): String {
    val parts = blob.split(":", limit = 2)
    require(parts.size == 2) { "Invalid encrypted headers format" }
    val iv = Base64.decode(parts[0], Base64.NO_WRAP)
    val ct = Base64.decode(parts[1], Base64.NO_WRAP)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, credentialsKey(), GCMParameterSpec(128, iv))
    return String(cipher.doFinal(ct), Charsets.UTF_8)
  }

  private fun ensureClientCertificateInstalled(context: Context) {
    try {
      val cls = Class.forName("expo.modules.clientcertificate.ClientCertificateStore")
      val instance = cls.getField("INSTANCE").get(null) ?: return
      val installMethod = cls.getMethod("install", Context::class.java, String::class.java)
      installMethod.invoke(instance, context.applicationContext, "WatchConnectivity")
    } catch (_: Throwable) {
      // Optional client-certificate module absent or unavailable.
    }
  }

  private fun isPhoneClientCertificateConfigured(context: Context): Boolean {
    ensureClientCertificateInstalled(context)
    return try {
      val cls = Class.forName("expo.modules.clientcertificate.ClientCertificateStore")
      val instance = cls.getField("INSTANCE").get(null) ?: return false
      val infoMethod = cls.getMethod("info")
      infoMethod.invoke(instance) != null
    } catch (_: Throwable) {
      false
    }
  }

  private fun invalidateCredentialsStateLocked(
    appCtx: Context,
    newOwnerId: String? = null
  ) {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val nextGen = maxOf(
      prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L),
      pendingRevocationGeneration,
      prefs.getLong(PENDING_REVOCATION_GENERATION_KEY, 0L)
    ) + 1L
    val nextTransportRev = maxOf(
      prefs.getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L),
      nextGen
    ) + 1L
    synchronized(hrLock) {
      val editor = prefs.edit()
        .remove(SERVER_URL_KEY)
        .remove(SERVER_HEADERS_KEY)
        .remove(ENCRYPTED_HEADERS_KEY)
        .remove(LAST_CONTEXT_JSON_KEY)
        .remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
        .putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
        .remove(SETTLED_FAST_END_IDS_KEY)
        .remove(SETTLED_FAST_START_IDS_KEY)
        .remove(CANCELLED_WATER_TAP_IDS_KEY)
        .remove(CREATED_WATER_ENTRY_IDS_KEY)
        .putLong(CREDENTIALS_GENERATION_KEY, nextGen)
        .putLong(CREDENTIALS_TRANSPORT_REV_KEY, nextTransportRev)
        .putLong(LAST_RECORDED_TRANSPORT_GEN_KEY, nextGen)
        .putInt(LAST_RECORDED_MTLS_KEY, -1)
        .putLong(PENDING_REVOCATION_GENERATION_KEY, nextGen)
        .remove(LAST_ACKED_CREDENTIALS_GEN_KEY)
        .remove(LAST_ACKED_CREDENTIALS_REV_KEY)
        .remove(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY)
        .remove(PENDING_FORCED_CRED_REPUBLISH_REV_KEY)
        .remove(PENDING_ACKED_CRED_CLEANUP_GEN_KEY)
        .remove(PENDING_ACKED_CRED_CLEANUP_REV_KEY)
        .remove(MEDICATION_DOSE_WATERMARKS_KEY)
        .putBoolean(HR_OWNER_SWITCH_OCCURRED_KEY, true)
      val prevRetiredWatchGen = prefs.getLong(RETIRED_WATCH_ACCOUNT_GEN_FLOOR_KEY, 0L)
      val maxObservedWatchGen = prefs.getLong(MAX_OBSERVED_WATCH_ACCOUNT_GEN_KEY, 0L)
      if (maxObservedWatchGen > prevRetiredWatchGen) {
        editor.putLong(RETIRED_WATCH_ACCOUNT_GEN_FLOOR_KEY, maxObservedWatchGen)
      }
      val observedByNode = readBoundedLongMapLocked(prefs, MAX_OBSERVED_WATCH_ACCOUNT_GEN_BY_NODE_KEY)
      if (observedByNode.isNotEmpty()) {
        val retiredByNode = readBoundedLongMapLocked(prefs, RETIRED_WATCH_ACCOUNT_GEN_FLOOR_BY_NODE_KEY)
        var retiredChanged = false
        for ((nodeId, obsGen) in observedByNode) {
          val prevFloor = retiredByNode[nodeId] ?: 0L
          if (obsGen > prevFloor) {
            retiredByNode.remove(nodeId)
            retiredByNode[nodeId] = obsGen
            retiredChanged = true
          }
        }
        if (retiredChanged) {
          writeBoundedLongMapLocked(editor, RETIRED_WATCH_ACCOUNT_GEN_FLOOR_BY_NODE_KEY, retiredByNode)
        }
      }
      val existingSessions = readBoundedStringMapLocked(prefs, KNOWN_WORKOUT_SESSION_OWNERS_KEY)
      if (existingSessions.isNotEmpty()) {
        val retiredSessions = LinkedHashMap<String, String>()
        for ((sid, owner) in existingSessions) {
          retiredSessions[sid] = if (owner.startsWith("retired:")) owner else "retired:$owner"
        }
        writeBoundedStringMapLocked(editor, KNOWN_WORKOUT_SESSION_OWNERS_KEY, retiredSessions)
      }
      val cleanNewOwner = newOwnerId?.trim().orEmpty()
      val prevMinValidGen = prefs.getLong(DEFERRED_MIN_VALID_GEN_KEY, 0L)
      val prevSwitchGen = prefs.getLong(DEFERRED_SWITCH_GEN_KEY, 0L)
      val prevSwitchRetain = prefs.getString(DEFERRED_SWITCH_RETAIN_OWNER_KEY, "") ?: ""
      if (cleanNewOwner.isEmpty()) {
        editor
          .putLong(DEFERRED_MIN_VALID_GEN_KEY, nextGen)
          .remove(DEFERRED_SWITCH_GEN_KEY)
          .remove(DEFERRED_SWITCH_RETAIN_OWNER_KEY)
      } else {
        if (prevSwitchGen > 0L && prevSwitchRetain != cleanNewOwner) {
          editor.putLong(DEFERRED_MIN_VALID_GEN_KEY, maxOf(prevMinValidGen, prevSwitchGen))
        }
        editor
          .putLong(DEFERRED_SWITCH_GEN_KEY, nextGen)
          .putString(DEFERRED_SWITCH_RETAIN_OWNER_KEY, cleanNewOwner)
      }
      if (newOwnerId != null) {
        editor.putString(TELEMETRY_OWNER_KEY, newOwnerId)
      }
      editor.commit()
    }
    pendingRevocationGeneration = maxOf(pendingRevocationGeneration, nextGen)
    lastPublishedRequiresMtls = null
    clearAllInFlightForegroundFastStarts()
    clearMedicationDoseOrderState()
    clearWaterCancellationState(appCtx)
    cancelCredentialPublishRetry()
    try {
      KeyStore.getInstance("AndroidKeyStore").apply {
        load(null)
        if (containsAlias(CREDENTIALS_KEY_ALIAS)) deleteEntry(CREDENTIALS_KEY_ALIAS)
      }
    } catch (e: Throwable) {
      Log.w(TAG, "Failed to delete credentials key: ${e.message}")
    }
  }

  private fun readRevocationWatermarksLocked(appCtx: Context): RevocationWatermarks {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val pending = maxOf(
      pendingRevocationGeneration,
      prefs.getLong(PENDING_REVOCATION_GENERATION_KEY, 0L)
    )
    val revokedCtx = maxOf(
      lastRevokedContextGeneration,
      prefs.getLong(LAST_REVOKED_CONTEXT_GEN_KEY, 0L)
    )
    val revokedCreds = maxOf(
      lastRevokedCredentialsGeneration,
      prefs.getLong(LAST_REVOKED_CREDENTIALS_GEN_KEY, 0L)
    )
    val revokedMarker = maxOf(
      lastRevokedMarkerGeneration,
      prefs.getLong(LAST_REVOKED_MARKER_GEN_KEY, 0L)
    )
    pendingRevocationGeneration = pending
    lastRevokedContextGeneration = revokedCtx
    lastRevokedCredentialsGeneration = revokedCreds
    lastRevokedMarkerGeneration = revokedMarker
    lastRevokedTransportGeneration = minOf(revokedCtx, revokedCreds, revokedMarker)
    return RevocationWatermarks(pending, revokedCtx, revokedCreds, revokedMarker)
  }

  private fun readPublishedContextWatermarksLocked(appCtx: Context): Pair<Long, Long> {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val gen = maxOf(
      lastPublishedContextGeneration,
      prefs.getLong(LAST_PUBLISHED_CONTEXT_GEN_KEY, 0L)
    )
    val seq = maxOf(
      lastPublishedContextSeq,
      prefs.getLong(LAST_PUBLISHED_CONTEXT_SEQ_KEY, 0L)
    )
    lastPublishedContextGeneration = gen
    lastPublishedContextSeq = seq
    return gen to seq
  }

  private fun recordContextPublishedLocked(appCtx: Context, generation: Long, seq: Long) {
    val (prevGen, prevSeq) = readPublishedContextWatermarksLocked(appCtx)
    val nextGen = maxOf(prevGen, generation)
    val nextSeq = maxOf(prevSeq, seq)
    lastPublishedContextGeneration = nextGen
    lastPublishedContextSeq = nextSeq
    if (nextGen != prevGen || nextSeq != prevSeq) {
      appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putLong(LAST_PUBLISHED_CONTEXT_GEN_KEY, nextGen)
        .putLong(LAST_PUBLISHED_CONTEXT_SEQ_KEY, nextSeq)
        .apply()
    }
  }

  private fun isContextCacheAuthorizedLocked(
    appCtx: Context,
    expectedOwner: String,
    expectedGeneration: Long
  ): Boolean {
    if (expectedOwner.isEmpty()) return false
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
    val currentGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
    val wm = readRevocationWatermarksLocked(appCtx)
    return currentOwner == expectedOwner &&
      currentGen == expectedGeneration &&
      (wm.pending == 0L || expectedGeneration > wm.pending)
  }

  private fun isContextPublishAuthorizedLocked(
    appCtx: Context,
    expectedOwner: String,
    expectedGeneration: Long
  ): Boolean {
    if (!isContextCacheAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)) return false
    val wm = readRevocationWatermarksLocked(appCtx)
    return !wm.hasUnfinished
  }

  private suspend fun runPendingRevocationDeletesUnderMutex(appCtx: Context): Pair<Long, Boolean> {
    val wm = synchronized(credentialsStateLock) {
      readRevocationWatermarksLocked(appCtx)
    }
    val revokeGen = wm.pending
    if (revokeGen <= 0L || !wm.hasUnfinished) {
      return revokeGen to false
    }
    if (wearableApiUnavailableFlag.get() && !isPairedFlag.get()) {
      return revokeGen to true
    }
    val revocationJson = JSONObject()
      .put("type", "accountCleared")
      .put("generation", revokeGen)
      .toString()
    try {
      sendLiveBytes(appCtx, "/sparky/message", revocationJson.toByteArray(Charsets.UTF_8))
    } catch (e: CancellationException) {
      throw e
    } catch (_: Throwable) {}
    if (wearableApiUnavailableFlag.get() && !isPairedFlag.get()) {
      return revokeGen to true
    }

    var markerDone = revokeGen <= wm.revokedMarker
    if (!markerDone) {
      try {
        val req = PutDataMapRequest.create("/sparky/revocation").apply {
          dataMap.putString("json", revocationJson)
          dataMap.putLong("sentAt", System.currentTimeMillis())
        }.asPutDataRequest().setUrgent()
        Wearable.getDataClient(appCtx).putDataItem(req).await()
        markWearableApiAvailable(appCtx)
        markerDone = true
        synchronized(credentialsStateLock) {
          if (revokeGen > lastRevokedMarkerGeneration) {
            lastRevokedMarkerGeneration = revokeGen
          }
          appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(LAST_REVOKED_MARKER_GEN_KEY, lastRevokedMarkerGeneration)
            .apply()
          lastRevokedTransportGeneration = minOf(
            lastRevokedContextGeneration,
            lastRevokedCredentialsGeneration,
            lastRevokedMarkerGeneration
          )
        }
      } catch (e: CancellationException) {
        throw e
      } catch (e: Throwable) {
        if (noteWearableApiUnavailable(e)) {
          if (!isPairedFlag.get()) return revokeGen to true
        } else {
          Log.w(TAG, "Revocation marker putDataItem failed: ${e.message}")
        }
      }
    }

    var ctxDone = revokeGen <= wm.revokedCtx
    if (!ctxDone) {
      try {
        Wearable.getDataClient(appCtx).deleteDataItems(
          Uri.parse("wear://*/sparky/context"),
          DataClient.FILTER_LITERAL
        ).await()
        markWearableApiAvailable(appCtx)
        ctxDone = true
        synchronized(credentialsStateLock) {
          if (revokeGen > lastRevokedContextGeneration) {
            lastRevokedContextGeneration = revokeGen
          }
          appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(LAST_REVOKED_CONTEXT_GEN_KEY, lastRevokedContextGeneration)
            .apply()
          lastRevokedTransportGeneration = minOf(
            lastRevokedContextGeneration,
            lastRevokedCredentialsGeneration,
            lastRevokedMarkerGeneration
          )
        }
      } catch (e: CancellationException) {
        throw e
      } catch (e: Throwable) {
        if (noteWearableApiUnavailable(e)) {
          if (!isPairedFlag.get()) return revokeGen to true
        } else {
          Log.w(TAG, "Revocation context delete failed: ${e.message}")
        }
      }
    }

    var credsDone = revokeGen <= wm.revokedCreds
    if (!credsDone) {
      try {
        Wearable.getDataClient(appCtx).deleteDataItems(
          Uri.parse("wear://*/sparky/credentials"),
          DataClient.FILTER_LITERAL
        ).await()
        markWearableApiAvailable(appCtx)
        credsDone = true
        synchronized(credentialsStateLock) {
          if (revokeGen > lastRevokedCredentialsGeneration) {
            lastRevokedCredentialsGeneration = revokeGen
          }
          appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(LAST_REVOKED_CREDENTIALS_GEN_KEY, lastRevokedCredentialsGeneration)
            .apply()
          lastRevokedTransportGeneration = minOf(
            lastRevokedContextGeneration,
            lastRevokedCredentialsGeneration,
            lastRevokedMarkerGeneration
          )
        }
      } catch (e: CancellationException) {
        throw e
      } catch (e: Throwable) {
        if (noteWearableApiUnavailable(e)) {
          if (!isPairedFlag.get()) return revokeGen to true
        } else {
          Log.w(TAG, "Revocation credentials delete failed: ${e.message}")
        }
      }
    }

    return revokeGen to !(markerDone && ctxDone && credsDone)
  }

  private data class DeferredContextSnapshot(
    val owner: String,
    val generation: Long,
    val seq: Long,
    val json: String
  )

  private suspend fun publishDeferredContextUnderMutexIfReady(appCtx: Context) {
    val deferred = synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
      val currentGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      if (!isContextPublishAuthorizedLocked(appCtx, currentOwner, currentGen)) return@synchronized null
      val cachedSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
      val (publishedGen, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
      if (currentGen > 0L && currentGen <= publishedGen && cachedSeq <= publishedSeq) {
        return@synchronized null
      }
      val raw = prefs.getString(LAST_CONTEXT_JSON_KEY, null) ?: return@synchronized null
      val stamped = try {
        val obj = JSONObject(raw)
        val ctxOwner = obj.optString("workoutServerId", "")
        if (ctxOwner.isNotEmpty() && ctxOwner != currentOwner) return@synchronized null
        val ctxGen = obj.optLong("contextGeneration", currentGen)
        if (ctxGen != currentGen) return@synchronized null
        obj.put("contextGeneration", currentGen)
        obj.put("contextSeq", cachedSeq)
        obj.toString()
      } catch (_: Throwable) {
        null
      } ?: return@synchronized null
      DeferredContextSnapshot(currentOwner, currentGen, cachedSeq, stamped)
    } ?: return

    val durableOk = try {
      val req = PutDataMapRequest.create("/sparky/context").apply {
        dataMap.putString("json", deferred.json)
        dataMap.putLong("pushedAt", System.currentTimeMillis())
      }.asPutDataRequest().setUrgent()
      Wearable.getDataClient(appCtx).putDataItem(req).await()
      true
    } catch (e: Throwable) {
      Log.w(TAG, "Deferred context DataClient failed: ${e.message}")
      false
    }

    val stillAllowed = synchronized(credentialsStateLock) {
      val latestCachedSeq = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
      val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
      val ok = isContextPublishAuthorizedLocked(appCtx, deferred.owner, deferred.generation) &&
        deferred.seq >= latestCachedSeq &&
        deferred.seq >= publishedSeq
      if (ok && durableOk) {
        recordContextPublishedLocked(appCtx, deferred.generation, deferred.seq)
      }
      ok
    }
    if (!stillAllowed) return
    sendLiveBytes(appCtx, "/sparky/context", deferred.json.toByteArray(Charsets.UTF_8))
  }

  private fun jsonHeaderObjectsEqual(a: JSONObject?, b: JSONObject): Boolean {
    if (a == null || a.length() != b.length()) return false
    val keys = b.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      if (!a.has(k) || a.optString(k, "") != b.optString(k, "")) return false
    }
    return true
  }

  fun setServerCredentials(
    context: Context,
    baseUrl: String,
    headers: Map<String, Any?>,
    expectedOwnerId: String? = null
  ) {
    val appCtx = context.applicationContext
    val cleanBaseUrl = baseUrl.trim().trimEnd('/')
    val headersObj = JSONObject()
    for ((k, v) in headers) {
      if (v is String && v.isNotBlank()) headersObj.put(k, v)
    }
    if (cleanBaseUrl.isBlank() || headersObj.length() == 0) {
      clearServerCredentials(appCtx)
      return
    }
    val saveOutcome = synchronized(credentialsStateLock) {
      try {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val wm = readRevocationWatermarksLocked(appCtx)
        val prevGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
        val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
        val cleanExpectedOwner = expectedOwnerId?.trim()
        if (cleanExpectedOwner != null && cleanExpectedOwner != currentOwner) {
          return@synchronized 1
        }
        val existingUrl = prefs.getString(SERVER_URL_KEY, null)?.takeIf { it.isNotEmpty() }
        val existingHeaders = prefs.getString(ENCRYPTED_HEADERS_KEY, null)?.let { blob ->
          try {
            JSONObject(decryptHeaders(blob)).takeIf { it.length() > 0 }
          } catch (_: Throwable) {
            null
          }
        }
        val activeUnrevoked = prevGen > 0L && (wm.pending == 0L || prevGen > wm.pending)
        if (activeUnrevoked && existingUrl == cleanBaseUrl && jsonHeaderObjectsEqual(existingHeaders, headersObj)) {
          return@synchronized 1
        }
        val nextGen = maxOf(prevGen, wm.pending) + 1L
        val nextTransportRev = maxOf(
          prefs.getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L),
          nextGen
        ) + 1L
        val encrypted = encryptHeaders(headersObj.toString())
        val editor = prefs.edit()
          .remove(SERVER_HEADERS_KEY)
          .putString(SERVER_URL_KEY, cleanBaseUrl)
          .putString(ENCRYPTED_HEADERS_KEY, encrypted)
          .putLong(CREDENTIALS_GENERATION_KEY, nextGen)
          .putLong(CREDENTIALS_TRANSPORT_REV_KEY, nextTransportRev)
          .putLong(LAST_RECORDED_TRANSPORT_GEN_KEY, nextGen)
          .putInt(LAST_RECORDED_MTLS_KEY, -1)
          .remove(LAST_ACKED_CREDENTIALS_GEN_KEY)
          .remove(LAST_ACKED_CREDENTIALS_REV_KEY)
          .remove(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY)
          .remove(PENDING_FORCED_CRED_REPUBLISH_REV_KEY)
          .remove(PENDING_ACKED_CRED_CLEANUP_GEN_KEY)
          .remove(PENDING_ACKED_CRED_CLEANUP_REV_KEY)
        if (currentOwner.isNotEmpty() && !wm.hasUnfinished && activeUnrevoked) {
          val rawCtx = prefs.getString(LAST_CONTEXT_JSON_KEY, null)
          if (!rawCtx.isNullOrEmpty()) {
            try {
              val ctxObj = JSONObject(rawCtx)
              val ctxOwner = ctxObj.optString("workoutServerId", "").trim()
              val ctxGen = ctxObj.optLong("contextGeneration", 0L)
              if (ctxOwner == currentOwner && ctxGen == prevGen) {
                val nextSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L) + 1L
                ctxObj.put("contextGeneration", nextGen)
                ctxObj.put("contextSeq", nextSeq)
                editor
                  .putString(LAST_CONTEXT_JSON_KEY, ctxObj.toString())
                  .putLong(LAST_CACHED_CONTEXT_SEQ_KEY, nextSeq)
              }
            } catch (_: Throwable) {}
          }
        }
        editor.apply()
        2
      } catch (e: Throwable) {
        Log.w(TAG, "Failed to encrypt server credentials: ${e.message}")
        0
      }
    }
    if (saveOutcome == 0) {
      // A failed save, not an account change: the Garmin watches keep the
      // figures of the account still signed in.
      clearServerCredentials(appCtx, clearGarmin = false)
      return
    }
    flushQueuedInboundEvents(appCtx)
    scope.launch(start = CoroutineStart.UNDISPATCHED) {
      syncCredentialsTransport(appCtx, forcePublish = saveOutcome == 2)
    }
  }

  fun clearServerCredentials(context: Context, clearGarmin: Boolean = true) {
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      invalidateCredentialsStateLocked(appCtx, newOwnerId = null)
      synchronized(inboundLock) {
        purgeInboundQueueLocked(appCtx, retainOwnerId = "")
      }
    }
    // On an account change the Garmin watches hold the previous account's
    // figures too (GarminLink keeps no server credentials of its own).
    if (clearGarmin) GarminLink.clearAccount(appCtx)
    scope.launch(start = CoroutineStart.UNDISPATCHED) {
      syncCredentialsTransport(appCtx, forcePublish = false)
    }
  }

  private fun readCredentialTransportSnapshotLocked(appCtx: Context): CredentialTransportSnapshot {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val ownerId = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
    val baseUrl = prefs.getString(SERVER_URL_KEY, null)?.takeIf { it.isNotEmpty() }
    val headersObj = prefs.getString(ENCRYPTED_HEADERS_KEY, null)?.let { blob ->
      try {
        JSONObject(decryptHeaders(blob)).takeIf { it.length() > 0 }
      } catch (_: Throwable) {
        null
      }
    }
    val wm = readRevocationWatermarksLocked(appCtx)
    var generation = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
    if (generation <= 0L && wm.pending == 0L && ownerId.isNotEmpty() && baseUrl != null && headersObj != null) {
      generation = 1L
      prefs.edit().putLong(CREDENTIALS_GENERATION_KEY, generation).apply()
    }
    return CredentialTransportSnapshot(
      generation = generation,
      ownerId = ownerId,
      baseUrl = baseUrl,
      headersObj = headersObj
    )
  }

  private fun resolveTransportRevisionLocked(
    appCtx: Context,
    generation: Long,
    requiresClientCert: Boolean
  ): Long {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    var rev = prefs.getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L)
    val recordedGen = prefs.getLong(LAST_RECORDED_TRANSPORT_GEN_KEY, 0L)
    val recordedMtlsInt = prefs.getInt(LAST_RECORDED_MTLS_KEY, -1)
    val desiredMtlsInt = if (requiresClientCert) 1 else 0
    if (rev <= 0L || generation > recordedGen || recordedMtlsInt != desiredMtlsInt) {
      val bumped = if (recordedMtlsInt == -1 && generation == recordedGen && rev > 0L) {
        rev
      } else {
        maxOf(rev, generation) + 1L
      }
      rev = bumped
      prefs.edit()
        .putLong(CREDENTIALS_TRANSPORT_REV_KEY, rev)
        .putLong(LAST_RECORDED_TRANSPORT_GEN_KEY, generation)
        .putInt(LAST_RECORDED_MTLS_KEY, desiredMtlsInt)
        .apply()
    }
    return rev
  }

  private fun scheduleRevocationRetry(appCtx: Context, targetGeneration: Long) {
    if (targetGeneration <= 0L) return
    synchronized(revocationRetryLock) {
      if (targetGeneration > revocationRetryGeneration) {
        revocationRetryJob?.cancel()
        revocationRetryJob = null
        revocationRetryGeneration = targetGeneration
        revocationRetryAttempt = 0
      }
      if (revocationRetryJob?.isActive == true) return
      if (revocationRetryAttempt >= REVOCATION_RETRY_DELAYS_MS.size) return
      val delayMs = REVOCATION_RETRY_DELAYS_MS[revocationRetryAttempt]
      revocationRetryAttempt += 1
      var launchedJob: Job? = null
      launchedJob = scope.launch {
        delay(delayMs)
        synchronized(revocationRetryLock) {
          if (revocationRetryJob === launchedJob) {
            revocationRetryJob = null
          }
        }
        syncCredentialsTransport(appCtx, forcePublish = false)
      }
      revocationRetryJob = launchedJob
    }
  }

  private fun cancelRevocationRetry() {
    synchronized(revocationRetryLock) {
      revocationRetryJob?.cancel()
      revocationRetryJob = null
      revocationRetryGeneration = 0L
      revocationRetryAttempt = 0
    }
  }

  private fun resetRevocationRetryBudgetOnReconnect() {
    synchronized(revocationRetryLock) {
      if (revocationRetryGeneration > 0L) {
        revocationRetryAttempt = 0
      }
    }
    synchronized(credentialPublishRetryLock) {
      if (credentialPublishRetryGeneration > 0L) {
        credentialPublishRetryAttempt = 0
      }
    }
  }

  private fun scheduleCredentialPublishRetry(
    appCtx: Context,
    targetGeneration: Long,
    targetRevision: Long
  ) {
    if (targetGeneration <= 0L || targetRevision <= 0L) return
    synchronized(credentialPublishRetryLock) {
      if (
        targetGeneration != credentialPublishRetryGeneration ||
        targetRevision != credentialPublishRetryRevision
      ) {
        credentialPublishRetryJob?.cancel()
        credentialPublishRetryJob = null
        credentialPublishRetryGeneration = targetGeneration
        credentialPublishRetryRevision = targetRevision
        credentialPublishRetryAttempt = 0
      }
      if (credentialPublishRetryJob?.isActive == true) return
      if (credentialPublishRetryAttempt >= REVOCATION_RETRY_DELAYS_MS.size) return
      val delayMs = REVOCATION_RETRY_DELAYS_MS[credentialPublishRetryAttempt]
      credentialPublishRetryAttempt += 1
      var launchedJob: Job? = null
      launchedJob = scope.launch {
        delay(delayMs)
        synchronized(credentialPublishRetryLock) {
          if (credentialPublishRetryJob === launchedJob) {
            credentialPublishRetryJob = null
          }
        }
        val curRequiresMtls = isPhoneClientCertificateConfigured(appCtx)
        val stillMatchingTarget = synchronized(credentialsStateLock) {
          val wm = readRevocationWatermarksLocked(appCtx)
          val cur = readCredentialTransportSnapshotLocked(appCtx)
          val curValid =
            !wm.hasUnfinished &&
              cur.ownerId.isNotEmpty() &&
              cur.baseUrl != null &&
              cur.headersObj != null &&
              cur.generation > 0L &&
              (wm.pending == 0L || cur.generation > wm.pending)
          if (!curValid) return@synchronized false
          val curRev = resolveTransportRevisionLocked(appCtx, cur.generation, curRequiresMtls)
          cur.generation == targetGeneration && curRev == targetRevision
        }
        if (stillMatchingTarget) {
          syncCredentialsTransport(appCtx, forcePublish = false)
        }
      }
      credentialPublishRetryJob = launchedJob
    }
  }

  private fun cancelCredentialPublishRetry() {
    synchronized(credentialPublishRetryLock) {
      credentialPublishRetryJob?.cancel()
      credentialPublishRetryJob = null
      credentialPublishRetryGeneration = 0L
      credentialPublishRetryRevision = 0L
      credentialPublishRetryAttempt = 0
    }
  }

  private suspend fun publishWatchCredentials(context: Context, forcePublish: Boolean = true) {
    syncCredentialsTransport(context.applicationContext, forcePublish = forcePublish)
  }

  private fun handleCredentialsAck(context: Context, payload: Map<String, Any?>) {
    val ackGen = asDouble(payload["generation"])?.toLong() ?: 0L
    val ackRev = asDouble(payload["transportRevision"])?.toLong() ?: 0L
    val ackOwner = (payload["ownerId"] as? String)?.trim() ?: ""
    if (ackGen <= 0L || ackRev <= 0L || ackOwner.isEmpty()) return
    val appCtx = context.applicationContext
    val matched = synchronized(credentialsStateLock) {
      val wm = readRevocationWatermarksLocked(appCtx)
      val curSnap = readCredentialTransportSnapshotLocked(appCtx)
      val requiresClientCert = isPhoneClientCertificateConfigured(appCtx)
      val curRev = if (!wm.hasUnfinished && curSnap.generation > 0L) {
        resolveTransportRevisionLocked(appCtx, curSnap.generation, requiresClientCert)
      } else {
        0L
      }
      val isMatch =
        !wm.hasUnfinished &&
          curSnap.ownerId == ackOwner &&
          curSnap.generation == ackGen &&
          curRev == ackRev &&
          (wm.pending == 0L || curSnap.generation > wm.pending)
      if (isMatch) {
        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .putLong(LAST_ACKED_CREDENTIALS_GEN_KEY, ackGen)
          .putLong(LAST_ACKED_CREDENTIALS_REV_KEY, ackRev)
          .putLong(PENDING_ACKED_CRED_CLEANUP_GEN_KEY, ackGen)
          .putLong(PENDING_ACKED_CRED_CLEANUP_REV_KEY, ackRev)
          .apply()
      }
      isMatch
    }
    if (!matched) return
    scope.launch {
      val backoffMs = longArrayOf(0L, 2_000L, 5_000L, 12_000L, 30_000L)
      for (waitMs in backoffMs) {
        if (waitMs > 0L) delay(waitMs)
        val deletedOrStale = credentialsMutex.withLock {
          withContext(Dispatchers.IO) {
            deletePendingAckedCredentialsUnderMutex(appCtx, expectedGen = ackGen, expectedRev = ackRev)
          }
        }
        if (deletedOrStale) return@launch
      }
    }
  }

  private suspend fun deletePendingAckedCredentialsUnderMutex(
    appCtx: Context,
    expectedGen: Long? = null,
    expectedRev: Long? = null
  ): Boolean {
    val targetPair = synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val cleanupGen = prefs.getLong(PENDING_ACKED_CRED_CLEANUP_GEN_KEY, 0L)
      val cleanupRev = prefs.getLong(PENDING_ACKED_CRED_CLEANUP_REV_KEY, 0L)
      if (cleanupGen <= 0L || cleanupRev <= 0L) return@synchronized null
      if ((expectedGen != null && cleanupGen != expectedGen) || (expectedRev != null && cleanupRev != expectedRev)) {
        return@synchronized null
      }
      val wm = readRevocationWatermarksLocked(appCtx)
      val curSnap = readCredentialTransportSnapshotLocked(appCtx)
      val requiresClientCert = isPhoneClientCertificateConfigured(appCtx)
      val curRev = if (!wm.hasUnfinished && curSnap.generation > 0L) {
        resolveTransportRevisionLocked(appCtx, curSnap.generation, requiresClientCert)
      } else {
        0L
      }
      val stillMatchesCurrent =
        !wm.hasUnfinished &&
          curSnap.ownerId.isNotEmpty() &&
          curSnap.generation == cleanupGen &&
          curRev == cleanupRev &&
          (wm.pending == 0L || curSnap.generation > wm.pending)
      if (!stillMatchesCurrent) {
        prefs.edit()
          .remove(PENDING_ACKED_CRED_CLEANUP_GEN_KEY)
          .remove(PENDING_ACKED_CRED_CLEANUP_REV_KEY)
          .apply()
        return@synchronized null
      }
      cleanupGen to cleanupRev
    } ?: return true

    return try {
      Wearable.getDataClient(appCtx).deleteDataItems(
        Uri.parse("wear://*/sparky/credentials"),
        DataClient.FILTER_LITERAL
      ).await()
      synchronized(credentialsStateLock) {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (
          prefs.getLong(PENDING_ACKED_CRED_CLEANUP_GEN_KEY, 0L) == targetPair.first &&
          prefs.getLong(PENDING_ACKED_CRED_CLEANUP_REV_KEY, 0L) == targetPair.second
        ) {
          prefs.edit()
            .remove(PENDING_ACKED_CRED_CLEANUP_GEN_KEY)
            .remove(PENDING_ACKED_CRED_CLEANUP_REV_KEY)
            .apply()
        }
      }
      true
    } catch (e: Throwable) {
      Log.w(TAG, "Failed to delete acked credentials DataItem: ${e.message}")
      false
    }
  }

  private suspend fun syncCredentialsTransport(appCtx: Context, forcePublish: Boolean) {
    credentialsMutex.withLock {
      withContext(Dispatchers.IO) {
        var forceRemaining = forcePublish
        var lastDurableFailed = false
        var lastFailedGen = 0L
        var lastFailedRev = 0L
        while (true) {
          val (revokeGen, revocationIncomplete) = runPendingRevocationDeletesUnderMutex(appCtx)
          if (!revocationIncomplete) {
            deletePendingAckedCredentialsUnderMutex(appCtx)
          }
          val requiresClientCert = isPhoneClientCertificateConfigured(appCtx)

          val (snap, unfinishedRevokeNow, transportRev, alreadyAcked) = synchronized(credentialsStateLock) {
            val wm = readRevocationWatermarksLocked(appCtx)
            val curSnap = readCredentialTransportSnapshotLocked(appCtx)
            val validForRev =
              !wm.hasUnfinished &&
                curSnap.ownerId.isNotEmpty() &&
                curSnap.baseUrl != null &&
                curSnap.headersObj != null &&
                curSnap.generation > 0L &&
                (pendingRevocationGeneration == 0L || curSnap.generation > pendingRevocationGeneration)
            val rev = if (validForRev) {
              resolveTransportRevisionLocked(appCtx, curSnap.generation, requiresClientCert)
            } else {
              0L
            }
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val forcedGen = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L)
            val forcedRev = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L)
            val hasPersistedForce =
              curSnap.generation > 0L &&
                rev > 0L &&
                forcedGen == curSnap.generation &&
                forcedRev == rev
            if ((forcedGen > 0L || forcedRev > 0L) && !hasPersistedForce && validForRev) {
              prefs.edit()
                .remove(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY)
                .remove(PENDING_FORCED_CRED_REPUBLISH_REV_KEY)
                .apply()
            }
            val effectiveForce = forceRemaining || hasPersistedForce
            val ackedGen = prefs.getLong(LAST_ACKED_CREDENTIALS_GEN_KEY, 0L)
            val ackedRev = prefs.getLong(LAST_ACKED_CREDENTIALS_REV_KEY, 0L)
            val isAcked =
              !effectiveForce &&
                curSnap.generation > 0L &&
                rev > 0L &&
                ackedGen == curSnap.generation &&
                ackedRev == rev
            arrayOf(curSnap, wm.hasUnfinished, rev, isAcked)
          }.let { arr ->
            @Suppress("UNCHECKED_CAST")
            CredentialSyncEval(
              arr[0] as CredentialTransportSnapshot,
              arr[1] as Boolean,
              arr[2] as Long,
              arr[3] as Boolean
            )
          }
          val hasValidCredentials =
            !unfinishedRevokeNow &&
              snap.ownerId.isNotEmpty() &&
              snap.baseUrl != null &&
              snap.headersObj != null &&
              snap.generation > 0L &&
              transportRev > 0L &&
              (pendingRevocationGeneration == 0L || snap.generation > pendingRevocationGeneration)

          var durableFailedInPass = false
          var attemptedGenInPass = 0L
          var attemptedRevInPass = 0L
          var attemptedMtlsInPass: Boolean? = null

          val hasPersistedForceNow = synchronized(credentialsStateLock) {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L) == snap.generation &&
              prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L) == transportRev
          }

          if (
            isPairedFlag.get() &&
            hasValidCredentials &&
            !alreadyAcked &&
            (forceRemaining ||
              hasPersistedForceNow ||
              snap.generation > lastPublishedTransportGeneration ||
              transportRev > lastPublishedTransportRevision ||
              lastPublishedRequiresMtls != requiresClientCert)
          ) {
            forceRemaining = false
            val stillValidBeforeWrite = synchronized(credentialsStateLock) {
              val wm = readRevocationWatermarksLocked(appCtx)
              val cur = readCredentialTransportSnapshotLocked(appCtx)
              val curRev = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L)
              cur.generation == snap.generation &&
                curRev == transportRev &&
                cur.ownerId == snap.ownerId &&
                cur.baseUrl == snap.baseUrl &&
                (wm.pending == 0L || snap.generation > wm.pending) &&
                !wm.hasUnfinished
            }
            if (!stillValidBeforeWrite) continue

            if (requiresClientCert) {
              val mtlsNoticeJson = JSONObject()
                .put("type", "serverCredentials")
                .put("generation", snap.generation)
                .put("transportRevision", transportRev)
                .put("ownerId", snap.ownerId)
                .put("requiresClientCertificate", true)
                .toString()

              var durableSucceeded = false
              try {
                val req = PutDataMapRequest.create("/sparky/credentials").apply {
                  dataMap.putString("json", mtlsNoticeJson)
                  dataMap.putLong("sentAt", System.currentTimeMillis())
                }.asPutDataRequest().setUrgent()
                Wearable.getDataClient(appCtx).putDataItem(req).await()
                durableSucceeded = true
              } catch (e: Throwable) {
                Log.w(TAG, "mTLS watch credentials DataItem publish failed: ${e.message}")
              }
              val stillSameMtls = isPhoneClientCertificateConfigured(appCtx) == requiresClientCert
              val stillValidBeforeLive = stillSameMtls && synchronized(credentialsStateLock) {
                val wm = readRevocationWatermarksLocked(appCtx)
                val cur = readCredentialTransportSnapshotLocked(appCtx)
                val curRev = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                  .getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L)
                cur.generation == snap.generation &&
                  curRev == transportRev &&
                  cur.ownerId == snap.ownerId &&
                  cur.baseUrl == snap.baseUrl &&
                  (wm.pending == 0L || snap.generation > wm.pending) &&
                  !wm.hasUnfinished
              }
              if (!stillValidBeforeLive) continue

              sendLiveBytes(appCtx, "/sparky/message", mtlsNoticeJson.toByteArray(Charsets.UTF_8))
              if (durableSucceeded) {
                synchronized(credentialsStateLock) {
                  val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                  if (
                    prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L) == snap.generation &&
                    prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L) == transportRev
                  ) {
                    prefs.edit()
                      .remove(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY)
                      .remove(PENDING_FORCED_CRED_REPUBLISH_REV_KEY)
                      .apply()
                  }
                  if (
                    snap.generation > lastPublishedTransportGeneration ||
                      (snap.generation == lastPublishedTransportGeneration &&
                        transportRev >= lastPublishedTransportRevision)
                  ) {
                    lastPublishedTransportGeneration = snap.generation
                    lastPublishedTransportRevision = transportRev
                    lastPublishedRequiresMtls = true
                  }
                }
              } else {
                durableFailedInPass = true
                attemptedGenInPass = snap.generation
                attemptedRevInPass = transportRev
                attemptedMtlsInPass = true
              }
            } else {
              val payloadJson = JSONObject()
                .put("type", "serverCredentials")
                .put("generation", snap.generation)
                .put("transportRevision", transportRev)
                .put("ownerId", snap.ownerId)
                .put("baseUrl", snap.baseUrl)
                .put("headers", snap.headersObj)
                .toString()

              var durableSucceeded = false
              try {
                val req = PutDataMapRequest.create("/sparky/credentials").apply {
                  dataMap.putString("json", payloadJson)
                  dataMap.putLong("sentAt", System.currentTimeMillis())
                }.asPutDataRequest().setUrgent()
                Wearable.getDataClient(appCtx).putDataItem(req).await()
                durableSucceeded = true
              } catch (e: Throwable) {
                Log.w(TAG, "publishWatchCredentials DataClient failed: ${e.message}")
              }

              val stillSameMtls = isPhoneClientCertificateConfigured(appCtx) == requiresClientCert
              val stillValidBeforeLive = stillSameMtls && synchronized(credentialsStateLock) {
                val wm = readRevocationWatermarksLocked(appCtx)
                val cur = readCredentialTransportSnapshotLocked(appCtx)
                val curRev = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                  .getLong(CREDENTIALS_TRANSPORT_REV_KEY, 0L)
                cur.generation == snap.generation &&
                  curRev == transportRev &&
                  cur.ownerId == snap.ownerId &&
                  cur.baseUrl == snap.baseUrl &&
                  (wm.pending == 0L || snap.generation > wm.pending) &&
                  !wm.hasUnfinished
              }
              if (!stillValidBeforeLive) continue

              sendLiveBytes(appCtx, "/sparky/message", payloadJson.toByteArray(Charsets.UTF_8))
              if (durableSucceeded) {
                synchronized(credentialsStateLock) {
                  val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                  if (
                    prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L) == snap.generation &&
                    prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L) == transportRev
                  ) {
                    prefs.edit()
                      .remove(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY)
                      .remove(PENDING_FORCED_CRED_REPUBLISH_REV_KEY)
                      .apply()
                  }
                  if (
                    snap.generation > lastPublishedTransportGeneration ||
                      (snap.generation == lastPublishedTransportGeneration &&
                        transportRev >= lastPublishedTransportRevision)
                  ) {
                    lastPublishedTransportGeneration = snap.generation
                    lastPublishedTransportRevision = transportRev
                    lastPublishedRequiresMtls = false
                  }
                }
              } else {
                durableFailedInPass = true
                attemptedGenInPass = snap.generation
                attemptedRevInPass = transportRev
                attemptedMtlsInPass = false
              }
            }
          } else {
            forceRemaining = false
          }

          if (!revocationIncomplete && isPairedFlag.get()) {
            publishDeferredContextUnderMutexIfReady(appCtx)
          }

          val curRequiresMtls = isPhoneClientCertificateConfigured(appCtx)
          val needsAnotherPass = synchronized(credentialsStateLock) {
            val wm = readRevocationWatermarksLocked(appCtx)
            val cur = readCredentialTransportSnapshotLocked(appCtx)
            val newerRevokeArrived = wm.pending > revokeGen && wm.hasUnfinished
            val curValid =
              !wm.hasUnfinished &&
                cur.ownerId.isNotEmpty() &&
                cur.baseUrl != null &&
                cur.headersObj != null &&
                cur.generation > 0L &&
                (wm.pending == 0L || cur.generation > wm.pending)
            val curRev = if (curValid) {
              resolveTransportRevisionLocked(appCtx, cur.generation, curRequiresMtls)
            } else {
              0L
            }
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val forcedGen = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L)
            val forcedRev = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L)
            val pendingForcedNow =
              curValid &&
                cur.generation > 0L &&
                curRev > 0L &&
                forcedGen == cur.generation &&
                forcedRev == curRev
            val ackedGen = prefs.getLong(LAST_ACKED_CREDENTIALS_GEN_KEY, 0L)
            val ackedRev = prefs.getLong(LAST_ACKED_CREDENTIALS_REV_KEY, 0L)
            val isAckedCurrent =
              !pendingForcedNow &&
                curValid &&
                cur.generation > 0L &&
                curRev > 0L &&
                ackedGen == cur.generation &&
                ackedRev == curRev
            val unpublishedChange =
              pendingForcedNow ||
                (!isAckedCurrent &&
                  (cur.generation > lastPublishedTransportGeneration ||
                    curRev > lastPublishedTransportRevision ||
                    lastPublishedRequiresMtls != curRequiresMtls))
            val canRetryNow =
              !durableFailedInPass ||
                cur.generation != attemptedGenInPass ||
                curRev != attemptedRevInPass ||
                curRequiresMtls != attemptedMtlsInPass
            newerRevokeArrived ||
              (isPairedFlag.get() && !revocationIncomplete && curValid && unpublishedChange && canRetryNow)
          }
          lastDurableFailed = durableFailedInPass
          lastFailedGen = if (durableFailedInPass) attemptedGenInPass else 0L
          lastFailedRev = if (durableFailedInPass) attemptedRevInPass else 0L
          if (!needsAnotherPass) break
        }

        val finalWm = synchronized(credentialsStateLock) {
          readRevocationWatermarksLocked(appCtx)
        }
        val forcedRetryTarget = synchronized(credentialsStateLock) {
          val wm = readRevocationWatermarksLocked(appCtx)
          val cur = readCredentialTransportSnapshotLocked(appCtx)
          val curMtls = isPhoneClientCertificateConfigured(appCtx)
          val curValid =
            !wm.hasUnfinished &&
              cur.ownerId.isNotEmpty() &&
              cur.baseUrl != null &&
              cur.headersObj != null &&
              cur.generation > 0L &&
              (wm.pending == 0L || cur.generation > wm.pending)
          if (!curValid) {
            null
          } else {
            val curRev = resolveTransportRevisionLocked(appCtx, cur.generation, curMtls)
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val fg = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, 0L)
            val fr = prefs.getLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, 0L)
            if (fg == cur.generation && fr == curRev) cur.generation to curRev else null
          }
        }
        if (finalWm.hasUnfinished) {
          cancelCredentialPublishRetry()
          if (!wearableApiUnavailableFlag.get() || isPairedFlag.get()) {
            scheduleRevocationRetry(appCtx, finalWm.pending)
          } else {
            wearableRecoverySyncPending.set(true)
            cancelRevocationRetry()
          }
        } else {
          cancelRevocationRetry()
          if (isPairedFlag.get() && forcedRetryTarget != null) {
            scheduleCredentialPublishRetry(appCtx, forcedRetryTarget.first, forcedRetryTarget.second)
          } else if (isPairedFlag.get() && lastDurableFailed && lastFailedGen > 0L && lastFailedRev > 0L) {
            scheduleCredentialPublishRetry(appCtx, lastFailedGen, lastFailedRev)
          } else {
            cancelCredentialPublishRetry()
          }
        }
      }
    }
  }

  fun refreshNodes(context: Context, force: Boolean = false) {
    val shouldLaunch = synchronized(refreshStateLock) {
      val now = SystemClock.elapsedRealtime()
      val cooldownMs = if (wearableApiUnavailableFlag.get()) {
        WEARABLE_UNAVAILABLE_COOLDOWN_MS
      } else {
        NODE_REFRESH_COOLDOWN_MS
      }
      if (!force && lastRefreshFinishedMs > 0L && now - lastRefreshFinishedMs < cooldownMs) {
        return@synchronized false
      }
      if (refreshInFlight) {
        if (force) {
          refreshFollowUpRequested = true
        }
        return@synchronized false
      }
      refreshInFlight = true
      refreshFollowUpRequested = false
      true
    }
    if (!shouldLaunch) return
    val appCtx = context.applicationContext
    scope.launch {
      var released = false
      try {
        while (true) {
          val epochsAtStart = snapshotConnectivityEpochs()
          try {
            val nodes = Wearable.getNodeClient(appCtx).connectedNodes.await()
            val recovered = markWearableApiAvailable(
              appCtx,
              launchRecovery = false,
              snapshot = epochsAtStart
            )
            val connected = nodes.isNotEmpty()
            // Distinguish three states from CapabilityClient(FILTER_ALL):
            //   true  -> paired watch with companion exists (even if temporarily offline)
            //   false -> query succeeded and confirmed zero paired companion nodes
            //   null  -> transient discovery failure (preserve existing cached pairing)
            val capabilityPaired: Boolean? = if (connected) {
              true
            } else {
              try {
                val capability = Wearable.getCapabilityClient(appCtx)
                  .getCapability(WEAR_COMPANION_CAPABILITY, CapabilityClient.FILTER_ALL)
                  .await()
                capability.nodes.isNotEmpty()
              } catch (e: CancellationException) {
                throw e
              } catch (e: Throwable) {
                if (isWearableApiUnavailable(e)) {
                  throw e
                }
                null
              }
            }
            val transition = applyRefreshTransition(
              appCtx = appCtx,
              snapshot = epochsAtStart,
              connected = connected,
              capabilityPaired = capabilityPaired
            )
            if (transition.reachableChanged || transition.pairedBecameTrue || transition.pairedBecameFalse) {
              emitCurrentReachability()
              if (transition.currentReachable || transition.pairedBecameTrue || recovered) {
                resetRevocationRetryBudgetOnReconnect()
                syncCredentialsTransport(appCtx, forcePublish = false)
              }
            } else if (recovered) {
              resetRevocationRetryBudgetOnReconnect()
              syncCredentialsTransport(appCtx, forcePublish = false)
            }
            if (recovered || transition.pairedBecameTrue) {
              drainRetainedWatchDataItems(appCtx)
            }
          } catch (e: CancellationException) {
            throw e
          } catch (e: Throwable) {
            val unavailableTransition = handleWearableUnavailableRefresh(appCtx, epochsAtStart, e)
            if (unavailableTransition != null) {
              if (unavailableTransition.reachableChanged || unavailableTransition.pairedBecameFalse) {
                emitCurrentReachability()
              }
            } else {
              Log.w(TAG, "refreshNodes failed: ${e.message}")
            }
          }
          val shouldContinue = synchronized(refreshStateLock) {
            lastRefreshFinishedMs = SystemClock.elapsedRealtime()
            if (refreshFollowUpRequested) {
              refreshFollowUpRequested = false
              true
            } else {
              refreshInFlight = false
              released = true
              false
            }
          }
          if (!shouldContinue) break
        }
      } finally {
        val relaunch = if (!released) {
          synchronized(refreshStateLock) {
            lastRefreshFinishedMs = SystemClock.elapsedRealtime()
            refreshInFlight = false
            val pending = refreshFollowUpRequested
            refreshFollowUpRequested = false
            pending
          }
        } else {
          false
        }
        if (relaunch) {
          refreshNodes(appCtx, force = true)
        }
      }
    }
  }

  fun onNodeSeen(context: Context, nodeId: String) {
    val appCtx = context.applicationContext
    if (nodeId.isNotEmpty()) {
      val recovered = markWearableApiAvailable(appCtx, launchRecovery = false)
      val transition = recordLiveReachable(appCtx)
      if (transition.reachableChanged || transition.pairedBecameTrue) {
        emitCurrentReachability()
        scope.launch {
          resetRevocationRetryBudgetOnReconnect()
          syncCredentialsTransport(appCtx, forcePublish = false)
        }
        if (recovered) {
          drainRetainedWatchDataItems(appCtx)
        }
      } else if (recovered) {
        scope.launch {
          resetRevocationRetryBudgetOnReconnect()
          syncCredentialsTransport(appCtx, forcePublish = false)
        }
        drainRetainedWatchDataItems(appCtx)
      }
    }
  }

  suspend fun putApplicationContext(
    context: Context,
    payload: Map<String, Any?>,
    ingressSeq: Long = nextContextIngressSeq.incrementAndGet()
  ) {
    val appCtx = context.applicationContext
    val cleaned = try {
      withoutNulls(payload).toMutableMap()
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      Log.w(TAG, "putApplicationContext payload clean failed: ${e.message}")
      return
    }
    cleaned["type"] = "context"
    val contextOwner = (cleaned["workoutServerId"] as? String)?.trim() ?: ""
    val pairingEpochs = snapshotConnectivityEpochsIfPaired()
    if (pairingEpochs == null) {
      if (contextOwner.isEmpty()) {
        synchronized(credentialsStateLock) {
          val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          if (
            prefs.contains(LAST_CONTEXT_JSON_KEY) ||
            prefs.contains(LAST_CACHED_FAST_SNAPSHOT_KEY)
          ) {
            prefs.edit()
              .remove(LAST_CONTEXT_JSON_KEY)
              .remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
              .putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
              .apply()
          }
        }
      }
      return
    }
    val authorizedSnapshot = synchronized(credentialsStateLock) {
      if (ingressSeq < highestAcceptedIngressSeq) {
        return@synchronized null
      }
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      if (contextOwner.isEmpty()) {
        highestAcceptedIngressSeq = ingressSeq
        prefs.edit()
          .remove(LAST_CONTEXT_JSON_KEY)
          .remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
          .putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
          .apply()
        return@synchronized null
      }
      val expectedGeneration = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      if (!isContextCacheAuthorizedLocked(appCtx, contextOwner, expectedGeneration)) {
        highestAcceptedIngressSeq = ingressSeq
        return@synchronized null
      }
      val nextSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L) + 1L
      cleaned["contextGeneration"] = expectedGeneration
      cleaned["contextSeq"] = nextSeq
      val nextObj: JSONObject
      val json: String
      try {
        nextObj = mapToJsonObject(cleaned)
        json = nextObj.toString()
      } catch (e: Throwable) {
        Log.w(TAG, "putApplicationContext serialization failed: ${e.message}")
        return@synchronized null
      }
      highestAcceptedIngressSeq = ingressSeq
      val prevRaw = prefs.getString(LAST_CONTEXT_JSON_KEY, null)
      val hadFastSnapshot = !prefs.getString(LAST_CACHED_FAST_SNAPSHOT_KEY, null).isNullOrEmpty()
      val editor = prefs.edit()
        .putString(LAST_CONTEXT_JSON_KEY, json)
        .remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
        .putLong(LAST_CACHED_CONTEXT_SEQ_KEY, nextSeq)
      bumpCachedFastRevForContextLocked(prefs, editor, prevRaw, hadFastSnapshot, nextObj)
      editor.apply()
      Triple(expectedGeneration, nextSeq, json)
    } ?: return
    publishAuthorizedContextJson(
      appCtx = appCtx,
      expectedOwner = contextOwner,
      expectedGeneration = authorizedSnapshot.first,
      expectedSeq = authorizedSnapshot.second,
      json = authorizedSnapshot.third,
      pairingEpochs = pairingEpochs
    )
  }

  private suspend fun publishAuthorizedContextJson(
    appCtx: Context,
    expectedOwner: String,
    expectedGeneration: Long,
    expectedSeq: Long,
    json: String,
    pairingEpochs: ConnectivityEpochSnapshot? = null
  ) {
    credentialsMutex.withLock {
      withContext(Dispatchers.IO) {
        val effectiveEpochs = pairingEpochs ?: snapshotConnectivityEpochsIfPaired() ?: return@withContext
        if (!isPairedAndRemovalEpochCurrent(effectiveEpochs)) return@withContext
        val (_, revocationIncomplete) = runPendingRevocationDeletesUnderMutex(appCtx)
        if (revocationIncomplete) return@withContext

        val allowedBeforePut = synchronized(credentialsStateLock) {
          if (!isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)) {
            return@synchronized false
          }
          val latestCachedSeq = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
          val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
          expectedSeq >= latestCachedSeq && expectedSeq >= publishedSeq
        }
        if (!allowedBeforePut) return@withContext

        val durableOk = try {
          val req = PutDataMapRequest.create("/sparky/context").apply {
            dataMap.putString("json", json)
            dataMap.putLong("pushedAt", System.currentTimeMillis())
          }.asPutDataRequest().setUrgent()
          val dataClient = Wearable.getDataClient(appCtx)
          val putTask = synchronized(pairingStateLock) {
            if (
              isPairedFlag.get() &&
                shouldApplyPositiveQuerySnapshot(effectiveEpochs.removalEpoch, pairingRemovalEpoch)
            ) {
              dataClient.putDataItem(req)
            } else {
              null
            }
          } ?: return@withContext
          putTask.await()
          true
        } catch (e: Throwable) {
          Log.w(TAG, "putApplicationContext DataClient failed: ${e.message}")
          false
        }

        val allowedBeforeLive = synchronized(credentialsStateLock) {
          val latestCachedSeq = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
          val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
          val ok = isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration) &&
            expectedSeq >= latestCachedSeq &&
            expectedSeq >= publishedSeq
          if (ok && durableOk) {
            recordContextPublishedLocked(appCtx, expectedGeneration, expectedSeq)
          }
          ok
        }
        if (!allowedBeforeLive) return@withContext

        sendLiveBytesWithStatus(appCtx, "/sparky/context", json.toByteArray(Charsets.UTF_8), effectiveEpochs)
      }
    }
  }

  private data class DeferredFastSnapshot(
    val owner: String,
    val generation: Long,
    val fastRev: Long,
    val clientId: String
  )

  private suspend fun publishFastContextAndAckUnderMutex(
    appCtx: Context,
    expectedOwner: String,
    expectedGeneration: Long,
    expectedSeq: Long,
    json: String,
    acceptedFastRev: Long,
    ackClientId: String?,
    ackFast: JSONObject?
  ): Boolean = credentialsMutex.withLock {
    withContext(Dispatchers.IO) {
      val (_, revocationIncomplete) = runPendingRevocationDeletesUnderMutex(appCtx)
      if (revocationIncomplete) return@withContext false

      var durableContextPublished = false
      if (json.isNotEmpty()) {
        val allowedBeforePut = synchronized(credentialsStateLock) {
          if (!isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)) {
            return@synchronized false
          }
          val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          val latestCachedSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
          val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
          prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) == acceptedFastRev &&
            expectedSeq >= latestCachedSeq &&
            expectedSeq >= publishedSeq
        }
        if (allowedBeforePut) {
          val durableOk = try {
            val req = PutDataMapRequest.create("/sparky/context").apply {
              dataMap.putString("json", json)
              dataMap.putLong("pushedAt", System.currentTimeMillis())
            }.asPutDataRequest().setUrgent()
            Wearable.getDataClient(appCtx).putDataItem(req).await()
            true
          } catch (e: Throwable) {
            Log.w(TAG, "putApplicationContext DataClient failed: ${e.message}")
            false
          }

          val allowedBeforeLive = synchronized(credentialsStateLock) {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val latestCachedSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
            val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
            val ok = isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration) &&
              prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) == acceptedFastRev &&
              expectedSeq >= latestCachedSeq &&
              expectedSeq >= publishedSeq
            if (ok && durableOk) {
              recordContextPublishedLocked(appCtx, expectedGeneration, expectedSeq)
              durableContextPublished = true
            }
            ok
          }
          if (allowedBeforeLive) {
            sendLiveBytes(appCtx, "/sparky/context", json.toByteArray(Charsets.UTF_8))
          }
        }
      }

      val stillCurrent = synchronized(credentialsStateLock) {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration) &&
          prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) == acceptedFastRev
      }
      if (!stillCurrent) return@withContext false

      var ackDelivered = true
      if (!ackClientId.isNullOrEmpty()) {
        val ackBytes = try {
          val ackPayload = withoutNulls(
            buildFastAckPayload(
              clientId = ackClientId,
              ok = true,
              fastKnown = true,
              fast = ackFast
            )
          )
          mapToJsonObject(ackPayload).toString().toByteArray(Charsets.UTF_8)
        } catch (e: Throwable) {
          Log.w(TAG, "publishFastContextAndAckUnderMutex ack serialization failed: ${e.message}")
          null
        }
        val liveAckSent = ackBytes != null && sendLiveBytes(appCtx, "/sparky/message", ackBytes)
        ackDelivered = if (json.isEmpty()) liveAckSent else (durableContextPublished || liveAckSent)
      }
      ackDelivered
    }
  }

  internal fun snapshotActiveFastAckAuth(context: Context): Pair<String, Long> {
    val appCtx = context.applicationContext
    return synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val owner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
      val gen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      owner to gen
    }
  }

  suspend fun sendSerializedFastAck(
    context: Context,
    expectedOwner: String,
    expectedGeneration: Long,
    payload: Map<String, Any?>
  ) {
    if (!isPairedFlag.get()) return
    val appCtx = context.applicationContext
    val bytes = try {
      val cleaned = withoutNulls(payload)
      mapToJsonObject(cleaned).toString().toByteArray(Charsets.UTF_8)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      Log.w(TAG, "sendSerializedFastAck serialization failed: ${e.message}")
      return
    }
    credentialsMutex.withLock {
      withContext(Dispatchers.IO) {
        val (_, revocationIncomplete) = runPendingRevocationDeletesUnderMutex(appCtx)
        if (revocationIncomplete) return@withContext
        val authorized = synchronized(credentialsStateLock) {
          if (expectedOwner.isEmpty()) {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L) == expectedGeneration &&
              !readRevocationWatermarksLocked(appCtx).hasUnfinished
          } else {
            isContextPublishAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)
          }
        }
        if (!authorized) return@withContext
        sendLiveBytes(appCtx, "/sparky/message", bytes)
      }
    }
  }

  private suspend fun replayCachedContextIfAuthorized(context: Context) {
    val appCtx = context.applicationContext
    var fastFallback: DeferredFastSnapshot? = null
    credentialsMutex.withLock {
      withContext(Dispatchers.IO) {
        val (_, revocationIncomplete) = runPendingRevocationDeletesUnderMutex(appCtx)
        if (revocationIncomplete) return@withContext

        val snapshot = synchronized(credentialsStateLock) {
          val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
          val expectedGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
          if (!isContextPublishAuthorizedLocked(appCtx, currentOwner, expectedGen)) {
            return@synchronized null
          }
          val raw = prefs.getString(LAST_CONTEXT_JSON_KEY, null)
          if (raw == null) {
            val fastSnapRaw = prefs.getString(LAST_CACHED_FAST_SNAPSHOT_KEY, null)
            if (!fastSnapRaw.isNullOrEmpty()) {
              try {
                val snapObj = JSONObject(fastSnapRaw)
                val snapOwner = snapObj.optString("owner", "")
                val snapGen = snapObj.optLong("generation", -1L)
                val snapFastRev = snapObj.optLong("fastRev", -1L)
                val snapClientId = snapObj.optString("clientId", "").trim()
                val currentFastRev = prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L)
                if (
                  snapOwner == currentOwner &&
                  snapGen == expectedGen &&
                  snapFastRev == currentFastRev &&
                  snapClientId.isNotEmpty()
                ) {
                  fastFallback = DeferredFastSnapshot(
                    owner = currentOwner,
                    generation = expectedGen,
                    fastRev = snapFastRev,
                    clientId = snapClientId
                  )
                }
              } catch (_: Throwable) {}
            }
            return@synchronized null
          }
          val cachedSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
          val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
          if (cachedSeq < publishedSeq) {
            return@synchronized null
          }
          val stamped = try {
            val obj = JSONObject(raw)
            val ctxOwner = obj.optString("workoutServerId", "")
            if (ctxOwner.isNotEmpty() && ctxOwner != currentOwner) return@synchronized null
            val ctxGen = obj.optLong("contextGeneration", expectedGen)
            if (ctxGen != expectedGen) return@synchronized null
            obj.put("contextGeneration", expectedGen)
            obj.put("contextSeq", cachedSeq)
            obj.toString()
          } catch (_: Throwable) {
            null
          } ?: return@synchronized null
          DeferredContextSnapshot(currentOwner, expectedGen, cachedSeq, stamped)
        } ?: return@withContext

        val durableOk = try {
          val req = PutDataMapRequest.create("/sparky/context").apply {
            dataMap.putString("json", snapshot.json)
            dataMap.putLong("pushedAt", System.currentTimeMillis())
          }.asPutDataRequest().setUrgent()
          Wearable.getDataClient(appCtx).putDataItem(req).await()
          true
        } catch (e: Throwable) {
          Log.w(TAG, "replayCachedContext DataClient failed: ${e.message}")
          false
        }

        val allowedBeforeLive = synchronized(credentialsStateLock) {
          val latestCachedSeq = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
          val (_, publishedSeq) = readPublishedContextWatermarksLocked(appCtx)
          val ok = isContextPublishAuthorizedLocked(appCtx, snapshot.owner, snapshot.generation) &&
            snapshot.seq >= latestCachedSeq &&
            snapshot.seq >= publishedSeq
          if (ok && durableOk) {
            recordContextPublishedLocked(appCtx, snapshot.generation, snapshot.seq)
          }
          ok
        }
        if (!allowedBeforeLive) return@withContext

        sendLiveBytes(appCtx, "/sparky/context", snapshot.json.toByteArray(Charsets.UTF_8))
      }
    }
    val pendingFastSnap = fastFallback ?: return
    withContext(Dispatchers.IO) {
      val replayEpoch = deferredOwnerEpoch.get()
      val creds = acquireHeadlessCredentials(appCtx, pendingFastSnap.owner, replayEpoch) ?: return@withContext
      if (creds.generation != pendingFastSnap.generation) return@withContext
      val refreshRev = synchronized(credentialsStateLock) {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getString(LAST_CONTEXT_JSON_KEY, null) != null) return@synchronized null
        val curRev = prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L)
        if (curRev != pendingFastSnap.fastRev) return@synchronized null
        curRev
      } ?: return@withContext
      val (freshKnown, freshFast) = fetchFreshFastState(creds)
      if (!freshKnown || !isHeadlessOwnerStillActive(appCtx, creds)) return@withContext
      val ackDelivered = patchCachedContextAfterHeadlessWrite(
        context = appCtx,
        expectedOwner = pendingFastSnap.owner,
        expectedGeneration = creds.generation,
        clientId = pendingFastSnap.clientId,
        updateFast = true,
        fastUpdate = freshFast,
        fastReadRev = refreshRev,
        sendFastAckOnSuccess = true
      )
      if (ackDelivered) {
        removeQueuedInboundEvent(
          appCtx,
          pendingFastSnap.clientId,
          type = "fastStart",
          ownerId = pendingFastSnap.owner,
          expectedEpoch = replayEpoch
        )
        removeQueuedInboundEvent(
          appCtx,
          pendingFastSnap.clientId,
          type = "fastEnd",
          ownerId = pendingFastSnap.owner,
          expectedEpoch = replayEpoch
        )
      }
    }
  }

  suspend fun sendComplicationConfig(context: Context, payload: Map<String, Any?>): Boolean {
    val ingressEpochs = snapshotConnectivityEpochsIfPaired() ?: return false
    val appCtx = context.applicationContext
    val cleaned = withoutNulls(payload).toMutableMap()
    cleaned["type"] = "complicationConfig"
    val incomingRevision = (cleaned["revision"] as? Number)?.toLong() ?: 0L
    val json = mapToJsonObject(cleaned).toString()

    return complicationConfigMutex.withLock {
      if (!isPairedAndRemovalEpochCurrent(ingressEpochs)) return@withLock false
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val cachedRevision = prefs.getLong(LAST_COMPLICATION_CONFIG_REV_KEY, 0L)
      if (incomingRevision < cachedRevision) return@withLock true
      prefs.edit()
        .putString(LAST_COMPLICATION_CONFIG_JSON_KEY, json)
        .putLong(LAST_COMPLICATION_CONFIG_REV_KEY, incomingRevision)
        .apply()
      publishRawComplicationConfigJson(appCtx, json, ingressEpochs)
    }
  }

  private suspend fun replayCachedComplicationConfig(context: Context) {
    val appCtx = context.applicationContext
    complicationConfigMutex.withLock {
      val cached = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(LAST_COMPLICATION_CONFIG_JSON_KEY, null)
        ?: return@withLock
      publishRawComplicationConfigJson(appCtx, cached)
    }
  }

  private suspend fun publishRawComplicationConfigJson(
    appCtx: Context,
    json: String,
    epochsAtStart: ConnectivityEpochSnapshot? = null
  ): Boolean {
    val effectiveEpochs = epochsAtStart ?: snapshotConnectivityEpochsIfPaired() ?: return false
    if (!isPairedAndRemovalEpochCurrent(effectiveEpochs)) return false
    val bytes = json.toByteArray(Charsets.UTF_8)
    var dataQueued = false

    try {
      val req = PutDataMapRequest.create("/sparky/complicationConfig").apply {
        dataMap.putString("json", json)
        dataMap.putLong("sentAt", System.currentTimeMillis())
      }.asPutDataRequest().setUrgent()
      val dataClient = Wearable.getDataClient(appCtx)
      val putTask = synchronized(pairingStateLock) {
        if (
          isPairedFlag.get() &&
            shouldApplyPositiveQuerySnapshot(effectiveEpochs.removalEpoch, pairingRemovalEpoch)
        ) {
          dataClient.putDataItem(req)
        } else {
          null
        }
      }
      if (putTask != null) {
        putTask.await()
        dataQueued = true
      }
    } catch (e: Throwable) {
      Log.w(TAG, "sendComplicationConfig DataClient failed: ${e.message}")
    }

    val liveResult = sendLiveBytesWithStatus(appCtx, "/sparky/message", bytes, effectiveEpochs)
    return (dataQueued || liveResult.delivered) && isPairedAndRemovalEpochCurrent(effectiveEpochs)
  }

  data class TransferDeliveryResult(
    val liveSent: Boolean,
    val durableQueued: Boolean
  )

  suspend fun sendMessageOrTransfer(
    context: Context,
    payload: Map<String, Any?>,
    durable: Boolean,
    slotKey: String? = null,
    epochsAtStart: ConnectivityEpochSnapshot? = null
  ): TransferDeliveryResult {
    val effectiveEpochs = epochsAtStart ?: snapshotConnectivityEpochsIfPaired()
    if (effectiveEpochs == null || !isPairedAndRemovalEpochCurrent(effectiveEpochs)) {
      return TransferDeliveryResult(liveSent = false, durableQueued = false)
    }
    val appCtx = context.applicationContext
    val cleaned: Map<String, Any?>
    val type: String
    val json: String
    try {
      cleaned = withoutNulls(payload)
      type = cleaned["type"] as? String ?: "message"
      json = mapToJsonObject(cleaned).toString()
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      val fallbackType = payload["type"] as? String ?: "message"
      Log.w(TAG, "sendMessageOrTransfer serialization failed ($fallbackType): ${e.message}")
      return TransferDeliveryResult(liveSent = false, durableQueued = false)
    }
    val bytes = json.toByteArray(Charsets.UTF_8)

    val liveResult = sendLiveBytesWithStatus(appCtx, "/sparky/message", bytes, effectiveEpochs)
    if (liveResult.invalidatedByRemoval) {
      return TransferDeliveryResult(liveSent = false, durableQueued = false)
    }
    val liveSent = liveResult.delivered
    var durableQueued = false

    if (durable) {
      val key = slotKey ?: (cleaned["sessionId"] as? String) ?: UUID.randomUUID().toString()
      val path = "/sparky/transfer/phone/$type/$key"
      try {
        val req = PutDataMapRequest.create(path).apply {
          dataMap.putString("json", json)
          dataMap.putLong("sentAt", System.currentTimeMillis())
        }.asPutDataRequest().setUrgent()
        val dataClient = Wearable.getDataClient(appCtx)
        val putTask = synchronized(pairingStateLock) {
          if (
            isPairedFlag.get() &&
              shouldApplyPositiveQuerySnapshot(effectiveEpochs.removalEpoch, pairingRemovalEpoch)
          ) {
            dataClient.putDataItem(req)
          } else {
            null
          }
        }
        if (putTask != null) {
          putTask.await()
          durableQueued = true
        }
      } catch (e: Throwable) {
        Log.w(TAG, "durable transfer ($path) failed: ${e.message}")
      }
    }
    return TransferDeliveryResult(liveSent = liveSent, durableQueued = durableQueued)
  }

  private data class LiveBytesResult(
    val delivered: Boolean,
    val invalidatedByRemoval: Boolean = false
  )

  private suspend fun sendLiveBytes(context: Context, path: String, bytes: ByteArray): Boolean =
    sendLiveBytesWithStatus(context, path, bytes).delivered

  private suspend fun sendLiveBytesWithStatus(
    context: Context,
    path: String,
    bytes: ByteArray,
    epochsAtStart: ConnectivityEpochSnapshot = snapshotConnectivityEpochs()
  ): LiveBytesResult {
    if (wearableApiUnavailableFlag.get() && !isPairedFlag.get()) {
      return LiveBytesResult(delivered = false)
    }
    val appCtx = context.applicationContext
    return try {
      val nodeQueryEpochs = snapshotConnectivityEpochs()
      val nodes = Wearable.getNodeClient(context).connectedNodes.await()
      val connected = nodes.isNotEmpty()
      var staleDisconnect = false
      val (invalidated, recovered, transition) = synchronized(pairingStateLock) {
        if (!shouldApplyPositiveQuerySnapshot(epochsAtStart.removalEpoch, pairingRemovalEpoch)) {
          Triple(
            true,
            false,
            ConnectivityTransition(
              reachableChanged = false,
              pairedBecameTrue = false,
              pairedBecameFalse = false,
              currentReachable = isReachableFlag.get()
            )
          )
        } else {
          val wasUnavailable = wearableApiUnavailableFlag.getAndSet(false)
          val recoveryPending = wearableRecoverySyncPending.getAndSet(false)
          val didRecover = wasUnavailable || recoveryPending
          val trans = if (connected) {
            if (shouldApplyPositiveReachabilitySnapshot(nodeQueryEpochs.disconnectEpoch, reachabilityNegativeEpoch)) {
              recordLiveReachableLocked(appCtx)
            } else {
              staleDisconnect = true
              ConnectivityTransition(
                reachableChanged = false,
                pairedBecameTrue = false,
                pairedBecameFalse = false,
                currentReachable = isReachableFlag.get()
              )
            }
          } else {
            markUnreachableIfEpochUnchangedLocked(nodeQueryEpochs)
          }
          Triple(false, didRecover, trans)
        }
      }
      if (invalidated) {
        return LiveBytesResult(delivered = false, invalidatedByRemoval = true)
      }
      if (recovered) {
        scope.launch {
          resetRevocationRetryBudgetOnReconnect()
          syncCredentialsTransport(appCtx, forcePublish = false)
        }
        drainRetainedWatchDataItems(appCtx)
      }
      if (transition.reachableChanged || transition.pairedBecameTrue) {
        emitCurrentReachability()
      }
      if (staleDisconnect) {
        return LiveBytesResult(delivered = false)
      }
      val msgClient = Wearable.getMessageClient(context)
      var delivered = false
      var invalidatedDuringSend = false
      for (node in nodes) {
        val sendTask = synchronized(pairingStateLock) {
          if (
            isPairedFlag.get() &&
              shouldApplyPositiveQuerySnapshot(epochsAtStart.removalEpoch, pairingRemovalEpoch)
          ) {
            msgClient.sendMessage(node.id, path, bytes)
          } else {
            null
          }
        }
        if (sendTask == null) {
          invalidatedDuringSend = true
          break
        }
        try {
          sendTask.await()
          delivered = true
        } catch (e: Throwable) {
          Log.w(TAG, "sendMessage to ${node.id} failed: ${e.message}")
        }
      }
      LiveBytesResult(
        delivered = delivered,
        invalidatedByRemoval = invalidatedDuringSend && !delivered
      )
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      val unavailableTransition =
        handleWearableUnavailableRefresh(appCtx, epochsAtStart, e)
      if (unavailableTransition != null) {
        if (unavailableTransition.reachableChanged || unavailableTransition.pairedBecameFalse) {
          emitCurrentReachability()
        }
        return LiveBytesResult(
          delivered = false,
          invalidatedByRemoval = unavailableTransition.removalApplied
        )
      } else {
        Log.w(TAG, "sendLiveBytes failed: ${e.message}")
      }
      LiveBytesResult(delivered = false)
    }
  }

  private const val MAX_INLINE_WEARABLE_BYTES = 80 * 1024

  suspend fun sendExerciseImage(context: Context, key: String, index: Int, bytes: ByteArray) {
    val epochsAtStart = snapshotConnectivityEpochsIfPaired() ?: return
    val appCtx = context.applicationContext
    val safeKey = key.replace(Regex("[^a-zA-Z0-9_-]"), "_")
    // Wearable MessageClient and inline DataItem payloads cap at ~100 KB.
    // Only send live when the Base64-encoded JSON fits comfortably under that
    // cap; otherwise go straight to a durable DataClient transfer using an
    // Asset for oversized images.
    val livePayload = if (bytes.size <= 58 * 1024) {
      JSONObject().apply {
        put("type", "exerciseImage")
        put("key", key)
        put("index", index)
        put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
      }.toString().toByteArray(Charsets.UTF_8)
    } else {
      null
    }
    val liveResult = if (livePayload != null && livePayload.size <= MAX_INLINE_WEARABLE_BYTES) {
      sendLiveBytesWithStatus(appCtx, "/sparky/message", livePayload, epochsAtStart)
    } else {
      LiveBytesResult(delivered = false)
    }
    if (liveResult.invalidatedByRemoval) return
    if (!liveResult.delivered) {
      val path = "/sparky/transfer/phone/exerciseImage/${safeKey}_$index"
      try {
        val req = PutDataMapRequest.create(path).apply {
          dataMap.putString("key", key)
          dataMap.putInt("index", index)
          if (bytes.size <= MAX_INLINE_WEARABLE_BYTES) {
            dataMap.putByteArray("data", bytes)
          } else {
            dataMap.putAsset("asset", Asset.createFromBytes(bytes))
          }
          dataMap.putLong("sentAt", System.currentTimeMillis())
        }.asPutDataRequest().setUrgent()
        val dataClient = Wearable.getDataClient(appCtx)
        val putTask = synchronized(pairingStateLock) {
          if (
            isPairedFlag.get() &&
              shouldApplyPositiveQuerySnapshot(epochsAtStart.removalEpoch, pairingRemovalEpoch)
          ) {
            dataClient.putDataItem(req)
          } else {
            null
          }
        }
        putTask?.await()
      } catch (e: Throwable) {
        Log.w(TAG, "durable exerciseImage transfer ($path) failed: ${e.message}")
      }
    }
  }

  fun launchWatchApp(
    context: Context,
    page: String = "workout",
    expectedEpochs: ConnectivityEpochSnapshot? = null
  ) {
    if (expectedEpochs != null) {
      if (!isPairedAndRemovalEpochCurrent(expectedEpochs)) return
    } else if (!isPairedFlag.get()) {
      return
    }
    val appCtx = context.applicationContext
    scope.launch {
      try {
        val nodes = Wearable.getNodeClient(appCtx).connectedNodes.await()
        if (nodes.isEmpty()) return@launch
        if (expectedEpochs != null && !isPairedAndRemovalEpochCurrent(expectedEpochs)) return@launch
        val helper = RemoteActivityHelper(appCtx, remoteExecutor)
        val intent = Intent(Intent.ACTION_VIEW)
          .addCategory(Intent.CATEGORY_BROWSABLE)
          .setData(Uri.parse("sparkyfitness://watch/$page"))
        for (node in nodes) {
          if (expectedEpochs != null && !isPairedAndRemovalEpochCurrent(expectedEpochs)) break
          try {
            helper.startRemoteActivity(intent, node.id)
          } catch (_: Throwable) {}
        }
      } catch (_: Throwable) {}
    }
  }

  private enum class RouteOutcome {
    REJECTED,
    CONSUMED,
    QUEUED_IN_PENDING,
    HANDED_OFF_HEADLESS_IN_DEFERRED
  }

  private fun handleIncomingJsonOutcome(
    context: Context,
    json: String,
    expectedEpoch: Long? = null,
    watchAccountGen: Long = 0L,
    producerNodeId: String = "",
    skipDirectSyncNoticePersist: Boolean = false
  ): RouteOutcome {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
      return RouteOutcome.REJECTED
    }
    val payload = try {
      jsonObjectToMap(JSONObject(json))
    } catch (e: Throwable) {
      Log.w(TAG, "Invalid incoming JSON from watch: ${e.message}")
      return RouteOutcome.CONSUMED
    }
    return routePayloadOutcome(
      context = context.applicationContext,
      payload = payload,
      rawJson = json,
      expectedEpoch = expectedEpoch,
      watchAccountGen = watchAccountGen,
      producerNodeId = producerNodeId,
      skipDirectSyncNoticePersist = skipDirectSyncNoticePersist
    )
  }

  fun handleIncomingJson(
    context: Context,
    json: String,
    expectedEpoch: Long? = null,
    watchAccountGen: Long = 0L,
    producerNodeId: String = "",
    skipDirectSyncNoticePersist: Boolean = false
  ): Boolean {
    return handleIncomingJsonOutcome(
      context = context,
      json = json,
      expectedEpoch = expectedEpoch,
      watchAccountGen = watchAccountGen,
      producerNodeId = producerNodeId,
      skipDirectSyncNoticePersist = skipDirectSyncNoticePersist
    ) != RouteOutcome.REJECTED
  }

  // Garmin messages arrive as maps from the Connect IQ SDK, already narrowed
  // to GARMIN_INBOUND_TYPES. The only one, a request, asks JS for a fresh
  // context push, which JS turns into its snapshot. Marked as Garmin's, so
  // what answers a Wear OS request (the complication resend) leaves it alone,
  // and without JS nothing Wear OS is replayed for it: GarminLink answers the
  // watch from its own cache. A later write type gets its own handling here,
  // with its owner check: the Wear OS router records ownership per Wear OS
  // node and account generation, which a Garmin watch does not have.
  fun handleGarminPayload(payload: Map<String, Any?>) {
    if (payload["type"] == GARMIN_TYPE_REQUEST_CONTEXT) {
      activeModule?.emitEvent("onContextRequest", mapOf("source" to "garmin"))
    }
  }

  private fun inboundQueueFile(context: Context): File {
    val dir = File(context.applicationContext.filesDir, "WatchInboundQueue")
    if (!dir.exists()) dir.mkdirs()
    return File(dir, "pending.json")
  }

  private fun directSyncNoticeFile(context: Context): File {
    val dir = File(context.applicationContext.filesDir, "WatchInboundQueue")
    if (!dir.exists()) dir.mkdirs()
    return File(dir, "direct_sync_notices.json")
  }

  private fun deferredLiveMessagesFile(context: Context): File {
    val dir = File(context.applicationContext.filesDir, "WatchInboundQueue")
    if (!dir.exists()) dir.mkdirs()
    return File(dir, "deferred_live_messages.json")
  }

  private fun purgeInboundQueueFileLocked(file: File, retainOwnerId: String) {
    if (!file.exists()) return
    val cleanRetain = retainOwnerId.trim()
    if (cleanRetain.isEmpty()) {
      file.delete()
      return
    }
    val retained = JSONArray()
    try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      for (i in 0 until arr.length()) {
        val raw = arr.optString(i, "")
        if (raw.isEmpty()) continue
        val keep = try {
          val obj = JSONObject(raw)
          val itemOwner = obj.optString("ownerId", "").trim().ifEmpty {
            obj.optString("serverId", "").trim()
          }
          itemOwner.isNotEmpty() && itemOwner == cleanRetain
        } catch (_: Throwable) {
          false
        }
        if (keep) {
          retained.put(raw)
        }
      }
    } catch (_: Throwable) {
      file.delete()
      return
    }
    writeInboundQueueAtomicallyLocked(file, retained)
  }

  private fun deferredLiveOwnerPart(barrierKey: String?, rawJson: String): String {
    val fromKey = barrierKey?.substringBefore('|', "")?.trim().orEmpty()
    if (fromKey.isNotEmpty()) return fromKey
    return try {
      val obj = JSONObject(rawJson)
      obj.optString("ownerId", "").trim().ifEmpty {
        obj.optString("serverId", "").trim()
      }
    } catch (_: Throwable) {
      ""
    }
  }

  private fun combineRetainOwners(existing: String?, incoming: String): String {
    if (existing == null) return incoming
    return if (existing.isNotEmpty() && existing == incoming) existing else ""
  }

  private fun applyInMemoryOwnerFilterLocked(retainOwner: String, currentCredGen: Long) {
    flushSkippedInFlightClaims.clear()
    pendingFlushBlockedSessionKeys.clear()
    pendingFlushWokenForHeldKeys.clear()
    if (retainOwner.isEmpty()) {
      deferredLiveMessages.clear()
      retainedBlockedSessionKeys.clear()
      retainedBlockedSessionEarliestOrder.clear()
    } else {
      deferredLiveMessages.removeAll { item ->
        val ownerPart = deferredLiveOwnerPart(item.barrierKey, item.json)
        ownerPart.isEmpty() || ownerPart != retainOwner
      }
      if (currentCredGen > 0L) {
        for (i in deferredLiveMessages.indices) {
          val item = deferredLiveMessages[i]
          if (item.authGen < currentCredGen) {
            deferredLiveMessages[i] = item.copy(authGen = currentCredGen)
          }
        }
      }
      retainedBlockedSessionKeys.removeAll { key ->
        val ownerPart = key.substringBefore('|', "")
        ownerPart.isEmpty() || ownerPart != retainOwner
      }
      retainedBlockedSessionEarliestOrder.keys.removeAll { key ->
        val ownerPart = key.substringBefore('|', "")
        ownerPart.isEmpty() || ownerPart != retainOwner
      }
    }
  }

  private fun purgeDeferredLiveFileLocked(context: Context, retainOwnerId: String): Boolean {
    val file = deferredLiveMessagesFile(context)
    if (!file.exists()) return true
    val cleanRetain = retainOwnerId.trim()
    if (cleanRetain.isEmpty()) {
      return file.delete() || !file.exists()
    }
    val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val minValidGen = prefs.getLong(DEFERRED_MIN_VALID_GEN_KEY, 0L)
    val currentCredGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
    val retained = JSONArray()
    try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val itemAuthGen = obj.optLong("authGen", 0L)
        if (minValidGen > 0L && itemAuthGen < minValidGen) continue
        val barrierKey = obj.optString("barrierKey", "").trim().ifEmpty { null }
        val json = obj.optString("json", "")
        val ownerPart = deferredLiveOwnerPart(barrierKey, json)
        if (ownerPart.isNotEmpty() && ownerPart == cleanRetain) {
          obj.put("authGen", maxOf(itemAuthGen, currentCredGen))
          retained.put(obj)
        }
      }
    } catch (e: Throwable) {
      // Preserve the deferred file when retaining a specific owner so a
      // transient read failure does not destroy deferred entries belonging to
      // cleanRetain; retry the owner filter before any replay.
      Log.w(TAG, "Deferred live file read failed during owner-filtered purge; preserving for retry: ${e.message}")
      return false
    }
    return if (retained.length() == 0) {
      file.delete() || !file.exists()
    } else {
      writeInboundQueueAtomicallyLocked(file, retained)
    }
  }

  private fun retireDeferredLiveMessages(
    context: Context,
    retiredEpoch: Long
  ) {
    val appCtx = context.applicationContext
    scope.launch(Dispatchers.IO) {
      val needsRetry = synchronized(inboundLock) {
        if (deferredOwnerEpoch.get() != retiredEpoch) return@synchronized false
        val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, retiredEpoch)
        if (loaded) {
          val persisted = persistDeferredLiveMessagesUnderInboundLock(appCtx, retiredEpoch)
          !persisted && deferredOwnerEpoch.get() == retiredEpoch
        } else {
          deferredLivePersistDirty = true
          deferredOwnerEpoch.get() == retiredEpoch
        }
      }
      if (needsRetry) {
        scheduleRetainedDrainRetry(appCtx)
      }
    }
  }

  private fun readPendingDiskPurgeRetainOwnerUnderInboundLock(context: Context): String? {
    if (!pendingDiskPurgeLoaded) {
      val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      pendingDiskPurgeRetainOwner = prefs.getString(PENDING_DEFERRED_DISK_PURGE_KEY, null)
      pendingDiskPurgeLoaded = true
    }
    return pendingDiskPurgeRetainOwner
  }

  private fun setPendingDiskPurgeRetainOwnerUnderInboundLock(
    context: Context,
    retainOwner: String?
  ): Boolean {
    val editor = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
    if (retainOwner == null) {
      editor.remove(PENDING_DEFERRED_DISK_PURGE_KEY)
    } else {
      editor.putString(PENDING_DEFERRED_DISK_PURGE_KEY, retainOwner)
    }
    val committed = try {
      editor.commit()
    } catch (_: Throwable) {
      false
    }
    if (committed || retainOwner != null) {
      pendingDiskPurgeRetainOwner = retainOwner
      pendingDiskPurgeLoaded = true
    }
    return committed
  }

  private fun purgeInboundQueueLocked(context: Context, retainOwnerId: String) {
    purgeInboundQueueFileLocked(inboundQueueFile(context), retainOwnerId)
    purgeInboundQueueFileLocked(directSyncNoticeFile(context), retainOwnerId)
    val cleanRetain = retainOwnerId.trim()
    // Bump deferredOwnerEpoch and retire in-memory deferred/blocked entries
    // atomically under inboundLock so no drain running under the new epoch can
    // observe unfiltered in-memory entries from an earlier epoch or replay an
    // unpurged deferred_live_messages.json file (even across process restart).
    val retiredEpoch = deferredOwnerEpoch.incrementAndGet()
    cancelBackgroundPendingRetry()
    val currentCredGen = context.applicationContext
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getLong(CREDENTIALS_GENERATION_KEY, 0L)
    applyInMemoryOwnerFilterLocked(cleanRetain, currentCredGen)
    val existingDiskFilter = readPendingDiskPurgeRetainOwnerUnderInboundLock(context)
    val effectiveDiskRetain = combineRetainOwners(existingDiskFilter, cleanRetain)
    if (deferredLiveMessagesFile(context).exists() || existingDiskFilter != null) {
      setPendingDiskPurgeRetainOwnerUnderInboundLock(context, effectiveDiskRetain)
    }
    val diskPurged = purgeDeferredLiveFileLocked(context, effectiveDiskRetain)
    if (diskPurged && pendingDiskPurgeRetainOwner != null) {
      setPendingDiskPurgeRetainOwnerUnderInboundLock(context, null)
    }
    retireDeferredLiveMessages(context, retiredEpoch)
  }

  private fun pruneExpiredForegroundFastStartsLocked(nowMs: Long = System.currentTimeMillis()) {
    val iter = inFlightForegroundFastStarts.iterator()
    while (iter.hasNext()) {
      val entry = iter.next()
      val ageMs = nowMs - entry.dispatchedAtMs
      if (ageMs > FOREGROUND_FAST_START_TTL_MS || ageMs < -FOREGROUND_FAST_START_TTL_MS) {
        recentlyExpiredForegroundFastStarts.remove(entry.clientId)
        recentlyExpiredForegroundFastStarts[entry.clientId] = entry.ownerId
        while (recentlyExpiredForegroundFastStarts.size > 100) {
          val oldest = recentlyExpiredForegroundFastStarts.keys.iterator().next()
          recentlyExpiredForegroundFastStarts.remove(oldest)
        }
        iter.remove()
      }
    }
  }

  private fun hasInFlightForegroundFastStartLocked(
    ownerId: String,
    nowMs: Long = System.currentTimeMillis()
  ): Boolean {
    pruneExpiredForegroundFastStartsLocked(nowMs)
    return inFlightForegroundFastStarts.any { it.ownerId == ownerId }
  }

  private fun registerInFlightForegroundFastStart(ownerId: String, clientId: String) {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return
    val nowMs = System.currentTimeMillis()
    synchronized(inboundLock) {
      pruneExpiredForegroundFastStartsLocked(nowMs)
      recentlyExpiredForegroundFastStarts.remove(cleanId)
      inFlightForegroundFastStarts.removeAll { it.ownerId == cleanOwner && it.clientId == cleanId }
      inFlightForegroundFastStarts.add(InFlightForegroundFastStart(cleanOwner, cleanId, nowMs))
    }
  }

  internal fun clearInFlightForegroundFastStart(
    clientId: String,
    ownerId: String? = null
  ): Set<String> {
    val cleanId = clientId.trim()
    if (cleanId.isEmpty()) return emptySet()
    val cleanOwner = ownerId?.trim()
    synchronized(inboundLock) {
      pruneExpiredForegroundFastStartsLocked()
      val clearedOwners = LinkedHashSet<String>()
      val iter = inFlightForegroundFastStarts.iterator()
      while (iter.hasNext()) {
        val entry = iter.next()
        if (entry.clientId == cleanId && (cleanOwner == null || entry.ownerId == cleanOwner)) {
          clearedOwners.add(entry.ownerId)
          iter.remove()
        }
      }
      val expiredOwner = recentlyExpiredForegroundFastStarts[cleanId]
      if (expiredOwner != null && (cleanOwner == null || expiredOwner == cleanOwner)) {
        recentlyExpiredForegroundFastStarts.remove(cleanId)
        clearedOwners.add(expiredOwner)
      }
      return clearedOwners
    }
  }

  private fun clearAllInFlightForegroundFastStarts() {
    synchronized(inboundLock) {
      inFlightForegroundFastStarts.clear()
      recentlyExpiredForegroundFastStarts.clear()
    }
  }

  private fun writeInboundQueueAtomicallyLocked(file: File, retained: JSONArray): Boolean {
    if (retained.length() == 0) {
      return !file.exists() || file.delete()
    }
    val parent = file.parentFile ?: return false
    val tmp = File(parent, "${file.name}.tmp.${UUID.randomUUID()}")
    return try {
      java.io.FileOutputStream(tmp).use { fos ->
        fos.write(retained.toString().toByteArray(Charsets.UTF_8))
        fos.flush()
        fos.fd.sync()
      }
      if (tmp.renameTo(file)) {
        true
      } else {
        tmp.delete()
        false
      }
    } catch (_: Throwable) {
      try {
        tmp.delete()
      } catch (_: Throwable) {}
      false
    }
  }

  private fun hasQueuedFastStartForOwner(context: Context, ownerId: String): Boolean {
    if (ownerId.isEmpty()) return false
    val appCtx = context.applicationContext
    val queuedStartClientIds: List<String> = synchronized(inboundLock) {
      if (hasInFlightForegroundFastStartLocked(ownerId)) return true
      val ids = mutableListOf<String>()
      val file = inboundQueueFile(appCtx)
      if (file.exists()) {
        try {
          val arr = JSONArray(file.readText(Charsets.UTF_8))
          for (i in 0 until arr.length()) {
            val raw = arr.optString(i, "")
            if (raw.isEmpty()) continue
            try {
              val obj = JSONObject(raw)
              if (
                obj.optString("type", "") == "fastStart" &&
                obj.optString("ownerId", "").trim() == ownerId
              ) {
                ids.add(obj.optString("clientId", "").trim())
              }
            } catch (_: Throwable) {}
          }
        } catch (_: Throwable) {}
      }
      val curEpoch = deferredOwnerEpoch.get()
      if (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists()) {
        ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
      }
      for (item in deferredLiveMessages) {
        try {
          val obj = JSONObject(item.json)
          if (
            obj.optString("type", "") == "fastStart" &&
            obj.optString("ownerId", "").trim() == ownerId
          ) {
            ids.add(obj.optString("clientId", "").trim())
          }
        } catch (_: Throwable) {}
      }
      ids
    }
    return queuedStartClientIds.any { cid ->
      cid.isEmpty() || getSettledFastStartOutcome(context, ownerId, cid) == null
    }
  }

  internal fun removeQueuedInboundEvent(
    context: Context,
    clientId: String,
    type: String? = null,
    ownerId: String? = null,
    expectedEpoch: Long? = null
  ): Boolean {
    val cleanId = clientId.trim()
    if (cleanId.isEmpty()) return false
    val appCtx = context.applicationContext
    var scheduleRetryForDeferred = false
    val removed = synchronized(inboundLock) {
      val curEpoch = deferredOwnerEpoch.get()
      if (expectedEpoch != null && curEpoch != expectedEpoch) return@synchronized false
      var removedFromPending = false
      val file = inboundQueueFile(appCtx)
      if (file.exists()) {
        val retained = JSONArray()
        var removedAny = false
        var readOk = true
        try {
          val arr = JSONArray(file.readText(Charsets.UTF_8))
          for (i in 0 until arr.length()) {
            val raw = arr.optString(i, "")
            if (raw.isEmpty()) continue
            val matches = try {
              val obj = JSONObject(raw)
              val idMatch = obj.optString("clientId", "").trim() == cleanId
              val typeMatch = type == null || obj.optString("type", "") == type
              val ownerMatch = ownerId == null || obj.optString("ownerId", "").trim() == ownerId
              idMatch && typeMatch && ownerMatch
            } catch (_: Throwable) {
              false
            }
            if (matches) {
              removedAny = true
            } else {
              retained.put(raw)
            }
          }
        } catch (_: Throwable) {
          readOk = false
        }
        if (readOk && removedAny) {
          removedFromPending = writeInboundQueueAtomicallyLocked(file, retained)
        }
      }
      var removedFromDeferred = false
      if (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists()) {
        val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
        val removedDeferred = deferredLiveMessages.removeAll { item ->
          try {
            val obj = JSONObject(item.json)
            val idMatch = obj.optString("clientId", "").trim() == cleanId
            val typeMatch = type == null || obj.optString("type", "") == type
            val ownerMatch = ownerId == null || obj.optString("ownerId", "").trim() == ownerId
            idMatch && typeMatch && ownerMatch
          } catch (_: Throwable) {
            false
          }
        }
        if (removedDeferred) {
          removedFromDeferred = true
          val persisted = loaded && persistDeferredLiveMessagesUnderInboundLock(appCtx, curEpoch)
          if (!persisted) {
            deferredLivePersistDirty = true
            scheduleRetryForDeferred = true
          }
        }
      }
      removedFromPending || removedFromDeferred
    }
    if (scheduleRetryForDeferred) {
      scheduleRetainedDrainRetry(appCtx)
    }
    return removed
  }

  internal fun removeQueuedWorkoutRecovery(
    context: Context,
    sessionId: String,
    serverId: String? = null,
    expectedEpoch: Long? = null
  ): Boolean {
    val cleanSessionId = sessionId.trim()
    if (cleanSessionId.isEmpty()) return false
    val appCtx = context.applicationContext
    var scheduleRetryForDeferred = false
    val removed = synchronized(inboundLock) {
      val curEpoch = deferredOwnerEpoch.get()
      if (expectedEpoch != null && curEpoch != expectedEpoch) return@synchronized false
      var removedFromPending = false
      val file = inboundQueueFile(appCtx)
      if (file.exists()) {
        val retained = JSONArray()
        var removedAny = false
        var readOk = true
        try {
          val arr = JSONArray(file.readText(Charsets.UTF_8))
          for (i in 0 until arr.length()) {
            val raw = arr.optString(i, "")
            if (raw.isEmpty()) continue
            val matches = try {
              val obj = JSONObject(raw)
              obj.optString("type", "").trim() == "workoutStartRequested" &&
                obj.optString("sessionId", "").trim() == cleanSessionId &&
                (serverId == null || obj.optString("serverId", "").trim() == serverId)
            } catch (_: Throwable) {
              false
            }
            if (matches) {
              removedAny = true
            } else {
              retained.put(raw)
            }
          }
        } catch (_: Throwable) {
          readOk = false
        }
        if (readOk && removedAny) {
          removedFromPending = writeInboundQueueAtomicallyLocked(file, retained)
        }
      }
      var removedFromDeferred = false
      if (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists()) {
        val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
        val removedDeferred = deferredLiveMessages.removeAll { item ->
          try {
            val obj = JSONObject(item.json)
            obj.optString("type", "").trim() == "workoutStartRequested" &&
              obj.optString("sessionId", "").trim() == cleanSessionId &&
              (serverId == null || obj.optString("serverId", "").trim() == serverId)
          } catch (_: Throwable) {
            false
          }
        }
        if (removedDeferred) {
          removedFromDeferred = true
          val persisted = loaded && persistDeferredLiveMessagesUnderInboundLock(appCtx, curEpoch)
          if (!persisted) {
            deferredLivePersistDirty = true
            scheduleRetryForDeferred = true
          }
        }
      }
      removedFromPending || removedFromDeferred
    }
    if (scheduleRetryForDeferred) {
      scheduleRetainedDrainRetry(appCtx)
    }
    return removed
  }

  internal fun clearFastStartAndCollectDrainOwners(
    context: Context,
    clientId: String,
    ok: Boolean
  ): Set<String> {
    val ownersToDrain = LinkedHashSet(clearInFlightForegroundFastStart(clientId))
    val removedQueuedFastStart = removeQueuedInboundEvent(context, clientId, type = "fastStart")
    removeQueuedInboundEvent(context, clientId)
    if (removedQueuedFastStart) {
      val activeOwner = activeOwnerId(context)
      if (activeOwner.isNotEmpty()) {
        ownersToDrain.add(activeOwner)
      }
    }
    for (ownerId in ownersToDrain) {
      recordFastStartClientSettled(context, ownerId, clientId, ok = ok)
    }
    return ownersToDrain
  }

  private fun peekQueuedFastEndsForOwnerIfNoQueuedStart(
    context: Context,
    ownerId: String
  ): List<String> {
    if (ownerId.isEmpty()) return emptyList()
    val appCtx = context.applicationContext
    val (queuedStartClientIds, pendingEnds) = synchronized(inboundLock) {
      if (hasInFlightForegroundFastStartLocked(ownerId)) return emptyList()
      val curEpoch = deferredOwnerEpoch.get()
      val startIds = mutableListOf<String>()
      val ends = LinkedHashSet<String>()
      val file = inboundQueueFile(appCtx)
      if (file.exists()) {
        try {
          val arr = JSONArray(file.readText(Charsets.UTF_8))
          for (i in 0 until arr.length()) {
            val raw = arr.optString(i, "")
            if (raw.isEmpty()) continue
            try {
              val obj = JSONObject(raw)
              if (obj.optString("ownerId", "").trim() != ownerId) continue
              when (obj.optString("type", "")) {
                "fastStart" -> startIds.add(obj.optString("clientId", "").trim())
                "fastEnd" -> if (!isHeadlessInFlightLocked(curEpoch, headlessClaimKey(raw))) ends.add(raw)
              }
            } catch (_: Throwable) {}
          }
        } catch (_: Throwable) {}
      }
      if (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists()) {
        ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
      }
      for (item in deferredLiveMessages) {
        try {
          val obj = JSONObject(item.json)
          if (obj.optString("ownerId", "").trim() != ownerId) continue
          when (obj.optString("type", "")) {
            "fastStart" -> startIds.add(obj.optString("clientId", "").trim())
            "fastEnd" -> if (!isHeadlessInFlightLocked(curEpoch, headlessClaimKey(item.json))) ends.add(item.json)
          }
        } catch (_: Throwable) {}
      }
      startIds to ends.toList()
    }
    val hasUnsettledStart = queuedStartClientIds.any { cid ->
      cid.isEmpty() || getSettledFastStartOutcome(context, ownerId, cid) == null
    }
    return if (hasUnsettledStart) emptyList() else pendingEnds
  }

  private fun inboundDedupeKey(obj: JSONObject): Triple<String, String, String>? {
    val type = obj.optString("type", "").trim()
    if (type.isEmpty()) return null
    val clientId = obj.optString("clientId", "").trim()
    val dedupeId = clientId.ifEmpty {
      when (type) {
        "workoutStartRequested" -> obj.optString("sessionId", "").trim()
        "workoutStop" -> {
          val sid = obj.optString("sessionId", "").trim()
          if (sid.isNotEmpty()) "stop:$sid:${obj.optString("finishedAt", "").trim()}" else ""
        }
        "workoutDiscard" -> {
          val sid = obj.optString("sessionId", "").trim()
          val armed = if (obj.has("armedAt") && !obj.isNull("armedAt")) obj.opt("armedAt")?.toString().orEmpty() else ""
          if (sid.isNotEmpty()) "discard:$sid:$armed" else ""
        }
        "workoutEffort" -> {
          val sid = obj.optString("sessionId", "").trim()
          val rating = obj.optInt("rating", 0)
          if (sid.isNotEmpty() && rating > 0) "effort:$sid:$rating" else ""
        }
        else -> ""
      }
    }
    val owner = obj.optString("ownerId", "").trim().ifEmpty {
      obj.optString("serverId", "").trim()
    }
    return if (dedupeId.isNotEmpty()) Triple(type, owner, dedupeId) else null
  }

  private fun isDetachedWorkoutJson(rawJson: String): Boolean {
    return try {
      val obj = JSONObject(rawJson)
      val type = obj.optString("type", "").trim()
      obj.optBoolean("allowDetachedSync", false) && (
        type == "setCompleted" ||
          type == "setUncompleted" ||
          type == "workoutStop" ||
          type == "workoutDiscard" ||
          type == "workoutEffort"
      )
    } catch (_: Throwable) {
      false
    }
  }

  private data class EnqueueInboundResult(
    val persisted: Boolean,
    val spilledSameSession: Boolean = false
  )

  private fun enqueueInboundJsonLocked(
    context: Context,
    rawJson: String,
    expectedEpoch: Long? = null,
    replaceTargetRaw: String? = null
  ): EnqueueInboundResult {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
      return EnqueueInboundResult(persisted = false)
    }
    val file = inboundQueueFile(context)
    val arr = if (file.exists()) {
      try {
        JSONArray(file.readText(Charsets.UTF_8))
      } catch (_: Throwable) {
        // Preserve existing pending.json on transient read/parse failure so we
        // never overwrite unacknowledged detached completions; callers can
        // spill to deferred storage or keep Play Services items pending.
        return EnqueueInboundResult(persisted = false)
      }
    } else {
      JSONArray()
    }
    val incomingKey = try {
      inboundDedupeKey(JSONObject(rawJson))
    } catch (_: Throwable) {
      null
    }
    if (replaceTargetRaw != null && replaceTargetRaw != rawJson) {
      var replaceIdx = -1
      var alreadyHasReplacement = false
      for (i in 0 until arr.length()) {
        val existingRaw = arr.optString(i, "")
        if (existingRaw.isEmpty()) continue
        if (replaceIdx < 0 && existingRaw == replaceTargetRaw) {
          replaceIdx = i
        } else {
          val matchesReplacement = if (incomingKey != null) {
            try {
              inboundDedupeKey(JSONObject(existingRaw)) == incomingKey
            } catch (_: Throwable) {
              false
            }
          } else {
            existingRaw == rawJson
          }
          if (matchesReplacement) {
            alreadyHasReplacement = true
          }
        }
      }
      if (replaceIdx >= 0) {
        val updated = JSONArray()
        for (i in 0 until arr.length()) {
          val existingRaw = arr.optString(i, "")
          if (existingRaw.isEmpty()) continue
          if (i == replaceIdx) {
            if (!alreadyHasReplacement) {
              updated.put(rawJson)
            }
          } else if (existingRaw != replaceTargetRaw) {
            updated.put(existingRaw)
          }
        }
        return EnqueueInboundResult(persisted = writeInboundQueueAtomicallyLocked(file, updated))
      }
    }
    for (i in 0 until arr.length()) {
      val existingRaw = arr.optString(i, "")
      if (existingRaw.isEmpty()) continue
      val matches = if (incomingKey != null) {
        try {
          inboundDedupeKey(JSONObject(existingRaw)) == incomingKey
        } catch (_: Throwable) {
          false
        }
      } else {
        existingRaw == rawJson
      }
      if (matches) {
        return EnqueueInboundResult(persisted = true)
      }
    }
    if (arr.length() >= INBOUND_QUEUE_LIMIT) {
      val mutable = mutableListOf<String>()
      for (i in 0 until arr.length()) {
        val s = arr.optString(i, "")
        if (s.isNotEmpty()) mutable.add(s)
      }
      // Protect unacknowledged detached workout mutations from eviction and
      // never silently drop non-detached mutations when making room: either
      // reject non-detached arrivals so callers spill them to
      // deferred_live_messages.json, or durably spill an evicted non-detached
      // entry to deferred_live_messages.json before removing it from pending.json.
      if (!isDetachedWorkoutJson(rawJson)) {
        return EnqueueInboundResult(persisted = false)
      }
      val curEpoch = expectedEpoch ?: deferredOwnerEpoch.get()
      val appCtx = context.applicationContext
      val incomingBarrierKey = watchSessionBarrierKey(rawJson)
      var spilledSameSession = false
      while (mutable.size >= INBOUND_QUEUE_LIMIT) {
        val evictIdx = mutable.indexOfFirst { !isDetachedWorkoutJson(it) }
        if (evictIdx < 0) {
          return EnqueueInboundResult(persisted = false)
        }
        val evicted = mutable[evictIdx]
        val evictedBarrierKey = watchSessionBarrierKey(evicted)
        val evictedClaimKey = headlessClaimKey(evicted)
        val (spilled, shouldScheduleRetry) = deferLiveMessageUnderInboundLock(
          appCtx = appCtx,
          barrierKey = evictedBarrierKey,
          json = evicted,
          scheduleRetry = !isHeadlessInFlightLocked(curEpoch, evictedClaimKey),
          expectedEpoch = curEpoch,
          requireDurablePersist = true,
          spilledFromPending = true
        )
        if (!spilled) {
          return EnqueueInboundResult(persisted = false)
        }
        if (inFlightHeadlessClaims.containsKey(curEpoch to evictedClaimKey)) {
          inFlightHeadlessClaims[curEpoch to evictedClaimKey] = RouteOutcome.HANDED_OFF_HEADLESS_IN_DEFERRED
        }
        if (incomingBarrierKey != null && evictedBarrierKey == incomingBarrierKey) {
          spilledSameSession = true
          pendingFlushBlockedSessionKeys.add(incomingBarrierKey)
        }
        if (shouldScheduleRetry) {
          scheduleRetainedDrainRetry(appCtx)
        }
        mutable.removeAt(evictIdx)
      }
      mutable.add(rawJson)
      val trimmed = JSONArray()
      for (item in mutable) {
        trimmed.put(item)
      }
      return EnqueueInboundResult(
        persisted = writeInboundQueueAtomicallyLocked(file, trimmed),
        spilledSameSession = spilledSameSession
      )
    }
    arr.put(rawJson)
    return EnqueueInboundResult(persisted = writeInboundQueueAtomicallyLocked(file, arr))
  }

  private fun enqueueInboundJsonWithSpillInfo(
    context: Context,
    rawJson: String,
    expectedEpoch: Long? = null
  ): EnqueueInboundResult {
    return synchronized(inboundLock) {
      enqueueInboundJsonLocked(context, rawJson, expectedEpoch)
    }
  }

  private fun enqueueInboundJson(
    context: Context,
    rawJson: String,
    expectedEpoch: Long? = null
  ): Boolean {
    return enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch).persisted
  }

  private fun containsRawInPendingQueueLocked(context: Context, rawJson: String): Boolean? {
    val file = inboundQueueFile(context)
    if (!file.exists()) return false
    return try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      for (i in 0 until arr.length()) {
        if (arr.optString(i, "") == rawJson) return true
      }
      false
    } catch (_: Throwable) {
      null
    }
  }

  private fun isRawStillInPendingQueueLocked(context: Context, rawJson: String): Boolean {
    return containsRawInPendingQueueLocked(context, rawJson) == true
  }

  private fun isClaimStillInPendingQueueLocked(context: Context, claimKey: String): Boolean {
    val file = inboundQueueFile(context)
    if (!file.exists()) return false
    return try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      for (i in 0 until arr.length()) {
        val raw = arr.optString(i, "")
        if (raw.isNotEmpty() && headlessClaimKey(raw) == claimKey) return true
      }
      false
    } catch (_: Throwable) {
      false
    }
  }

  private fun isHeadlessCapableJson(rawJson: String): Boolean {
    return try {
      when (JSONObject(rawJson).optString("type", "").trim()) {
        "checkIn",
        "waterTapCancel",
        "waterIntake",
        "waterDelete",
        "medicationTaken",
        "workoutStartRequested",
        "fastStart",
        "fastEnd" -> true
        else -> false
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun headlessClaimKey(rawJson: String): String {
    val obj = try {
      JSONObject(rawJson)
    } catch (_: Throwable) {
      return "r:$rawJson"
    }
    val dedupeKey = inboundDedupeKey(obj)
    if (dedupeKey != null) {
      return "k:${dedupeKey.first}|${dedupeKey.second}|${dedupeKey.third}"
    }
    val type = obj.optString("type", "").trim()
    if (type == "workoutStartRequested") {
      val serverId = obj.optString("serverId", "").trim()
      val presetId = obj.optString("presetId", "").trim()
      if (serverId.isNotEmpty() && presetId.isNotEmpty()) {
        return "w:$serverId|$presetId"
      }
    }
    return "r:$rawJson"
  }

  private fun removeExactInboundJson(
    context: Context,
    rawJson: String?,
    expectedEpoch: Long? = null
  ): Boolean {
    if (rawJson.isNullOrEmpty()) return false
    synchronized(inboundLock) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return false
      val file = inboundQueueFile(context)
      if (!file.exists()) return false
      val retained = JSONArray()
      var removed = false
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val entry = arr.optString(i, "")
          if (entry.isEmpty()) continue
          if (!removed && entry == rawJson) {
            removed = true
          } else {
            retained.put(entry)
          }
        }
      } catch (_: Throwable) {
        return false
      }
      if (!removed) return false
      return writeInboundQueueAtomicallyLocked(file, retained)
    }
  }

  private fun removeExactDeferredLiveMessage(
    context: Context,
    rawJson: String?,
    expectedEpoch: Long? = null
  ): Boolean {
    if (rawJson.isNullOrEmpty()) return false
    val appCtx = context.applicationContext
    var scheduleRetry = false
    val removed = synchronized(inboundLock) {
      val curEpoch = deferredOwnerEpoch.get()
      if (expectedEpoch != null && curEpoch != expectedEpoch) return@synchronized false
      if (deferredLiveMessages.isEmpty() && !deferredLiveMessagesFile(appCtx).exists()) {
        return@synchronized false
      }
      val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
      val removedAny = deferredLiveMessages.removeAll { it.json == rawJson }
      if (removedAny) {
        val persisted = loaded && persistDeferredLiveMessagesUnderInboundLock(appCtx, curEpoch)
        if (!persisted) {
          deferredLivePersistDirty = true
          scheduleRetry = true
        }
      }
      removedAny
    }
    if (scheduleRetry) {
      scheduleRetainedDrainRetry(appCtx)
    }
    return removed
  }

  private fun removeHeadlessPersistedInbound(
    context: Context,
    rawJson: String?,
    expectedEpoch: Long?
  ) {
    if (rawJson.isNullOrEmpty()) return
    removeExactInboundJson(context, rawJson, expectedEpoch)
    removeExactDeferredLiveMessage(context, rawJson, expectedEpoch)
  }

  private fun removeCompletedHeadlessInbound(
    context: Context,
    clientId: String,
    type: String,
    ownerId: String,
    rawJson: String?,
    expectedEpoch: Long?
  ) {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
    val removedById = if (clientId.trim().isNotEmpty()) {
      removeQueuedInboundEvent(
        context,
        clientId,
        type = type,
        ownerId = ownerId,
        expectedEpoch = expectedEpoch
      )
    } else {
      false
    }
    if (!removedById && !rawJson.isNullOrEmpty()) {
      removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
    }
  }

  private data class HeadlessLaunchClaim(
    val outcome: RouteOutcome,
    val alreadyInFlight: Boolean
  )

  private fun isHeadlessInFlightLocked(epoch: Long, claimKey: String): Boolean {
    return inFlightHeadlessClaims.containsKey(epoch to claimKey)
  }

  private fun isHeadlessInFlight(epoch: Long, rawJson: String): Boolean {
    val claimKey = headlessClaimKey(rawJson)
    return synchronized(inboundLock) {
      isHeadlessInFlightLocked(epoch, claimKey)
    }
  }

  private fun persistForHeadlessLaunch(
    context: Context,
    rawJson: String?,
    expectedEpoch: Long,
    extraClaimKey: String? = null,
    replaceOriginalRaw: String? = null
  ): HeadlessLaunchClaim? {
    val appCtx = context.applicationContext
    return synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != expectedEpoch) return@synchronized null
      if (rawJson == null) {
        return@synchronized HeadlessLaunchClaim(RouteOutcome.CONSUMED, alreadyInFlight = false)
      }
      if (extraClaimKey != null) {
        val existingExtra = inFlightHeadlessClaims[expectedEpoch to extraClaimKey]
        if (existingExtra != null) {
          return@synchronized HeadlessLaunchClaim(existingExtra, alreadyInFlight = true)
        }
      }
      val claimKey = headlessClaimKey(rawJson)
      val existingOutcome = inFlightHeadlessClaims[expectedEpoch to claimKey]
      if (existingOutcome != null) {
        return@synchronized HeadlessLaunchClaim(existingOutcome, alreadyInFlight = true)
      }
      val targetOriginalRaw = replaceOriginalRaw?.takeIf { it != rawJson }
      val originalInPending = if (targetOriginalRaw != null) {
        containsRawInPendingQueueLocked(appCtx, targetOriginalRaw) ?: return@synchronized null
      } else {
        false
      }
      val originalInDeferred = if (targetOriginalRaw != null && (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists())) {
        val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, expectedEpoch)
        if (!loaded) return@synchronized null
        deferredLiveMessages.any { it.json == targetOriginalRaw }
      } else {
        false
      }
      val outcome = when {
        originalInPending && !originalInDeferred -> {
          // Replace in-place inside pending.json in one atomic rename so
          // original and replacement never coexist on disk; abort launch on failure.
          val replaced = enqueueInboundJsonLocked(
            appCtx,
            rawJson,
            expectedEpoch,
            replaceTargetRaw = targetOriginalRaw
          ).persisted
          if (!replaced) return@synchronized null
          RouteOutcome.QUEUED_IN_PENDING
        }
        originalInDeferred && !originalInPending -> {
          // Replace in-place inside deferred_live_messages.json in one atomic rename.
          val (saved, _) = deferLiveMessageUnderInboundLock(
            appCtx = appCtx,
            barrierKey = null,
            json = rawJson,
            scheduleRetry = false,
            expectedEpoch = expectedEpoch,
            requireDurablePersist = true,
            replaceTargetRaw = targetOriginalRaw
          )
          if (!saved) return@synchronized null
          RouteOutcome.HANDED_OFF_HEADLESS_IN_DEFERRED
        }
        originalInPending && originalInDeferred -> {
          // Remove the duplicate unminted copy from deferred storage FIRST so
          // a crash between writes leaves only the sole unminted pending row
          // (never minted + unminted coexisting), then atomically replace in pending.json.
          val backup = ArrayList(deferredLiveMessages)
          deferredLiveMessages.removeAll { it.json == targetOriginalRaw }
          if (!persistDeferredLiveMessagesUnderInboundLock(appCtx, expectedEpoch)) {
            deferredLiveMessages.clear()
            deferredLiveMessages.addAll(backup)
            return@synchronized null
          }
          val replacedPending = enqueueInboundJsonLocked(
            appCtx,
            rawJson,
            expectedEpoch,
            replaceTargetRaw = targetOriginalRaw
          ).persisted
          if (!replacedPending) return@synchronized null
          RouteOutcome.QUEUED_IN_PENDING
        }
        enqueueInboundJsonLocked(appCtx, rawJson, expectedEpoch).persisted -> {
          RouteOutcome.QUEUED_IN_PENDING
        }
        else -> {
          val (saved, _) = deferLiveMessageUnderInboundLock(
            appCtx = appCtx,
            barrierKey = null,
            json = rawJson,
            scheduleRetry = false,
            expectedEpoch = expectedEpoch,
            requireDurablePersist = true
          )
          if (!saved) return@synchronized null
          RouteOutcome.HANDED_OFF_HEADLESS_IN_DEFERRED
        }
      }
      inFlightHeadlessClaims[expectedEpoch to claimKey] = outcome
      if (extraClaimKey != null) {
        inFlightHeadlessClaims[expectedEpoch to extraClaimKey] = outcome
      }
      HeadlessLaunchClaim(outcome, alreadyInFlight = false)
    }
  }

  private fun finishHeadlessInFlight(
    context: Context,
    epoch: Long,
    rawJson: String?,
    extraClaimKey: String? = null
  ) {
    if (rawJson.isNullOrEmpty()) return
    val appCtx = context.applicationContext
    val claimKey = headlessClaimKey(rawJson)
    var shouldReflushPending = false
    var shouldRetryPendingBackground = false
    var shouldRetryDeferred = false
    var shouldResetPendingBackoff = false
    synchronized(inboundLock) {
      val key = epoch to claimKey
      inFlightHeadlessClaims.remove(key)
      var wasSkippedByForegroundFlush = flushSkippedInFlightClaims.remove(key)
      if (extraClaimKey != null) {
        val extraKey = epoch to extraClaimKey
        inFlightHeadlessClaims.remove(extraKey)
        if (flushSkippedInFlightClaims.remove(extraKey)) {
          wasSkippedByForegroundFlush = true
        }
      }
      if (deferredOwnerEpoch.get() != epoch) {
        return@synchronized
      }
      val stillInPending = isClaimStillInPendingQueueLocked(appCtx, claimKey)
      val stillDeferred = deferredLiveMessages.any { headlessClaimKey(it.json) == claimKey }
      shouldReflushPending = wasSkippedByForegroundFlush && stillInPending
      shouldRetryPendingBackground = stillInPending && !shouldReflushPending
      shouldRetryDeferred = stillDeferred
      shouldResetPendingBackoff = !stillInPending && !stillDeferred && inFlightHeadlessClaims.isEmpty()
    }
    if (shouldReflushPending && activeModule != null && isAppInForeground.get()) {
      flushQueuedInboundEvents(appCtx)
    } else if (shouldReflushPending || shouldRetryPendingBackground) {
      scheduleBackgroundPendingRetry(appCtx, epoch)
    } else if (shouldResetPendingBackoff) {
      resetBackgroundPendingRetryBackoffIfIdle(epoch)
    }
    if (shouldRetryDeferred) {
      scheduleRetainedDrainRetry(appCtx)
    }
  }

  private fun enqueueInboundOrDeferRetry(
    context: Context,
    rawJson: String,
    expectedEpoch: Long?,
    scheduleRetry: Boolean = true
  ): Boolean {
    val appCtx = context.applicationContext
    val epoch = expectedEpoch ?: deferredOwnerEpoch.get()
    if (enqueueInboundJson(appCtx, rawJson, expectedEpoch)) {
      removeExactDeferredLiveMessage(appCtx, rawJson, expectedEpoch)
      if (scheduleRetry && !isDetachedWorkoutJson(rawJson) && isHeadlessCapableJson(rawJson)) {
        val claimKey = headlessClaimKey(rawJson)
        val currentlyInFlight = synchronized(inboundLock) {
          deferredOwnerEpoch.get() != epoch || isHeadlessInFlightLocked(epoch, claimKey)
        }
        // If this operation is currently claimed in flight, finishHeadlessInFlight
        // will schedule the background retry once the claim is released. For
        // newly generated recovery work (distinct claim key), schedule now.
        if (!currentlyInFlight) {
          scheduleBackgroundPendingRetry(appCtx, epoch)
        }
      }
      return true
    }
    if (deferredOwnerEpoch.get() != epoch) return false
    return deferLiveMessage(
      appCtx = appCtx,
      barrierKey = watchSessionBarrierKey(rawJson),
      json = rawJson,
      scheduleRetry = scheduleRetry,
      expectedEpoch = epoch
    )
  }

  private val watchDataItemDrainMutex = Mutex()
  private val inboundFlushMutex = Mutex()
  // Guarded by inboundLock: claims headless operations once per (epoch, dedupe
  // identity) so concurrent deliveries never launch duplicate jobs and flush /
  // drain wait until completion or retryable failure.
  private val inFlightHeadlessClaims = HashMap<Pair<Long, String>, RouteOutcome>()
  private val flushSkippedInFlightClaims = HashSet<Pair<Long, String>>()
  private val pendingFlushBlockedSessionKeys = HashSet<String>()
  private val pendingFlushWokenForHeldKeys = HashSet<String>()
  private val pendingRetryLock = Any()
  private var pendingRetryJob: Job? = null
  private var pendingRetryAttempt = 0
  private var pendingRetryEpoch = -1L
  private var pendingRetryRescheduleRequested = false
  private val retainedBlockedSessionKeys = ConcurrentHashMap.newKeySet<String>()
  private val retainedBlockedSessionEarliestOrder = ConcurrentHashMap<String, LiveMessageOrder>()
  private val retainedBaselineScanned = AtomicBoolean(false)
  private val retainedScanFailedPending = AtomicBoolean(false)
  private val completedRetainedScanEpoch = AtomicLong(0L)
  private var scanOrderingStateLoaded = false
  private val deferredLiveLoaded = AtomicBoolean(false)
  private val deferredOwnerEpoch = AtomicLong(0L)
  // Guarded by inboundLock and persisted in SharedPreferences: tracks any
  // deferred_live_messages.json owner-filtered purge whose read or write
  // failed transiently so the file is preserved and filtered before any replay
  // even across process restarts. Non-null "" drops all prior entries;
  // non-empty retains only that owner.
  private var pendingDiskPurgeLoaded = false
  private var pendingDiskPurgeRetainOwner: String? = null
  private val hasUnadmittedRetainedItems = AtomicBoolean(false)
  private val retainedDrainRetryLock = Any()
  private var retainedDrainRetryJob: Job? = null
  private var retainedDrainRetryAttempt = 0
  private var retainedDrainRetryRescheduleRequested = false
  private var retainedDrainRetryRequestSeq = 0L
  private val coalescedDrainLock = Any()
  private var coalescedDrainJob: Job? = null
  private var coalescedDrainRequested = false
  private val deferredLiveArrivalCounter = AtomicLong(0L)
  // Guarded by inboundLock so live messages can persist immediately without
  // waiting for in-flight Play Services scans under watchDataItemDrainMutex.
  private var deferredLivePersistDirty = false
  // Live MessageClient events deferred while an earlier DataItem for the same
  // (owner, session) failed admission, Play Services could not be scanned, or
  // live admission was rejected; guarded by inboundLock, durably persisted to
  // deferred_live_messages.json, merged with Play Services DataItems inside
  // drainRetainedWatchDataItemsLocked, and never evicted while unadmitted.
  private val deferredLiveMessages = mutableListOf<DeferredLiveWatchItem>()
  // Bounded transfer-identity caches:
  // - admittedDataItemIdentities (guarded by watchDataItemDrainMutex) prevents
  //   re-dispatching a DataItem that a scan already admitted while a callback
  //   copy waited on the mutex or while Play Services deletion is retried.
  // - pendingDataItemDeletions / inFlightDeleteUris (guarded by pendingDeleteLock)
  //   track admitted DataItems verified and deleted asynchronously outside
  //   watchDataItemDrainMutex so slow deletes cannot stall new admission or
  //   remove a newer item written to a reused URI.
  // - dataItemFirstSeenScanEpoch (guarded by watchDataItemDrainMutex, persisted
  //   in SharedPreferences) records the completed-scan epoch in which each
  //   retained DataItem was first seen so unclocked legacy ordering stays
  //   consistent across restarts.
  private val admittedDataItemIdentities = LinkedHashMap<String, Unit>()
  private val pendingDeleteLock = Any()
  private val pendingDataItemDeletions = LinkedHashMap<String, Uri>()
  private val inFlightDeleteUris = HashSet<Uri>()
  private var pendingDeletionWorkerJob: Job? = null
  private var pendingDeletionRetryAttempt = 0
  private var pendingDeletionWaitingBackoff = false
  private var pendingDeletionWakeRequested = false
  private val dataItemFirstSeenScanEpoch = LinkedHashMap<String, Long>()

  private sealed class WatchIngressItem {
    abstract val appCtx: Context
    abstract val startEpoch: Long

    data class LiveMessage(
      override val appCtx: Context,
      val json: String,
      override val startEpoch: Long,
      val barrierKey: String?,
      val producerNodeId: String = "",
      val directSyncNoticePersisted: Boolean = false
    ) : WatchIngressItem()

    data class DataItemsBatch(
      override val appCtx: Context,
      val sortedItems: List<RetainedWatchItem>,
      override val startEpoch: Long
    ) : WatchIngressItem()
  }

  private val watchIngressChannel = Channel<WatchIngressItem>(Channel.UNLIMITED)
  private val watchIngressStarted = AtomicBoolean(false)

  internal fun currentDeferredOwnerEpoch(): Long = deferredOwnerEpoch.get()

  private fun addRetainedBlockedSessionKeyIfEpochCurrent(
    key: String,
    expectedEpoch: Long,
    order: LiveMessageOrder? = null
  ) {
    synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() == expectedEpoch) {
        retainedBlockedSessionKeys.add(key)
        if (order != null) {
          val existing = retainedBlockedSessionEarliestOrder[key]
          if (existing == null) {
            retainedBlockedSessionEarliestOrder[key] = order
          } else if (!order.hasWatchClock || !existing.hasWatchClock) {
            retainedBlockedSessionEarliestOrder[key] = LiveMessageOrder(
              ts = 0L,
              seq = 0L,
              isTerminal = minOf(order.isTerminal, existing.isTerminal),
              hasWatchClock = false
            )
          } else if (
            isDeferredPredecessorOfPending(
              order,
              deferredSpilledFromPending = false,
              pendingOrder = existing,
              sessionAllClocked = true
            )
          ) {
            retainedBlockedSessionEarliestOrder[key] = order
          }
        }
      }
    }
  }

  private fun hasPendingHeadlessWorkForActiveOwner(appCtx: Context): Boolean {
    val activeOwner = activeOwnerId(appCtx)
    if (activeOwner.isEmpty()) return false
    return synchronized(inboundLock) {
      val file = inboundQueueFile(appCtx)
      if (!file.exists()) return@synchronized false
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val raw = arr.optString(i, "")
          if (raw.isEmpty() || isDetachedWorkoutJson(raw) || !isHeadlessCapableJson(raw)) continue
          val rowOwner = try {
            val obj = JSONObject(raw)
            when (obj.optString("type", "").trim()) {
              "workoutStartRequested" -> obj.optString("serverId", "").trim()
              else -> obj.optString("ownerId", "").trim()
            }
          } catch (_: Throwable) {
            ""
          }
          if (rowOwner == activeOwner) return@synchronized true
        }
        false
      } catch (_: Throwable) {
        false
      }
    }
  }

  private fun ensureWatchIngressStarted(appCtx: Context) {
    if (!watchIngressStarted.compareAndSet(false, true)) return
    scope.launch(Dispatchers.IO) {
      val startupEpoch = deferredOwnerEpoch.get()
      if (hasPendingHeadlessWorkForActiveOwner(appCtx)) {
        scheduleBackgroundPendingRetry(appCtx, startupEpoch)
      }
      val hasDeferredFile = synchronized(inboundLock) {
        deferredLiveMessagesFile(appCtx).exists() ||
          readPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx) != null
      }
      if (hasDeferredFile && deferredOwnerEpoch.get() == startupEpoch) {
        requestCoalescedRetainedDrain(appCtx)
      }
    }
    scope.launch(Dispatchers.IO) {
      for (item in watchIngressChannel) {
        if (deferredOwnerEpoch.get() != item.startEpoch) continue
        when (item) {
          is WatchIngressItem.LiveMessage -> {
            if (item.barrierKey != null) {
              deferLiveMessage(
                appCtx = item.appCtx,
                barrierKey = item.barrierKey,
                json = item.json,
                scheduleRetry = false,
                expectedEpoch = item.startEpoch,
                producerNodeId = item.producerNodeId
              )
              if (deferredOwnerEpoch.get() == item.startEpoch) {
                requestCoalescedRetainedDrain(item.appCtx)
              }
              continue
            }
            val admitted = try {
              handleIncomingJson(
                context = item.appCtx,
                json = item.json,
                expectedEpoch = item.startEpoch,
                producerNodeId = item.producerNodeId,
                skipDirectSyncNoticePersist = item.directSyncNoticePersisted
              )
            } catch (e: Throwable) {
              Log.w(TAG, "Failed handling live watch message: ${e.message}")
              true
            }
            if (!admitted && deferredOwnerEpoch.get() == item.startEpoch) {
              deferLiveMessage(
                appCtx = item.appCtx,
                barrierKey = null,
                json = item.json,
                scheduleRetry = true,
                expectedEpoch = item.startEpoch,
                producerNodeId = item.producerNodeId
              )
            }
          }
          is WatchIngressItem.DataItemsBatch -> {
            // Acquire or enqueue on watchDataItemDrainMutex synchronously in
            // FIFO receive order before advancing to the next ingress item,
            // then switch to Dispatchers.IO so subsequent live messages can
            // persist under inboundLock without waiting for a slow scan.
            scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
              watchDataItemDrainMutex.withLock {
                withContext(Dispatchers.IO) {
                  processIncomingWatchDataItemsLocked(item.appCtx, item.sortedItems, item.startEpoch)
                }
              }
            }
          }
        }
      }
    }
  }

  private fun requestCoalescedRetainedDrain(appCtx: Context) {
    synchronized(coalescedDrainLock) {
      coalescedDrainRequested = true
      if (coalescedDrainJob?.isActive == true) return
      coalescedDrainJob = scope.launch(Dispatchers.IO) {
        val selfJob = coroutineContext[Job]
        try {
          while (true) {
            val shouldRun = synchronized(coalescedDrainLock) {
              if (!coalescedDrainRequested) {
                false
              } else {
                coalescedDrainRequested = false
                true
              }
            }
            if (!shouldRun) break
            var backoffRetryNeeded = false
            watchDataItemDrainMutex.withLock {
              val epochBefore = deferredOwnerEpoch.get()
              val seen = drainRetainedWatchDataItemsLocked(appCtx)
              if (seen == null) {
                val epochChanged = deferredOwnerEpoch.get() != epochBefore
                if (epochChanged) {
                  if (hasPendingRetainedWorkLocked(appCtx)) {
                    synchronized(coalescedDrainLock) {
                      coalescedDrainRequested = true
                    }
                  }
                } else {
                  backoffRetryNeeded = hasPendingRetainedWorkLocked(appCtx)
                }
              }
            }
            if (backoffRetryNeeded) {
              scheduleRetainedDrainRetry(appCtx)
              synchronized(coalescedDrainLock) {
                coalescedDrainRequested = false
              }
              break
            }
          }
        } finally {
          synchronized(coalescedDrainLock) {
            if (coalescedDrainJob === selfJob) {
              coalescedDrainJob = null
              if (coalescedDrainRequested) {
                requestCoalescedRetainedDrain(appCtx)
              }
            }
          }
        }
      }
    }
  }

  private fun dataItemTransferIdentity(uri: Uri, json: String): String {
    return try {
      val digest = MessageDigest.getInstance("SHA-256")
        .digest(json.toByteArray(Charsets.UTF_8))
      val hex = digest.joinToString("") { "%02x".format(it) }
      "${uri}\n$hex"
    } catch (_: Throwable) {
      "${uri}\n$json"
    }
  }

  private fun <V> putBoundedLocked(map: LinkedHashMap<String, V>, key: String, value: V, maxSize: Int = 512) {
    map.remove(key)
    map[key] = value
    while (map.size > maxSize) {
      val oldest = map.keys.iterator().next()
      map.remove(oldest)
    }
  }

  private fun enqueuePendingDataItemDeletion(appCtx: Context, identity: String, uri: Uri) {
    synchronized(pendingDeleteLock) {
      val isNew = !pendingDataItemDeletions.containsKey(identity)
      if (isNew) {
        putBoundedLocked(pendingDataItemDeletions, identity, uri)
        pendingDeletionWakeRequested = true
        if (pendingDeletionWaitingBackoff) {
          pendingDeletionWaitingBackoff = false
          pendingDeletionWorkerJob?.cancel()
          pendingDeletionWorkerJob = null
        }
      }
      if (pendingDeletionWorkerJob?.isActive != true) {
        launchPendingDataItemDeletionWorkerLocked(appCtx, delayMs = 0L)
      }
    }
  }

  private fun kickPendingDataItemDeletionCleanup(appCtx: Context) {
    synchronized(pendingDeleteLock) {
      if (pendingDataItemDeletions.isEmpty()) return
      if (pendingDeletionWaitingBackoff) {
        pendingDeletionWaitingBackoff = false
        pendingDeletionWorkerJob?.cancel()
        pendingDeletionWorkerJob = null
      }
      if (pendingDeletionWorkerJob?.isActive != true) {
        launchPendingDataItemDeletionWorkerLocked(appCtx, delayMs = 0L)
      }
    }
  }

  /**
   * Returns the current transfer identity stored at [uri] in Play Services,
   * `""` when no item exists at [uri], or `null` if the query failed or timed
   * out. Used before deleting an admitted URI so delayed deletes never remove a
   * newer item written to the same path.
   */
  private suspend fun inspectDataItemIdentityWithTimeout(
    dataClient: DataClient,
    uri: Uri,
    timeoutMs: Long
  ): String? {
    val task = dataClient.getDataItems(uri, DataClient.FILTER_LITERAL)
    return withTimeoutOrNull(timeoutMs) {
      suspendCancellableCoroutine<String?> { cont ->
        task.addOnCompleteListener(Dispatchers.IO.asExecutor()) { completed ->
          if (!completed.isSuccessful) {
            noteWearableApiUnavailable(completed.exception)
            if (cont.isActive) cont.resumeWith(Result.success(null))
            return@addOnCompleteListener
          }
          val buffer = completed.result
          if (buffer == null) {
            if (cont.isActive) cont.resumeWith(Result.success(""))
            return@addOnCompleteListener
          }
          var foundIdentity: String? = ""
          try {
            if (cont.isActive) {
              for (item in buffer) {
                val json = DataMapItem.fromDataItem(item).dataMap.getString("json") ?: continue
                foundIdentity = dataItemTransferIdentity(item.uri, json)
                break
              }
            }
          } catch (_: Throwable) {
            foundIdentity = null
          } finally {
            buffer.release()
          }
          if (cont.isActive) {
            cont.resumeWith(Result.success(foundIdentity))
          }
        }
      }
    }
  }

  private fun launchPendingDataItemDeletionWorkerLocked(appCtx: Context, delayMs: Long) {
    val backoffDelaysMs = longArrayOf(2_000L, 4_000L, 8_000L, 15_000L, 30_000L)
    pendingDeletionWaitingBackoff = delayMs > 0L
    pendingDeletionWorkerJob = scope.launch(Dispatchers.IO) {
      val selfJob = coroutineContext[Job]
      try {
        if (delayMs > 0L) {
          delay(delayMs)
          synchronized(pendingDeleteLock) {
            if (pendingDeletionWorkerJob !== selfJob) return@launch
            pendingDeletionWaitingBackoff = false
          }
        }
        val dataClient = Wearable.getDataClient(appCtx)
        while (true) {
          val snapshot = synchronized(pendingDeleteLock) {
            pendingDeletionWakeRequested = false
            pendingDataItemDeletions.entries.map { it.key to it.value }
          }
          if (snapshot.isEmpty()) break
          val passDeadlineMs = SystemClock.elapsedRealtime() + DATA_ITEM_DELETE_PASS_BUDGET_MS
          var anyFailed = false
          var anyBudgetExhausted = false
          var triggerRedrainForOverwrittenUri = false
          for ((identity, uri) in snapshot) {
            val remainingMs = passDeadlineMs - SystemClock.elapsedRealtime()
            if (remainingMs <= 0L) {
              anyBudgetExhausted = true
              break
            }
            val alreadyInFlight = synchronized(pendingDeleteLock) {
              inFlightDeleteUris.contains(uri)
            }
            if (alreadyInFlight) {
              anyFailed = true
              continue
            }
            val inspectTimeoutMs = remainingMs.coerceAtMost(DATA_ITEM_DELETE_ITEM_TIMEOUT_MS)
            val currentIdentity = try {
              inspectDataItemIdentityWithTimeout(dataClient, uri, inspectTimeoutMs)
            } catch (_: Throwable) {
              null
            }
            if (currentIdentity == null) {
              synchronized(pendingDeleteLock) {
                if (pendingDataItemDeletions.containsKey(identity)) {
                  putBoundedLocked(pendingDataItemDeletions, identity, uri)
                }
              }
              anyFailed = true
              continue
            }
            if (currentIdentity.isEmpty()) {
              synchronized(pendingDeleteLock) {
                pendingDataItemDeletions.remove(identity)
              }
              continue
            }
            if (currentIdentity != identity) {
              // A newer payload already replaced this URI; drop the stale
              // deletion without deleting the newer item and trigger a drain so
              // the newer payload is admitted.
              synchronized(pendingDeleteLock) {
                pendingDataItemDeletions.remove(identity)
              }
              triggerRedrainForOverwrittenUri = true
              continue
            }
            val remainingAfterInspectMs = passDeadlineMs - SystemClock.elapsedRealtime()
            if (remainingAfterInspectMs <= 0L) {
              anyBudgetExhausted = true
              break
            }
            val deleteTimeoutMs = remainingAfterInspectMs.coerceAtMost(DATA_ITEM_DELETE_ITEM_TIMEOUT_MS)
            val reserved = synchronized(pendingDeleteLock) {
              if (inFlightDeleteUris.contains(uri)) {
                false
              } else {
                inFlightDeleteUris.add(uri)
                true
              }
            }
            if (!reserved) {
              anyFailed = true
              continue
            }
            val deleteTask = try {
              dataClient.deleteDataItems(uri, DataClient.FILTER_LITERAL)
            } catch (_: Throwable) {
              synchronized(pendingDeleteLock) {
                inFlightDeleteUris.remove(uri)
              }
              null
            }
            val deleted = if (deleteTask != null) {
              deleteTask.addOnCompleteListener(Dispatchers.IO.asExecutor()) { completed ->
                synchronized(pendingDeleteLock) {
                  inFlightDeleteUris.remove(uri)
                  if (completed.isSuccessful) {
                    pendingDataItemDeletions.remove(identity)
                  }
                }
              }
              try {
                withTimeoutOrNull(deleteTimeoutMs) {
                  deleteTask.await()
                } != null
              } catch (ce: CancellationException) {
                throw ce
              } catch (_: Throwable) {
                false
              }
            } else {
              false
            }
            if (deleted) {
              synchronized(pendingDeleteLock) {
                pendingDataItemDeletions.remove(identity)
              }
            } else {
              synchronized(pendingDeleteLock) {
                // Rotate failed deletions to the tail so healthy newer entries
                // are not starved behind stuck Play Services URIs.
                if (pendingDataItemDeletions.containsKey(identity)) {
                  putBoundedLocked(pendingDataItemDeletions, identity, uri)
                }
              }
              anyFailed = true
            }
          }
          if (triggerRedrainForOverwrittenUri) {
            requestCoalescedRetainedDrain(appCtx)
          }
          val shouldContinueImmediately = synchronized(pendingDeleteLock) {
            pendingDataItemDeletions.isNotEmpty() &&
              pendingDeletionWakeRequested &&
              !anyFailed &&
              !anyBudgetExhausted
          }
          if (!shouldContinueImmediately) break
        }
      } finally {
        synchronized(pendingDeleteLock) {
          if (pendingDeletionWorkerJob === selfJob) {
            pendingDeletionWorkerJob = null
            pendingDeletionWaitingBackoff = false
            if (pendingDataItemDeletions.isEmpty()) {
              pendingDeletionRetryAttempt = 0
            } else if (pendingDeletionWakeRequested) {
              pendingDeletionWakeRequested = false
              launchPendingDataItemDeletionWorkerLocked(appCtx, delayMs = 0L)
            } else {
              val idx = pendingDeletionRetryAttempt.coerceIn(0, backoffDelaysMs.lastIndex)
              val nextDelay = backoffDelaysMs[idx]
              pendingDeletionRetryAttempt =
                (pendingDeletionRetryAttempt + 1).coerceAtMost(backoffDelaysMs.size)
              launchPendingDataItemDeletionWorkerLocked(appCtx, delayMs = nextDelay)
            }
          }
        }
      }
    }
  }

  /**
   * Admits a Play Services DataItem once per `(uri, payloadHash)` transfer
   * identity and schedules asynchronous deletion outside
   * [watchDataItemDrainMutex] so stalled deletes never block new admission
   * while [admittedDataItemIdentities] prevents payload redispatch.
   */
  private fun admitOrDeleteDataItemLocked(
    appCtx: Context,
    uri: Uri,
    json: String,
    expectedEpoch: Long? = null,
    watchAccountGen: Long = 0L,
    producerNodeId: String = uri.host.orEmpty()
  ): Boolean {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
      return false
    }
    val identity = dataItemTransferIdentity(uri, json)
    if (admittedDataItemIdentities.containsKey(identity)) {
      enqueuePendingDataItemDeletion(appCtx, identity, uri)
      return true
    }
    if (
      handleIncomingJson(
        appCtx,
        json,
        expectedEpoch,
        watchAccountGen = watchAccountGen,
        producerNodeId = producerNodeId
      )
    ) {
      putBoundedLocked(admittedDataItemIdentities, identity, Unit)
      enqueuePendingDataItemDeletion(appCtx, identity, uri)
      return true
    }
    return false
  }

  /**
   * Retries any pending on-disk owner-filtered purge and loads
   * `deferred_live_messages.json` once into memory. Must be called while
   * holding [inboundLock]. Returns `true` when loaded and clean for
   * [expectedEpoch], or `false` if a pending disk purge/read failed or the
   * owner epoch changed—never overwriting unreadable saved events.
   */
  private fun ensureDeferredLiveMessagesLoadedUnderInboundLock(
    appCtx: Context,
    expectedEpoch: Long
  ): Boolean {
    if (deferredOwnerEpoch.get() != expectedEpoch) return false
    val diskFilter = readPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx)
    if (diskFilter != null) {
      if (!purgeDeferredLiveFileLocked(appCtx, diskFilter)) {
        return false
      }
      if (!setPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx, null)) {
        return false
      }
    }
    if (deferredLiveLoaded.get()) {
      return true
    }
    val file = deferredLiveMessagesFile(appCtx)
    if (!file.exists()) {
      deferredLiveLoaded.set(true)
      return true
    }
    val loaded = mutableListOf<DeferredLiveWatchItem>()
    var droppedRetired = false
    var upgradedAuthGen = false
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val minValidGen = prefs.getLong(DEFERRED_MIN_VALID_GEN_KEY, 0L)
    val switchGen = prefs.getLong(DEFERRED_SWITCH_GEN_KEY, 0L)
    val switchRetain = prefs.getString(DEFERRED_SWITCH_RETAIN_OWNER_KEY, "") ?: ""
    try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      var maxArrival = deferredLiveArrivalCounter.get()
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val barrierKey = obj.optString("barrierKey", "").trim().ifEmpty { null }
        val json = obj.optString("json", "")
        if (json.isEmpty()) continue
        val rawAuthGen = obj.optLong("authGen", 0L)
        if (minValidGen > 0L && rawAuthGen < minValidGen) {
          droppedRetired = true
          continue
        }
        val effectiveAuthGen = if (switchGen > 0L && rawAuthGen < switchGen) {
          val ownerPart = deferredLiveOwnerPart(barrierKey, json)
          if (switchRetain.isEmpty() || ownerPart.isEmpty() || ownerPart != switchRetain) {
            droppedRetired = true
            continue
          }
          val upgraded = maxOf(rawAuthGen, switchGen)
          if (upgraded != rawAuthGen) upgradedAuthGen = true
          upgraded
        } else {
          rawAuthGen
        }
        val ts = obj.optLong("ts", 0L)
        val seq = obj.optLong("seq", 0L)
        val isTerminal = obj.optInt("isTerminal", 0)
        val arrival = obj.optLong("arrivalOrder", 0L)
        val hasWatchClock = obj.optBoolean("hasWatchClock", false)
        val firstScanEpoch = obj.optLong("firstScanEpoch", 0L).coerceAtLeast(0L)
        val spilledFromPending = obj.optBoolean("spilledFromPending", false)
        val producerNodeId = obj.optString("producerNodeId", "").trim()
        if (arrival > maxArrival) maxArrival = arrival
        loaded.add(
          DeferredLiveWatchItem(
            barrierKey = barrierKey,
            json = json,
            ts = ts,
            seq = seq,
            isTerminal = isTerminal,
            arrivalOrder = arrival,
            hasWatchClock = hasWatchClock,
            firstScanEpoch = firstScanEpoch,
            authGen = effectiveAuthGen,
            spilledFromPending = spilledFromPending,
            producerNodeId = producerNodeId
          )
        )
      }
      if (maxArrival > deferredLiveArrivalCounter.get()) {
        deferredLiveArrivalCounter.set(maxArrival)
      }
    } catch (_: Throwable) {
      return false
    }
    if (loaded.isNotEmpty()) {
      val merged = mutableListOf<DeferredLiveWatchItem>()
      for (item in loaded) {
        if (deferredLiveMessages.none { it.barrierKey == item.barrierKey && it.json == item.json }) {
          merged.add(item)
        }
        item.barrierKey?.let { retainedBlockedSessionKeys.add(it) }
      }
      if (merged.isNotEmpty()) {
        deferredLiveMessages.addAll(0, merged)
      }
    }
    if (droppedRetired || upgradedAuthGen) {
      deferredLivePersistDirty = true
    }
    deferredLiveLoaded.set(true)
    return true
  }

  /**
   * Persists [deferredLiveMessages] to `deferred_live_messages.json`. Must be
   * called while holding [inboundLock].
   */
  private fun persistDeferredLiveMessagesUnderInboundLock(
    appCtx: Context,
    expectedEpoch: Long
  ): Boolean {
    if (deferredOwnerEpoch.get() != expectedEpoch) {
      return false
    }
    if (!deferredLiveLoaded.get() || readPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx) != null) {
      deferredLivePersistDirty = true
      return false
    }
    val file = deferredLiveMessagesFile(appCtx)
    val ok = if (deferredLiveMessages.isEmpty()) {
      if (file.exists()) file.delete() else true
    } else {
      val arr = JSONArray()
      for (item in deferredLiveMessages) {
        arr.put(
          JSONObject().apply {
            put("barrierKey", item.barrierKey ?: "")
            put("json", item.json)
            put("ts", item.ts)
            put("seq", item.seq)
            put("isTerminal", item.isTerminal)
            put("arrivalOrder", item.arrivalOrder)
            put("hasWatchClock", item.hasWatchClock)
            put("firstScanEpoch", item.firstScanEpoch)
            put("authGen", item.authGen)
            if (item.spilledFromPending) put("spilledFromPending", true)
            if (item.producerNodeId.isNotEmpty()) put("producerNodeId", item.producerNodeId)
          }
        )
      }
      writeInboundQueueAtomicallyLocked(file, arr)
    }
    deferredLivePersistDirty = !ok
    return ok
  }

  private fun ensureScanOrderingStateLoadedLocked(appCtx: Context) {
    if (scanOrderingStateLoaded) return
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val savedCompletedEpoch = prefs.getLong(COMPLETED_RETAINED_SCAN_EPOCH_KEY, 0L)
    if (savedCompletedEpoch > completedRetainedScanEpoch.get()) {
      completedRetainedScanEpoch.set(savedCompletedEpoch)
    }
    val rawMap = prefs.getString(DATA_ITEM_FIRST_SEEN_EPOCHS_KEY, null)
    if (!rawMap.isNullOrBlank()) {
      try {
        val obj = JSONObject(rawMap)
        val keys = obj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          val epoch = obj.optLong(k, 0L)
          if (epoch > 0L) {
            putBoundedLocked(dataItemFirstSeenScanEpoch, k, epoch)
          }
        }
      } catch (_: Throwable) {}
    }
    scanOrderingStateLoaded = true
  }

  private fun persistScanOrderingStateLocked(
    appCtx: Context,
    completedEpoch: Long,
    activeIdentities: Set<String>
  ) {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val editor = prefs.edit().putLong(COMPLETED_RETAINED_SCAN_EPOCH_KEY, completedEpoch)
    if (activeIdentities.isEmpty()) {
      editor.remove(DATA_ITEM_FIRST_SEEN_EPOCHS_KEY)
    } else {
      val obj = JSONObject()
      for (id in activeIdentities) {
        val epoch = dataItemFirstSeenScanEpoch[id]
        if (epoch != null && epoch > 0L) {
          obj.put(id, epoch)
        }
      }
      if (obj.length() == 0) {
        editor.remove(DATA_ITEM_FIRST_SEEN_EPOCHS_KEY)
      } else {
        editor.putString(DATA_ITEM_FIRST_SEEN_EPOCHS_KEY, obj.toString())
      }
    }
    try {
      editor.commit()
    } catch (_: Throwable) {}
  }

  internal data class RetainedWatchItem(
    val uri: Uri,
    val json: String,
    val ts: Long,
    val seq: Long,
    val isTerminal: Int,
    val watchAccountGen: Long = 0L,
    val producerNodeId: String = ""
  )

  private data class DeferredLiveWatchItem(
    val barrierKey: String?,
    val json: String,
    val ts: Long,
    val seq: Long,
    val isTerminal: Int,
    val arrivalOrder: Long,
    val hasWatchClock: Boolean,
    val firstScanEpoch: Long = 0L,
    val authGen: Long = 0L,
    val spilledFromPending: Boolean = false,
    val producerNodeId: String = ""
  )

  private data class LiveMessageOrder(
    val ts: Long,
    val seq: Long,
    val isTerminal: Int,
    val hasWatchClock: Boolean
  )

  private data class PendingWorkoutEntry(
    val json: String,
    val dedupeKey: Triple<String, String, String>?,
    val order: LiveMessageOrder
  )

  private fun compareClockedWorkoutOrder(a: LiveMessageOrder, b: LiveMessageOrder): Int {
    if (a.ts != b.ts) return a.ts.compareTo(b.ts)
    if (a.seq != b.seq) return a.seq.compareTo(b.seq)
    return a.isTerminal.compareTo(b.isTerminal)
  }

  /**
   * Anti-symmetric cross-queue predecessor relation between an unadmitted
   * deferred/retained workout item and a row in `pending.json`. Uses the same
   * session-wide [sessionAllClocked] rule as [orderDrainCandidates] so mixed
   * clocked/unclocked sessions never disagree across queues or deadlock.
   */
  private fun isDeferredPredecessorOfPending(
    deferredOrder: LiveMessageOrder,
    deferredSpilledFromPending: Boolean,
    pendingOrder: LiveMessageOrder,
    sessionAllClocked: Boolean
  ): Boolean {
    if (sessionAllClocked && deferredOrder.hasWatchClock && pendingOrder.hasWatchClock) {
      val cmp = compareClockedWorkoutOrder(deferredOrder, pendingOrder)
      return if (cmp == 0) deferredSpilledFromPending else cmp < 0
    }
    if (deferredOrder.isTerminal != pendingOrder.isTerminal) {
      return deferredOrder.isTerminal < pendingOrder.isTerminal
    }
    return deferredSpilledFromPending
  }

  private fun isPendingPredecessorOfDeferred(
    pendingOrder: LiveMessageOrder,
    deferredOrder: LiveMessageOrder,
    deferredSpilledFromPending: Boolean,
    sessionAllClocked: Boolean
  ): Boolean {
    return !isDeferredPredecessorOfPending(
      deferredOrder,
      deferredSpilledFromPending,
      pendingOrder,
      sessionAllClocked
    )
  }

  private fun readPendingWorkoutEntriesByBarrierLocked(
    appCtx: Context
  ): Pair<Boolean, Map<String, List<PendingWorkoutEntry>>> {
    val file = inboundQueueFile(appCtx)
    if (!file.exists()) return true to emptyMap()
    val byBarrier = HashMap<String, MutableList<PendingWorkoutEntry>>()
    return try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      for (i in 0 until arr.length()) {
        val raw = arr.optString(i, "")
        if (raw.isEmpty()) continue
        val key = watchSessionBarrierKey(raw) ?: continue
        val dedupe = try {
          inboundDedupeKey(JSONObject(raw))
        } catch (_: Throwable) {
          null
        }
        byBarrier.getOrPut(key) { mutableListOf() }.add(
          PendingWorkoutEntry(
            json = raw,
            dedupeKey = dedupe,
            order = parseLiveMessageOrder(raw)
          )
        )
      }
      true to byBarrier
    } catch (_: Throwable) {
      false to emptyMap()
    }
  }

  private fun hasEarlierPendingWorkoutEntry(
    entries: List<PendingWorkoutEntry>?,
    candidateJson: String,
    candidateOrder: LiveMessageOrder,
    candidateSpilledFromPending: Boolean,
    sessionAllClocked: Boolean
  ): Boolean {
    if (entries.isNullOrEmpty()) return false
    val candidateDedupe = try {
      inboundDedupeKey(JSONObject(candidateJson))
    } catch (_: Throwable) {
      null
    }
    return entries.any { entry ->
      val sameEvent = entry.json == candidateJson ||
        (candidateDedupe != null && entry.dedupeKey == candidateDedupe)
      !sameEvent && isPendingPredecessorOfDeferred(
        entry.order,
        candidateOrder,
        candidateSpilledFromPending,
        sessionAllClocked
      )
    }
  }

  private data class DrainCandidate(
    val uri: Uri?,
    val deferred: DeferredLiveWatchItem?,
    val barrierKey: String?,
    val json: String,
    val ts: Long,
    val seq: Long,
    val isTerminal: Int,
    val hasWatchClock: Boolean,
    val causalScanEpoch: Long,
    val sourceRank: Int,
    val arrivalOrder: Long,
    val watchAccountGen: Long = 0L,
    val producerNodeId: String = ""
  )

  private fun parseLiveMessageOrder(rawJson: String): LiveMessageOrder {
    return try {
      val obj = JSONObject(rawJson)
      val type = obj.optString("type", "").trim()
      val isTerminal = if (type == "workoutStop" || type == "workoutDiscard") 1 else 0
      val watchTs = obj.optLong("watchTs", 0L).takeIf { it > 0L }
      val watchSeq = obj.optLong("watchSeq", 0L).takeIf { it > 0L } ?: 0L
      if (watchTs != null) {
        LiveMessageOrder(ts = watchTs, seq = watchSeq, isTerminal = isTerminal, hasWatchClock = true)
      } else {
        // Older watches do not stamp watchTs/watchSeq on live JSON; never mix
        // phone receive wall-clock into watch producer timestamps.
        LiveMessageOrder(ts = 0L, seq = 0L, isTerminal = isTerminal, hasWatchClock = false)
      }
    } catch (_: Throwable) {
      LiveMessageOrder(ts = 0L, seq = 0L, isTerminal = 0, hasWatchClock = false)
    }
  }

  private suspend fun fetchWatchDataItemsWithTimeout(
    dataClient: DataClient,
    timeoutMs: Long = 5_000L
  ): List<RetainedWatchItem>? {
    val task = dataClient.getDataItems(
      Uri.parse("wear://*/sparky/transfer/watch/"),
      DataClient.FILTER_PREFIX
    )
    return withTimeoutOrNull(timeoutMs) {
      suspendCancellableCoroutine<List<RetainedWatchItem>?> { cont ->
        task.addOnCompleteListener(Dispatchers.IO.asExecutor()) { completed ->
          if (!completed.isSuccessful) {
            noteWearableApiUnavailable(completed.exception)
            if (cont.isActive) cont.resumeWith(Result.success(null))
            return@addOnCompleteListener
          }
          val buffer = completed.result
          if (buffer == null) {
            if (cont.isActive) cont.resumeWith(Result.success(emptyList()))
            return@addOnCompleteListener
          }
          val items = mutableListOf<RetainedWatchItem>()
          try {
            if (cont.isActive) {
              for (item in buffer) {
                val path = item.uri.path ?: continue
                if (!path.startsWith("/sparky/transfer/watch/")) continue
                val dataMap = DataMapItem.fromDataItem(item).dataMap
                val json = dataMap.getString("json") ?: continue
                val ts = dataMap.getLong("ts", 0L)
                val seq = dataMap.getLong("seq", 0L)
                val watchAccountGen = dataMap.getLong("watchAccountGen", 0L)
                val isTerminal = if (
                  path.startsWith("/sparky/transfer/watch/workoutStop/") ||
                  path.startsWith("/sparky/transfer/watch/workoutDiscard/")
                ) 1 else 0
                items.add(
                  RetainedWatchItem(
                    uri = item.uri,
                    json = json,
                    ts = ts,
                    seq = seq,
                    isTerminal = isTerminal,
                    watchAccountGen = watchAccountGen,
                    producerNodeId = item.uri.host.orEmpty()
                  )
                )
              }
            }
          } finally {
            buffer.release()
          }
          if (cont.isActive) {
            cont.resumeWith(Result.success(items))
          }
        }
      }
    }
  }

  private fun hasPendingRetainedWorkLocked(appCtx: Context): Boolean {
    val hasDeferredOrPurge = synchronized(inboundLock) {
      readPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx) != null ||
        !deferredLiveLoaded.get() ||
        deferredLiveMessages.isNotEmpty() ||
        deferredLivePersistDirty ||
        retainedBlockedSessionKeys.isNotEmpty()
    }
    return !retainedBaselineScanned.get() ||
      hasDeferredOrPurge ||
      hasUnadmittedRetainedItems.get() ||
      retainedScanFailedPending.get()
  }

  private fun scheduleRetainedDrainRetry(appCtx: Context) {
    val backoffDelaysMs = longArrayOf(2_000L, 4_000L, 8_000L, 15_000L, 30_000L)
    synchronized(retainedDrainRetryLock) {
      retainedDrainRetryRequestSeq += 1L
      if (retainedDrainRetryJob?.isActive == true) {
        retainedDrainRetryRescheduleRequested = true
        return
      }
      retainedDrainRetryRescheduleRequested = false
      val idx = retainedDrainRetryAttempt.coerceIn(0, backoffDelaysMs.lastIndex)
      val delayMs = backoffDelaysMs[idx]
      retainedDrainRetryAttempt = (retainedDrainRetryAttempt + 1).coerceAtMost(backoffDelaysMs.size)
      retainedDrainRetryJob = scope.launch(Dispatchers.IO) {
        val selfJob = coroutineContext[Job]
        delay(delayMs)
        watchDataItemDrainMutex.withLock {
          var stillPending = false
          try {
            synchronized(retainedDrainRetryLock) {
              retainedDrainRetryRescheduleRequested = false
            }
            if (hasPendingRetainedWorkLocked(appCtx)) {
              val epoch = deferredOwnerEpoch.get()
              synchronized(inboundLock) {
                if (deferredLivePersistDirty && ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, epoch)) {
                  persistDeferredLiveMessagesUnderInboundLock(appCtx, epoch)
                }
              }
              val seen = drainRetainedWatchDataItemsLocked(appCtx)
              stillPending = seen == null || hasPendingRetainedWorkLocked(appCtx)
            }
          } finally {
            val observedRetrySeq = synchronized(retainedDrainRetryLock) { retainedDrainRetryRequestSeq }
            val hasPendingNow = stillPending || hasPendingRetainedWorkLocked(appCtx)
            synchronized(retainedDrainRetryLock) {
              val wasCurrentJob = retainedDrainRetryJob === selfJob
              val rescheduleRequested =
                retainedDrainRetryRescheduleRequested ||
                  retainedDrainRetryRequestSeq != observedRetrySeq
              if (wasCurrentJob) {
                retainedDrainRetryJob = null
                retainedDrainRetryRescheduleRequested = false
                if (stillPending || rescheduleRequested) {
                  scheduleRetainedDrainRetry(appCtx)
                } else if (!hasPendingNow) {
                  retainedDrainRetryAttempt = 0
                }
              } else if (stillPending && retainedDrainRetryJob?.isActive != true) {
                retainedDrainRetryRescheduleRequested = false
                scheduleRetainedDrainRetry(appCtx)
              }
            }
          }
        }
      }
    }
  }

  private fun clearRetainedDrainRetryIfUnchanged(expectedRequestSeq: Long) {
    synchronized(retainedDrainRetryLock) {
      if (retainedDrainRetryRequestSeq != expectedRequestSeq) return
      retainedDrainRetryAttempt = 0
      retainedDrainRetryRescheduleRequested = false
      retainedDrainRetryJob?.cancel()
      retainedDrainRetryJob = null
    }
  }

  internal fun watchSessionBarrierKey(rawJson: String): String? {
    return try {
      val obj = JSONObject(rawJson)
      val type = obj.optString("type", "").trim()
      if (
        type != "setCompleted" &&
        type != "setUncompleted" &&
        type != "workoutStop" &&
        type != "workoutDiscard" &&
        type != "workoutEffort" &&
        type != "workoutEdit" &&
        type != "presetUpdateAnswer"
      ) {
        return null
      }
      val sessionId = obj.optString("sessionId", "").trim()
      if (sessionId.isEmpty()) return null
      val ownerId = obj.optString("ownerId", "").trim()
      "$ownerId|$sessionId"
    } catch (_: Throwable) {
      null
    }
  }

  /**
   * Orders candidates per barrier group. When every candidate in a group carries
   * a watch producer clock (`hasWatchClock`), sorts by exact producer tuple
   * `(ts, seq, isTerminal, arrivalOrder)`. When any candidate in a group comes
   * from an older watch without `watchTs`, orders non-terminal before terminal,
   * respects scan-epoch causality (`causalScanEpoch`) and ranks retained
   * DataItems (`sourceRank = 0`) ahead of unclocked live messages
   * (`sourceRank = 1`) reconciled by the same scan so discovering a previously
   * retained mutation during a live message's scan never puts it after that
   * live message.
   */
  private fun orderDrainCandidates(
    candidates: List<DrainCandidate>,
    sessionAllClockedByBarrier: Map<String, Boolean>
  ): List<DrainCandidate> {
    if (candidates.size <= 1) return candidates
    val grouped = LinkedHashMap<String?, MutableList<DrainCandidate>>()
    for (c in candidates) {
      grouped.getOrPut(c.barrierKey) { mutableListOf() }.add(c)
    }
    val ordered = ArrayList<DrainCandidate>(candidates.size)
    for ((key, group) in grouped) {
      val useClockedOrder = key != null &&
        (sessionAllClockedByBarrier[key] ?: group.all { it.hasWatchClock })
      if (useClockedOrder) {
        group.sortWith(
          compareBy<DrainCandidate>(
            { it.ts },
            { it.seq },
            { it.isTerminal },
            { it.arrivalOrder }
          )
        )
      } else {
        group.sortWith(
          compareBy<DrainCandidate>(
            { it.isTerminal },
            { if (it.deferred?.spilledFromPending == true) 0 else 1 },
            { it.causalScanEpoch },
            { it.sourceRank },
            { if (it.hasWatchClock) it.ts else 0L },
            { if (it.hasWatchClock) it.seq else 0L },
            { it.arrivalOrder }
          )
        )
      }
      ordered.addAll(group)
    }
    return ordered
  }

  /**
   * Queries Play Services for all retained watch-to-phone DataItems, merges
   * them with a snapshot of deferred live messages under per-(owner, session)
   * head-of-line blocking on retryable admission failures, and updates
   * [retainedBlockedSessionKeys]. Must be called while holding
   * [watchDataItemDrainMutex].
   *
   * Returns the set of transfer identities observed in Play Services, or `null`
   * if the deferred-queue read or Play Services query failed or the owner epoch
   * changed.
   */
  private suspend fun drainRetainedWatchDataItemsLocked(
    appCtx: Context,
    expectedEpoch: Long? = null
  ): Set<String>? {
    val startEpoch = expectedEpoch ?: deferredOwnerEpoch.get()
    val preScanReady = synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != startEpoch) return@synchronized false
      ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, startEpoch)
    }
    if (!preScanReady) {
      return null
    }
    if (wearableApiUnavailableFlag.get() && !isPairedFlag.get()) {
      wearableRecoverySyncPending.set(true)
      return emptySet()
    }
    kickPendingDataItemDeletionCleanup(appCtx)
    val dataClient = Wearable.getDataClient(appCtx)
    val scannedItems = try {
      fetchWatchDataItemsWithTimeout(dataClient, 5_000L)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      noteWearableApiUnavailable(e)
      null
    }
    if (scannedItems == null) {
      if (wearableApiUnavailableFlag.get() && !isPairedFlag.get()) {
        wearableRecoverySyncPending.set(true)
        return emptySet()
      }
      retainedScanFailedPending.set(true)
      return null
    }
    if (markWearableApiAvailable(appCtx, launchRecovery = false)) {
      scope.launch {
        resetRevocationRetryBudgetOnReconnect()
        syncCredentialsTransport(appCtx, forcePublish = false)
      }
    }
    // Establish the admission cutoff AFTER Play Services returns so any live
    // mutation persisted while the scan was in flight is merged and ordered
    // alongside the scanned DataItems rather than bypassed by a later DataItem.
    val (deferredSnapshot, pendingReadOk, pendingEntriesByBarrier) = synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != startEpoch) return@synchronized null
      if (!ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, startEpoch)) {
        return@synchronized null
      }
      val (pOk, pMap) = readPendingWorkoutEntriesByBarrierLocked(appCtx)
      Triple(ArrayList(deferredLiveMessages), pOk, pMap)
    } ?: return null
    ensureScanOrderingStateLoadedLocked(appCtx)
    val candidates = mutableListOf<DrainCandidate>()
    val seenIdentities = HashSet<String>()
    val maxDeferredScanEpoch = deferredSnapshot.maxOfOrNull { it.firstScanEpoch } ?: 0L
    val maxRetainedScanEpoch = dataItemFirstSeenScanEpoch.values.maxOrNull() ?: 0L
    val currentScanEpoch = maxOf(
      completedRetainedScanEpoch.get(),
      maxDeferredScanEpoch,
      maxRetainedScanEpoch
    ) + 1L
    for (item in scannedItems) {
      val identity = dataItemTransferIdentity(item.uri, item.json)
      seenIdentities.add(identity)
      val firstSeenEpoch = dataItemFirstSeenScanEpoch[identity] ?: currentScanEpoch.also {
        putBoundedLocked(dataItemFirstSeenScanEpoch, identity, it)
      }
      candidates.add(
        DrainCandidate(
          uri = item.uri,
          deferred = null,
          barrierKey = watchSessionBarrierKey(item.json),
          json = item.json,
          ts = item.ts,
          seq = item.seq,
          isTerminal = item.isTerminal,
          hasWatchClock = item.ts > 0L,
          causalScanEpoch = firstSeenEpoch,
          sourceRank = 0,
          arrivalOrder = 0L,
          watchAccountGen = item.watchAccountGen,
          producerNodeId = item.producerNodeId
        )
      )
    }
    for (entry in deferredSnapshot) {
      val effectiveScanEpoch = if (entry.firstScanEpoch > 0L) entry.firstScanEpoch else currentScanEpoch
      candidates.add(
        DrainCandidate(
          uri = null,
          deferred = entry,
          barrierKey = entry.barrierKey,
          json = entry.json,
          ts = entry.ts,
          seq = entry.seq,
          isTerminal = entry.isTerminal,
          hasWatchClock = entry.hasWatchClock,
          causalScanEpoch = effectiveScanEpoch,
          sourceRank = 1,
          arrivalOrder = entry.arrivalOrder,
          producerNodeId = entry.producerNodeId
        )
      )
    }
    val sessionAllClockedByBarrier = HashMap<String, Boolean>()
    for (c in candidates) {
      val k = c.barrierKey ?: continue
      val prev = sessionAllClockedByBarrier[k] ?: true
      sessionAllClockedByBarrier[k] = prev && c.hasWatchClock
    }
    for ((k, pEntries) in pendingEntriesByBarrier) {
      val prev = sessionAllClockedByBarrier[k] ?: true
      sessionAllClockedByBarrier[k] = prev && pEntries.all { it.order.hasWatchClock }
    }
    val orderedCandidates = orderDrainCandidates(candidates, sessionAllClockedByBarrier)
    val blockedKeys = HashSet<String>()
    val blockedEarliestOrders = HashMap<String, LiveMessageOrder>()
    fun recordBlockedCandidateOrder(key: String, order: LiveMessageOrder) {
      blockedKeys.add(key)
      val existing = blockedEarliestOrders[key]
      val allClocked = sessionAllClockedByBarrier[key] ?: (order.hasWatchClock && (existing?.hasWatchClock ?: true))
      val effectiveOrder = if (allClocked) {
        order
      } else {
        order.copy(ts = 0L, seq = 0L, hasWatchClock = false)
      }
      if (existing == null || isDeferredPredecessorOfPending(effectiveOrder, false, existing, allClocked)) {
        blockedEarliestOrders[key] = effectiveOrder
      } else if (!allClocked && existing.hasWatchClock) {
        blockedEarliestOrders[key] = existing.copy(
          ts = 0L,
          seq = 0L,
          isTerminal = minOf(existing.isTerminal, effectiveOrder.isTerminal),
          hasWatchClock = false
        )
      }
    }
    val admittedDeferred = IdentityHashMap<DeferredLiveWatchItem, Boolean>()
    val observedUnadmittedDeferred = IdentityHashMap<DeferredLiveWatchItem, Boolean>()
    val heldByPendingBarrierKeys = HashSet<String>()
    var anyAdmissionFailed = false
    for (candidate in orderedCandidates) {
      if (deferredOwnerEpoch.get() != startEpoch) {
        return null
      }
      val barrierKey = candidate.barrierKey
      val candidateOrder = LiveMessageOrder(
        ts = candidate.ts,
        seq = candidate.seq,
        isTerminal = candidate.isTerminal,
        hasWatchClock = candidate.hasWatchClock
      )
      if (barrierKey != null && blockedKeys.contains(barrierKey)) {
        candidate.deferred?.let { observedUnadmittedDeferred[it] = true }
        continue
      }
      if (barrierKey != null) {
        val candidateSpilled = candidate.deferred?.spilledFromPending == true
        val sessionAllClocked = sessionAllClockedByBarrier[barrierKey] ?: candidateOrder.hasWatchClock
        val heldByPending = !pendingReadOk || hasEarlierPendingWorkoutEntry(
          entries = pendingEntriesByBarrier[barrierKey],
          candidateJson = candidate.json,
          candidateOrder = candidateOrder,
          candidateSpilledFromPending = candidateSpilled,
          sessionAllClocked = sessionAllClocked
        )
        if (heldByPending) {
          anyAdmissionFailed = true
          heldByPendingBarrierKeys.add(barrierKey)
          recordBlockedCandidateOrder(barrierKey, candidateOrder)
          candidate.deferred?.let { observedUnadmittedDeferred[it] = true }
          continue
        }
      }
      if (candidate.uri != null) {
        val admitted = admitOrDeleteDataItemLocked(
          appCtx,
          candidate.uri,
          candidate.json,
          expectedEpoch = startEpoch,
          watchAccountGen = candidate.watchAccountGen,
          producerNodeId = candidate.producerNodeId
        )
        if (deferredOwnerEpoch.get() != startEpoch) {
          return null
        }
        if (!admitted) {
          anyAdmissionFailed = true
          if (barrierKey != null) {
            recordBlockedCandidateOrder(barrierKey, candidateOrder)
          }
        }
      } else {
        if (isHeadlessInFlight(startEpoch, candidate.json)) {
          anyAdmissionFailed = true
          candidate.deferred?.let { observedUnadmittedDeferred[it] = true }
          continue
        }
        val outcome = handleIncomingJsonOutcome(
          appCtx,
          candidate.json,
          expectedEpoch = startEpoch,
          producerNodeId = candidate.producerNodeId
        )
        if (deferredOwnerEpoch.get() != startEpoch) {
          return null
        }
        when (outcome) {
          RouteOutcome.CONSUMED,
          RouteOutcome.QUEUED_IN_PENDING -> {
            candidate.deferred?.let { admittedDeferred[it] = true }
          }
          RouteOutcome.HANDED_OFF_HEADLESS_IN_DEFERRED -> {
            anyAdmissionFailed = true
            candidate.deferred?.let { observedUnadmittedDeferred[it] = true }
          }
          RouteOutcome.REJECTED -> {
            anyAdmissionFailed = true
            if (barrierKey != null) {
              recordBlockedCandidateOrder(barrierKey, candidateOrder)
            }
            candidate.deferred?.let { observedUnadmittedDeferred[it] = true }
          }
        }
      }
    }
    var unblockedPendingFlush = false
    var newlyHeldForPendingFlush = false
    val committed = synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != startEpoch) {
        return@synchronized false
      }
      if (admittedDeferred.isNotEmpty()) {
        deferredLiveMessages.removeAll { admittedDeferred.containsKey(it) }
      }
      for (i in deferredLiveMessages.indices) {
        val item = deferredLiveMessages[i]
        if (item.firstScanEpoch == 0L && observedUnadmittedDeferred.containsKey(item)) {
          deferredLiveMessages[i] = item.copy(firstScanEpoch = currentScanEpoch)
        }
      }
      persistDeferredLiveMessagesUnderInboundLock(appCtx, startEpoch)
      retainedBlockedSessionKeys.clear()
      retainedBlockedSessionKeys.addAll(blockedKeys)
      retainedBlockedSessionEarliestOrder.clear()
      retainedBlockedSessionEarliestOrder.putAll(blockedEarliestOrders)
      for (item in deferredLiveMessages) {
        val key = item.barrierKey ?: continue
        retainedBlockedSessionKeys.add(key)
      }
      unblockedPendingFlush = pendingFlushBlockedSessionKeys.removeAll { key ->
        !retainedBlockedSessionKeys.contains(key)
      }
      pendingFlushWokenForHeldKeys.retainAll(heldByPendingBarrierKeys)
      for (key in heldByPendingBarrierKeys) {
        if (pendingFlushWokenForHeldKeys.add(key)) {
          newlyHeldForPendingFlush = true
        }
      }
      true
    }
    if (!committed) {
      return null
    }
    completedRetainedScanEpoch.set(currentScanEpoch)
    dataItemFirstSeenScanEpoch.keys.retainAll(seenIdentities)
    persistScanOrderingStateLocked(appCtx, currentScanEpoch, seenIdentities)
    hasUnadmittedRetainedItems.set(anyAdmissionFailed)
    retainedScanFailedPending.set(false)
    retainedBaselineScanned.set(true)
    val observedRetrySeq = synchronized(retainedDrainRetryLock) { retainedDrainRetryRequestSeq }
    if (!hasPendingRetainedWorkLocked(appCtx)) {
      clearRetainedDrainRetryIfUnchanged(observedRetrySeq)
    } else {
      scheduleRetainedDrainRetry(appCtx)
    }
    if ((unblockedPendingFlush || newlyHeldForPendingFlush) && activeModule != null) {
      flushQueuedInboundEvents(appCtx)
    }
    return seenIdentities
  }

  private fun deferLiveMessageUnderInboundLock(
    appCtx: Context,
    barrierKey: String?,
    json: String,
    scheduleRetry: Boolean,
    expectedEpoch: Long,
    requireDurablePersist: Boolean = false,
    spilledFromPending: Boolean = false,
    replaceTargetRaw: String? = null,
    producerNodeId: String = ""
  ): Pair<Boolean, Boolean> {
    if (deferredOwnerEpoch.get() != expectedEpoch) return false to false
    val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, expectedEpoch)
    if (deferredOwnerEpoch.get() != expectedEpoch) return false to false
    if (requireDurablePersist && !loaded) return false to false
    val cleanProducerNodeId = producerNodeId.trim()
    val incomingKey = try {
      inboundDedupeKey(JSONObject(json))
    } catch (_: Throwable) {
      null
    }
    if (replaceTargetRaw != null && replaceTargetRaw != json) {
      val replaceIdx = deferredLiveMessages.indexOfFirst { it.json == replaceTargetRaw }
      if (replaceIdx >= 0) {
        val backup = ArrayList(deferredLiveMessages)
        val alreadyHasReplacement = deferredLiveMessages.indices.any { idx ->
          if (idx == replaceIdx) return@any false
          val existing = deferredLiveMessages[idx]
          if (incomingKey != null) {
            try {
              inboundDedupeKey(JSONObject(existing.json)) == incomingKey
            } catch (_: Throwable) {
              false
            }
          } else {
            existing.json == json
          }
        }
        if (alreadyHasReplacement) {
          deferredLiveMessages.removeAll { it.json == replaceTargetRaw }
        } else {
          val oldItem = deferredLiveMessages[replaceIdx]
          val order = parseLiveMessageOrder(json)
          deferredLiveMessages[replaceIdx] = oldItem.copy(
            json = json,
            ts = order.ts,
            seq = order.seq,
            isTerminal = order.isTerminal,
            hasWatchClock = order.hasWatchClock,
            spilledFromPending = oldItem.spilledFromPending || spilledFromPending,
            producerNodeId = cleanProducerNodeId.ifEmpty { oldItem.producerNodeId }
          )
          var i = deferredLiveMessages.lastIndex
          while (i > replaceIdx) {
            if (deferredLiveMessages[i].json == replaceTargetRaw) {
              deferredLiveMessages.removeAt(i)
            }
            i -= 1
          }
        }
        val saved = if (loaded) {
          persistDeferredLiveMessagesUnderInboundLock(appCtx, expectedEpoch)
        } else {
          deferredLivePersistDirty = true
          false
        }
        if (requireDurablePersist && !saved) {
          deferredLiveMessages.clear()
          deferredLiveMessages.addAll(backup)
          return false to false
        }
        val shouldRetry = (scheduleRetry || !saved) && deferredOwnerEpoch.get() == expectedEpoch
        return saved to shouldRetry
      }
    }
    val existingIdx = if (incomingKey != null) {
      deferredLiveMessages.indexOfFirst { existing ->
        try {
          inboundDedupeKey(JSONObject(existing.json)) == incomingKey
        } catch (_: Throwable) {
          false
        }
      }
    } else {
      deferredLiveMessages.indexOfFirst { it.barrierKey == barrierKey && it.json == json }
    }
    val alreadyDeferred = existingIdx >= 0
    var saved = loaded && !deferredLivePersistDirty
    if (!alreadyDeferred) {
      val order = parseLiveMessageOrder(json)
      val currentAuthGen = appCtx
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getLong(CREDENTIALS_GENERATION_KEY, 0L)
      val item = DeferredLiveWatchItem(
        barrierKey = barrierKey,
        json = json,
        ts = order.ts,
        seq = order.seq,
        isTerminal = order.isTerminal,
        arrivalOrder = deferredLiveArrivalCounter.incrementAndGet(),
        hasWatchClock = order.hasWatchClock,
        authGen = currentAuthGen,
        spilledFromPending = spilledFromPending,
        producerNodeId = cleanProducerNodeId
      )
      deferredLiveMessages.add(item)
      saved = if (loaded) {
        persistDeferredLiveMessagesUnderInboundLock(appCtx, expectedEpoch)
      } else {
        deferredLivePersistDirty = true
        false
      }
      if (requireDurablePersist && !saved) {
        deferredLiveMessages.remove(item)
        return false to false
      }
    } else {
      var upgradedExisting = false
      var currentItem = deferredLiveMessages[existingIdx]
      if (spilledFromPending && !currentItem.spilledFromPending) {
        currentItem = currentItem.copy(spilledFromPending = true)
        upgradedExisting = true
      }
      if (cleanProducerNodeId.isNotEmpty() && currentItem.producerNodeId.isEmpty()) {
        currentItem = currentItem.copy(producerNodeId = cleanProducerNodeId)
        upgradedExisting = true
      }
      if (upgradedExisting) {
        deferredLiveMessages[existingIdx] = currentItem
      }
      if (loaded && (deferredLivePersistDirty || upgradedExisting)) {
        saved = persistDeferredLiveMessagesUnderInboundLock(appCtx, expectedEpoch)
        if (requireDurablePersist && !saved) {
          return false to false
        }
      }
    }
    if (barrierKey != null) {
      retainedBlockedSessionKeys.add(barrierKey)
    }
    val shouldRetry = (scheduleRetry || !saved) && deferredOwnerEpoch.get() == expectedEpoch
    return saved to shouldRetry
  }

  private fun deferLiveMessage(
    appCtx: Context,
    barrierKey: String?,
    json: String,
    scheduleRetry: Boolean,
    expectedEpoch: Long,
    requireDurablePersist: Boolean = false,
    producerNodeId: String = ""
  ): Boolean {
    val (saved, shouldScheduleRetry) = synchronized(inboundLock) {
      deferLiveMessageUnderInboundLock(
        appCtx = appCtx,
        barrierKey = barrierKey,
        json = json,
        scheduleRetry = scheduleRetry,
        expectedEpoch = expectedEpoch,
        requireDurablePersist = requireDurablePersist,
        producerNodeId = producerNodeId
      )
    }
    if (shouldScheduleRetry) {
      scheduleRetainedDrainRetry(appCtx)
    }
    return saved
  }

  /**
   * Recovers any watch-to-phone DataItems left in Play Services after a
   * transient local persistence failure or full detached queue.
   */
  fun drainRetainedWatchDataItems(context: Context) {
    if (!isSupportedFlag.get()) return
    val appCtx = context.applicationContext
    kickPendingDataItemDeletionCleanup(appCtx)
    scope.launch(Dispatchers.IO) {
      watchDataItemDrainMutex.withLock {
        val seen = drainRetainedWatchDataItemsLocked(appCtx)
        if (seen == null) {
          retainedScanFailedPending.set(true)
          scheduleRetainedDrainRetry(appCtx)
        }
      }
    }
  }

  private fun orderIncomingWatchDataItems(
    items: List<RetainedWatchItem>
  ): List<RetainedWatchItem> {
    if (items.size <= 1) return items
    val grouped = LinkedHashMap<String?, MutableList<RetainedWatchItem>>()
    for (item in items) {
      grouped.getOrPut(watchSessionBarrierKey(item.json)) { mutableListOf() }.add(item)
    }
    val ordered = ArrayList<RetainedWatchItem>(items.size)
    for ((key, group) in grouped) {
      val useClockedOrder = key != null && group.all { it.ts > 0L }
      if (useClockedOrder) {
        group.sortWith(compareBy<RetainedWatchItem>({ it.ts }, { it.seq }, { it.isTerminal }))
      } else {
        group.sortWith(
          compareBy<RetainedWatchItem>(
            { it.isTerminal },
            { if (it.ts > 0L) it.ts else 0L },
            { if (it.ts > 0L) it.seq else 0L }
          )
        )
      }
      ordered.addAll(group)
    }
    return ordered
  }

  /**
   * Hands copied live DataItem payloads from [SparkyWearListenerService] off
   * through the shared FIFO [watchIngressChannel] without blocking Play
   * Services' listener callback thread, preserving strict receive order across
   * both live messages and consecutive DataItem callbacks.
   */
  internal fun consumeIncomingWatchDataItems(
    context: Context,
    items: List<RetainedWatchItem>,
    startEpoch: Long = deferredOwnerEpoch.get()
  ) {
    if (items.isEmpty()) return
    isSupportedFlag.set(true)
    val appCtx = context.applicationContext
    if (!isPairedFlag.get()) {
      refreshNodes(appCtx, force = true)
    }
    val sorted = orderIncomingWatchDataItems(items)
    ensureWatchIngressStarted(appCtx)
    watchIngressChannel.trySend(WatchIngressItem.DataItemsBatch(appCtx, sorted, startEpoch))
  }

  private suspend fun processIncomingWatchDataItemsLocked(
    appCtx: Context,
    sorted: List<RetainedWatchItem>,
    startEpoch: Long
  ) {
    if (deferredOwnerEpoch.get() != startEpoch) return
    val needsFullDrain = synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != startEpoch) return@synchronized null
      val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, startEpoch)
      if (deferredOwnerEpoch.get() != startEpoch) return@synchronized null
      val (pendingOk, pendingByBarrier) = readPendingWorkoutEntriesByBarrierLocked(appCtx)
      !loaded ||
        !pendingOk ||
        deferredLiveMessages.isNotEmpty() ||
        hasUnadmittedRetainedItems.get() ||
        retainedScanFailedPending.get() ||
        sorted.any { item ->
          val key = watchSessionBarrierKey(item.json)
          key != null && (
            !retainedBaselineScanned.get() ||
              retainedBlockedSessionKeys.contains(key) ||
              hasEarlierPendingWorkoutEntry(
                entries = pendingByBarrier[key],
                candidateJson = item.json,
                candidateOrder = LiveMessageOrder(
                  ts = item.ts,
                  seq = item.seq,
                  isTerminal = item.isTerminal,
                  hasWatchClock = item.ts > 0L
                ),
                candidateSpilledFromPending = false,
                sessionAllClocked = item.ts > 0L &&
                  sorted.all { other -> watchSessionBarrierKey(other.json) != key || other.ts > 0L } &&
                  (pendingByBarrier[key] ?: emptyList()).all { it.order.hasWatchClock } &&
                  deferredLiveMessages.filter { it.barrierKey == key }.all { it.hasWatchClock }
              )
          )
        }
    } ?: return
    kickPendingDataItemDeletionCleanup(appCtx)
    if (needsFullDrain) {
      val seenIdentities = drainRetainedWatchDataItemsLocked(appCtx, expectedEpoch = startEpoch)
      if (deferredOwnerEpoch.get() != startEpoch) return
      if (seenIdentities == null) {
        // Could not inspect earlier retained DataItems in Play Services:
        // hold workout-session items so they cannot bypass unknown earlier
        // retained mutations, while still processing independent events.
        var anyPending = false
        for (item in sorted) {
          if (deferredOwnerEpoch.get() != startEpoch) return
          val key = watchSessionBarrierKey(item.json)
          if (key != null) {
            addRetainedBlockedSessionKeyIfEpochCurrent(
              key,
              startEpoch,
              LiveMessageOrder(item.ts, item.seq, item.isTerminal, item.ts > 0L)
            )
            anyPending = true
            continue
          }
          if (!admitOrDeleteDataItemLocked(appCtx, item.uri, item.json, expectedEpoch = startEpoch, watchAccountGen = item.watchAccountGen, producerNodeId = item.producerNodeId)) {
            if (deferredOwnerEpoch.get() != startEpoch) return
            hasUnadmittedRetainedItems.set(true)
            anyPending = true
          }
        }
        if (deferredOwnerEpoch.get() != startEpoch) return
        if (anyPending || hasPendingRetainedWorkLocked(appCtx)) {
          scheduleRetainedDrainRetry(appCtx)
        }
        return
      }
      // Process any item from this callback that Play Services did not return
      // in the snapshot (if any), still honoring transfer identity dedupe
      // and the updated blocked set.
      for (item in sorted) {
        if (deferredOwnerEpoch.get() != startEpoch) return
        val identity = dataItemTransferIdentity(item.uri, item.json)
        if (seenIdentities.contains(identity)) continue
        val key = watchSessionBarrierKey(item.json)
        if (key != null && retainedBlockedSessionKeys.contains(key)) {
          continue
        }
        if (!admitOrDeleteDataItemLocked(appCtx, item.uri, item.json, expectedEpoch = startEpoch, watchAccountGen = item.watchAccountGen, producerNodeId = item.producerNodeId)) {
          if (deferredOwnerEpoch.get() != startEpoch) return
          hasUnadmittedRetainedItems.set(true)
          if (key != null) {
            addRetainedBlockedSessionKeyIfEpochCurrent(
              key,
              startEpoch,
              LiveMessageOrder(item.ts, item.seq, item.isTerminal, item.ts > 0L)
            )
          }
          scheduleRetainedDrainRetry(appCtx)
        }
      }
      return
    }
    for (item in sorted) {
      if (deferredOwnerEpoch.get() != startEpoch) return
      val key = watchSessionBarrierKey(item.json)
      if (key != null && retainedBlockedSessionKeys.contains(key)) {
        continue
      }
      if (!admitOrDeleteDataItemLocked(appCtx, item.uri, item.json, expectedEpoch = startEpoch, watchAccountGen = item.watchAccountGen, producerNodeId = item.producerNodeId)) {
        if (deferredOwnerEpoch.get() != startEpoch) return
        hasUnadmittedRetainedItems.set(true)
        if (key != null) {
          addRetainedBlockedSessionKeyIfEpochCurrent(
            key,
            startEpoch,
            LiveMessageOrder(item.ts, item.seq, item.isTerminal, item.ts > 0L)
          )
        }
        scheduleRetainedDrainRetry(appCtx)
      }
    }
  }

  private fun isWorkoutDirectSyncNoticeJson(rawJson: String): Boolean {
    return try {
      val obj = JSONObject(rawJson)
      obj.optString("type", "").trim() == "watchDirectSynced" &&
        obj.optString("domain", "").trim() == "workout"
    } catch (_: Throwable) {
      false
    }
  }

  /**
   * Hands live MessageClient payloads from [SparkyWearListenerService] off to
   * the shared FIFO [watchIngressChannel] without blocking the listener
   * callback thread. Live workout `watchDirectSynced` notices are persisted
   * synchronously to `direct_sync_notices.json` before returning so process
   * exit cannot drop cache-invalidation notices. Workout-session messages are
   * persisted immediately under [inboundLock] and coalesced behind a single
   * pending drain pass; non-session messages preserve receive order until
   * routing establishes per-owner state.
   */
  internal fun handleLiveWatchMessage(
    context: Context,
    json: String,
    sourceNodeId: String = ""
  ) {
    isSupportedFlag.set(true)
    val appCtx = context.applicationContext
    val startEpoch = deferredOwnerEpoch.get()
    val key = watchSessionBarrierKey(json)
    val directSyncPersisted = if (isWorkoutDirectSyncNoticeJson(json)) {
      enqueueDirectSyncNoticeJson(appCtx, json, expectedEpoch = startEpoch)
    } else {
      false
    }
    ensureWatchIngressStarted(appCtx)
    watchIngressChannel.trySend(
      WatchIngressItem.LiveMessage(
        appCtx = appCtx,
        json = json,
        startEpoch = startEpoch,
        barrierKey = key,
        producerNodeId = sourceNodeId.trim(),
        directSyncNoticePersisted = directSyncPersisted
      )
    )
  }

  fun ackDetachedWorkoutEvent(
    context: Context,
    type: String,
    ownerId: String,
    dedupeId: String
  ): Boolean {
    val cleanType = type.trim()
    val cleanOwner = ownerId.trim()
    val cleanDedupe = dedupeId.trim()
    if (cleanType.isEmpty() || cleanDedupe.isEmpty()) return true
    val acked = synchronized(inboundLock) {
      val file = inboundQueueFile(context)
      if (!file.exists()) return@synchronized true
      val retained = JSONArray()
      var removedAny = false
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val raw = arr.optString(i, "")
          if (raw.isEmpty()) continue
          val key = try {
            inboundDedupeKey(JSONObject(raw))
          } catch (_: Throwable) {
            null
          }
          val matches = key != null &&
            key.first == cleanType &&
            (cleanOwner.isEmpty() || key.second.isEmpty() || key.second == cleanOwner) &&
            key.third == cleanDedupe
          if (matches) {
            removedAny = true
          } else {
            retained.put(raw)
          }
        }
      } catch (_: Throwable) {
        return@synchronized false
      }
      if (removedAny) {
        writeInboundQueueAtomicallyLocked(file, retained)
      } else {
        true
      }
    }
    if (!acked) return false
    drainRetainedWatchDataItems(context)
    return true
  }

  private fun directSyncNoticeKey(
    domain: String,
    ownerId: String,
    entryDate: String?,
    sessionId: String?
  ): String = "${domain.trim()}|${ownerId.trim()}|${entryDate?.trim().orEmpty()}|${sessionId?.trim().orEmpty()}"

  private fun enqueueDirectSyncNoticeJson(
    context: Context,
    rawJson: String,
    expectedEpoch: Long? = null
  ): Boolean {
    synchronized(inboundLock) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
        return false
      }
      val file = directSyncNoticeFile(context)
      val arr = if (file.exists()) {
        try {
          JSONArray(file.readText(Charsets.UTF_8))
        } catch (_: Throwable) {
          return false
        }
      } else {
        JSONArray()
      }
      val incomingKey = try {
        val obj = JSONObject(rawJson)
        directSyncNoticeKey(
          obj.optString("domain", ""),
          obj.optString("ownerId", ""),
          obj.optString("entryDate", ""),
          obj.optString("sessionId", "")
        )
      } catch (_: Throwable) {
        null
      }
      val next = JSONArray()
      for (i in 0 until arr.length()) {
        val existingRaw = arr.optString(i, "")
        if (existingRaw.isEmpty()) continue
        if (incomingKey != null) {
          val existingKey = try {
            val obj = JSONObject(existingRaw)
            directSyncNoticeKey(
              obj.optString("domain", ""),
              obj.optString("ownerId", ""),
              obj.optString("entryDate", ""),
              obj.optString("sessionId", "")
            )
          } catch (_: Throwable) {
            null
          }
          if (existingKey == incomingKey) continue
        }
        next.put(existingRaw)
      }
      next.put(rawJson)
      val trimmed = JSONArray()
      val start = (next.length() - 32).coerceAtLeast(0)
      for (i in start until next.length()) {
        trimmed.put(next.getString(i))
      }
      return writeInboundQueueAtomicallyLocked(file, trimmed)
    }
  }

  fun pendingDirectSyncNotices(context: Context): List<Map<String, Any?>> {
    synchronized(inboundLock) {
      val file = directSyncNoticeFile(context)
      if (!file.exists()) return emptyList()
      val out = mutableListOf<Map<String, Any?>>()
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val raw = arr.optString(i, "")
          if (raw.isEmpty()) continue
          try {
            val obj = JSONObject(raw)
            val domain = obj.optString("domain", "").trim()
            val ownerId = obj.optString("ownerId", "").trim()
            val entryDate = obj.optString("entryDate", "").trim().takeIf { it.isNotEmpty() }
            val clientId = obj.optString("clientId", "").trim().takeIf { it.isNotEmpty() }
            val sessionId = obj.optString("sessionId", "").trim().takeIf { it.isNotEmpty() }
            val map = mutableMapOf<String, Any?>(
              "domain" to domain,
              "ownerId" to ownerId,
              "noticeKey" to directSyncNoticeKey(domain, ownerId, entryDate, sessionId)
            )
            if (entryDate != null) map["entryDate"] = entryDate
            if (clientId != null) map["clientId"] = clientId
            if (sessionId != null) map["sessionId"] = sessionId
            out.add(map)
          } catch (_: Throwable) {}
        }
      } catch (_: Throwable) {
        return emptyList()
      }
      return out
    }
  }

  fun ackDirectSyncNotice(context: Context, noticeKey: String) {
    val cleanKey = noticeKey.trim()
    if (cleanKey.isEmpty()) return
    synchronized(inboundLock) {
      val file = directSyncNoticeFile(context)
      if (!file.exists()) return
      val retained = JSONArray()
      var removedAny = false
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val raw = arr.optString(i, "")
          if (raw.isEmpty()) continue
          val existingKey = try {
            val obj = JSONObject(raw)
            directSyncNoticeKey(
              obj.optString("domain", ""),
              obj.optString("ownerId", ""),
              obj.optString("entryDate", ""),
              obj.optString("sessionId", "")
            )
          } catch (_: Throwable) {
            null
          }
          if (existingKey == cleanKey) {
            removedAny = true
          } else {
            retained.put(raw)
          }
        }
      } catch (_: Throwable) {
        return
      }
      if (removedAny) {
        writeInboundQueueAtomicallyLocked(file, retained)
      }
    }
    drainRetainedWatchDataItems(context)
  }

  private fun isOwnerMismatchedQueuedInboundRow(context: Context, rawJson: String): Boolean {
    return try {
      val obj = JSONObject(rawJson)
      val type = obj.optString("type", "").trim()
      val owner = when (type) {
        "checkIn", "waterIntake", "waterDelete", "waterTapCancel", "medicationTaken", "fastStart", "fastEnd" ->
          obj.optString("ownerId", "").trim()
        "workoutStartRequested" -> obj.optString("serverId", "").trim()
        else -> return false
      }
      val activeOwner = activeOwnerId(context)
      owner.isEmpty() || activeOwner.isEmpty() || owner != activeOwner
    } catch (_: Throwable) {
      false
    }
  }

  private enum class FlushRowClaim {
    STOP,
    SKIP,
    DISPATCH
  }

  private data class FlushPassSummary(
    val launchedHeadlessCount: Int,
    val hadRetryableRemaining: Boolean
  )

  private fun isFastEndWaitingOnQueuedFastStart(context: Context, rawJson: String): Boolean {
    return try {
      val obj = JSONObject(rawJson)
      if (obj.optString("type", "").trim() != "fastEnd") return false
      val owner = obj.optString("ownerId", "").trim()
      owner.isNotEmpty() && hasQueuedFastStartForOwner(context, owner)
    } catch (_: Throwable) {
      false
    }
  }

  private fun cancelBackgroundPendingRetry() {
    synchronized(pendingRetryLock) {
      pendingRetryAttempt = 0
      pendingRetryEpoch = -1L
      pendingRetryRescheduleRequested = false
      pendingRetryJob?.cancel()
      pendingRetryJob = null
    }
  }

  private fun resetBackgroundPendingRetryBackoffIfIdle(epoch: Long) {
    synchronized(pendingRetryLock) {
      if (pendingRetryEpoch == epoch && pendingRetryJob?.isActive != true) {
        pendingRetryAttempt = 0
      }
    }
  }

  private fun flushPendingQueueRowsLocked(
    appCtx: Context,
    flushEpoch: Long,
    requireActiveModule: Boolean
  ): FlushPassSummary {
    if (deferredOwnerEpoch.get() != flushEpoch) {
      return FlushPassSummary(launchedHeadlessCount = 0, hadRetryableRemaining = false)
    }
    if (requireActiveModule && activeModule == null) {
      return FlushPassSummary(launchedHeadlessCount = 0, hadRetryableRemaining = false)
    }
    val (readOk, items) = synchronized(inboundLock) {
      if (deferredOwnerEpoch.get() != flushEpoch) return@synchronized true to emptyList<String>()
      val file = inboundQueueFile(appCtx)
      if (!file.exists()) return@synchronized true to emptyList<String>()
      val dispatchList = mutableListOf<String>()
      try {
        val arr = JSONArray(file.readText(Charsets.UTF_8))
        for (i in 0 until arr.length()) {
          val raw = arr.optString(i, "")
          if (raw.isEmpty()) continue
          dispatchList.add(raw)
        }
        true to dispatchList
      } catch (_: Throwable) {
        false to emptyList<String>()
      }
    }
    if (!readOk) {
      return FlushPassSummary(launchedHeadlessCount = 0, hadRetryableRemaining = true)
    }
    val blockedSessionKeys = HashSet<String>()
    var launchedHeadlessCount = 0
    var hadRetryableRemaining = false
    for (raw in items) {
      if (deferredOwnerEpoch.get() != flushEpoch) break
      if (requireActiveModule && activeModule == null) break
      val isDetached = isDetachedWorkoutJson(raw)
      if (!requireActiveModule && activeModule == null) {
        if (isDetached || !isHeadlessCapableJson(raw)) continue
      }
      // Leave owner-mismatched rows intact on disk so a concurrent switch to
      // that owner can retain and flush them without loss.
      if (isOwnerMismatchedQueuedInboundRow(appCtx, raw)) continue
      val barrierKey = watchSessionBarrierKey(raw)
      val claimKey = headlessClaimKey(raw)
      val rowAction = synchronized(inboundLock) {
        if (deferredOwnerEpoch.get() != flushEpoch) return@synchronized FlushRowClaim.STOP
        if (!isRawStillInPendingQueueLocked(appCtx, raw)) {
          return@synchronized FlushRowClaim.SKIP
        }
        if (barrierKey != null) {
          val deferredReady = if (
            deferredLiveMessages.isNotEmpty() ||
            deferredLiveMessagesFile(appCtx).exists() ||
            readPendingDiskPurgeRetainOwnerUnderInboundLock(appCtx) != null
          ) {
            ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, flushEpoch)
          } else {
            true
          }
          val pendingOrder = parseLiveMessageOrder(raw)
          val pendingDedupe = try {
            inboundDedupeKey(JSONObject(raw))
          } catch (_: Throwable) {
            null
          }
          val (pendingSnapshotOk, pendingByBarrier) = readPendingWorkoutEntriesByBarrierLocked(appCtx)
          val deferredForBarrier = deferredLiveMessages.filter { it.barrierKey == barrierKey }
          val retainedEarliest = retainedBlockedSessionEarliestOrder[barrierKey]
          val sessionAllClocked = pendingSnapshotOk &&
            pendingOrder.hasWatchClock &&
            (pendingByBarrier[barrierKey] ?: emptyList()).all { it.order.hasWatchClock } &&
            deferredForBarrier.all { it.hasWatchClock } &&
            (retainedEarliest == null || retainedEarliest.hasWatchClock)
          val blockedByEarlierDeferred = deferredForBarrier.any { deferred ->
            val sameEvent = deferred.json == raw ||
              (pendingDedupe != null && try {
                inboundDedupeKey(JSONObject(deferred.json)) == pendingDedupe
              } catch (_: Throwable) {
                false
              })
            if (sameEvent) return@any false
            val dOrder = LiveMessageOrder(
              ts = deferred.ts,
              seq = deferred.seq,
              isTerminal = deferred.isTerminal,
              hasWatchClock = deferred.hasWatchClock
            )
            isDeferredPredecessorOfPending(
              dOrder,
              deferred.spilledFromPending,
              pendingOrder,
              sessionAllClocked
            )
          }
          val blockedByEarlierRetained = retainedEarliest?.let { bOrder ->
            isDeferredPredecessorOfPending(
              bOrder,
              deferredSpilledFromPending = false,
              pendingOrder = pendingOrder,
              sessionAllClocked = sessionAllClocked
            )
          } ?: false
          val blockedByDeferred = !deferredReady ||
            !pendingSnapshotOk ||
            blockedSessionKeys.contains(barrierKey) ||
            blockedByEarlierDeferred ||
            blockedByEarlierRetained
          if (blockedByDeferred) {
            blockedSessionKeys.add(barrierKey)
            pendingFlushBlockedSessionKeys.add(barrierKey)
            return@synchronized FlushRowClaim.SKIP
          }
        }
        if (!isDetached && isHeadlessInFlightLocked(flushEpoch, claimKey)) {
          if (requireActiveModule) {
            flushSkippedInFlightClaims.add(flushEpoch to claimKey)
          }
          return@synchronized FlushRowClaim.SKIP
        }
        FlushRowClaim.DISPATCH
      }
      when (rowAction) {
        FlushRowClaim.STOP -> break
        FlushRowClaim.SKIP -> continue
        FlushRowClaim.DISPATCH -> {}
      }
      if (!isDetached && !requireActiveModule && activeModule == null && isFastEndWaitingOnQueuedFastStart(appCtx, raw)) {
        continue
      }
      val outcome = handleIncomingJsonOutcome(appCtx, raw, expectedEpoch = flushEpoch)
      if (deferredOwnerEpoch.get() != flushEpoch) break
      if (isDetached) {
        // Keep detached workout ops persisted in pending.json until JS
        // explicitly acknowledges durable persistence via ackDetachedWorkoutEvent.
        if (outcome == RouteOutcome.REJECTED && barrierKey != null) {
          blockedSessionKeys.add(barrierKey)
        }
        continue
      }
      when (outcome) {
        RouteOutcome.CONSUMED -> {
          removeExactInboundJson(appCtx, raw, expectedEpoch = flushEpoch)
        }
        RouteOutcome.HANDED_OFF_HEADLESS_IN_DEFERRED -> {
          removeExactInboundJson(appCtx, raw, expectedEpoch = flushEpoch)
          launchedHeadlessCount += 1
          if (barrierKey != null) {
            blockedSessionKeys.add(barrierKey)
          }
        }
        RouteOutcome.QUEUED_IN_PENDING -> {
          if (isHeadlessInFlight(flushEpoch, raw)) {
            launchedHeadlessCount += 1
          }
        }
        RouteOutcome.REJECTED -> {
          hadRetryableRemaining = true
          if (barrierKey != null) {
            blockedSessionKeys.add(barrierKey)
          }
        }
      }
    }
    return FlushPassSummary(
      launchedHeadlessCount = launchedHeadlessCount,
      hadRetryableRemaining = hadRetryableRemaining
    )
  }

  private fun scheduleBackgroundPendingRetry(appCtx: Context, targetEpoch: Long) {
    if (deferredOwnerEpoch.get() != targetEpoch) return
    val backoffDelaysMs = longArrayOf(2_000L, 4_000L, 8_000L, 15_000L, 30_000L)
    synchronized(pendingRetryLock) {
      if (deferredOwnerEpoch.get() != targetEpoch) return
      if (pendingRetryEpoch != targetEpoch) {
        pendingRetryJob?.cancel()
        pendingRetryJob = null
        pendingRetryAttempt = 0
        pendingRetryRescheduleRequested = false
        pendingRetryEpoch = targetEpoch
      }
      if (pendingRetryJob?.isActive == true) {
        pendingRetryRescheduleRequested = true
        return
      }
      pendingRetryRescheduleRequested = false
      val idx = pendingRetryAttempt.coerceIn(0, backoffDelaysMs.lastIndex)
      val delayMs = backoffDelaysMs[idx]
      pendingRetryAttempt = (pendingRetryAttempt + 1).coerceAtMost(backoffDelaysMs.size)
      pendingRetryJob = scope.launch(Dispatchers.IO) {
        val selfJob = coroutineContext[Job]
        delay(delayMs)
        var summary = FlushPassSummary(launchedHeadlessCount = 0, hadRetryableRemaining = false)
        try {
          if (deferredOwnerEpoch.get() != targetEpoch) return@launch
          inboundFlushMutex.withLock {
            if (deferredOwnerEpoch.get() != targetEpoch) return@withLock
            summary = flushPendingQueueRowsLocked(
              appCtx = appCtx,
              flushEpoch = targetEpoch,
              requireActiveModule = false
            )
          }
        } finally {
          synchronized(pendingRetryLock) {
            if (pendingRetryJob === selfJob) {
              pendingRetryJob = null
              val epochStillCurrent = deferredOwnerEpoch.get() == targetEpoch
              val reschedule = pendingRetryRescheduleRequested
              pendingRetryRescheduleRequested = false
              if (!epochStillCurrent) {
                pendingRetryAttempt = 0
                pendingRetryEpoch = -1L
              } else if (reschedule || summary.hadRetryableRemaining) {
                scheduleBackgroundPendingRetry(appCtx, targetEpoch)
              } else if (summary.launchedHeadlessCount == 0) {
                pendingRetryAttempt = 0
              }
            }
          }
        }
      }
    }
  }

  fun flushQueuedInboundEvents(context: Context) {
    val appCtx = context.applicationContext
    scope.launch {
      delay(800L)
      if (activeModule == null) return@launch
      inboundFlushMutex.withLock {
        if (activeModule == null) return@withLock
        val flushEpoch = deferredOwnerEpoch.get()
        flushPendingQueueRowsLocked(
          appCtx = appCtx,
          flushEpoch = flushEpoch,
          requireActiveModule = true
        )
      }
      drainRetainedWatchDataItems(appCtx)
    }
  }

  private fun acquireHeadlessCredentials(
    context: Context,
    expectedOwner: String,
    expectedEpoch: Long? = null
  ): HeadlessCredentials? {
    if (expectedOwner.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return null
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
      if (currentOwner.isEmpty() || currentOwner != expectedOwner) return null
      val baseUrl = prefs.getString(SERVER_URL_KEY, null)?.takeIf { it.isNotEmpty() } ?: return null
      val blob = prefs.getString(ENCRYPTED_HEADERS_KEY, null)?.takeIf { it.isNotEmpty() } ?: return null
      val headersRaw = try {
        decryptHeaders(blob)
      } catch (e: Throwable) {
        Log.w(TAG, "Failed to decrypt server credentials: ${e.message}")
        return null
      }
      val headerMap = try {
        val hObj = JSONObject(headersRaw)
        val out = mutableMapOf<String, String>()
        val keys = hObj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          val v = hObj.optString(k, "")
          if (v.isNotEmpty()) out[k] = v
        }
        out
      } catch (_: Throwable) {
        return null
      }
      if (headerMap.isEmpty()) return null
      val wm = readRevocationWatermarksLocked(appCtx)
      val generation = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      if (wm.pending > 0L && generation <= wm.pending) return null
      return HeadlessCredentials(
        appCtx = appCtx,
        ownerId = currentOwner,
        baseUrl = baseUrl,
        headers = headerMap,
        generation = generation
      )
    }
  }

  private fun isHeadlessOwnerStillActive(context: Context, creds: HeadlessCredentials): Boolean {
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val currentOwner = prefs.getString(TELEMETRY_OWNER_KEY, "") ?: ""
      val currentUrl = prefs.getString(SERVER_URL_KEY, null)?.takeIf { it.isNotEmpty() }
      val currentGen = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      val wm = readRevocationWatermarksLocked(appCtx)
      return currentOwner.isNotEmpty() &&
        currentOwner == creds.ownerId &&
        currentUrl == creds.baseUrl &&
        currentGen == creds.generation &&
        (wm.pending == 0L || currentGen > wm.pending)
    }
  }

  private fun checkInOwnerMutex(ownerId: String): Mutex {
    synchronized(headlessCheckInMutexLock) {
      val existing = headlessCheckInMutexes[ownerId]
      if (existing != null) return existing
      val created = Mutex()
      headlessCheckInMutexes[ownerId] = created
      if (headlessCheckInMutexes.size > 64) {
        val iter = headlessCheckInMutexes.entries.iterator()
        while (iter.hasNext() && headlessCheckInMutexes.size > 32) {
          val entry = iter.next()
          if (entry.key != ownerId && !entry.value.isLocked) {
            iter.remove()
          }
        }
      }
      return created
    }
  }

  private fun fastOwnerMutex(ownerId: String): Mutex {
    synchronized(headlessFastMutexLock) {
      val existing = headlessFastMutexes[ownerId]
      if (existing != null) return existing
      val created = Mutex()
      headlessFastMutexes[ownerId] = created
      if (headlessFastMutexes.size > 64) {
        val iter = headlessFastMutexes.entries.iterator()
        while (iter.hasNext() && headlessFastMutexes.size > 32) {
          val entry = iter.next()
          if (entry.key != ownerId && !entry.value.isLocked) {
            iter.remove()
          }
        }
      }
      return created
    }
  }

  private data class SettledFastEndOutcome(
    val fastKnown: Boolean,
    val fast: JSONObject?
  )

  internal fun buildFastAckPayload(
    clientId: String,
    ok: Boolean,
    fastKnown: Boolean = false,
    fast: JSONObject? = null
  ): Map<String, Any?> {
    val payload = mutableMapOf<String, Any?>(
      "type" to "ack",
      "clientId" to clientId,
      "ok" to ok
    )
    if (fastKnown) {
      payload["fastKnown"] = true
      if (fast != null) {
        payload["fast"] = jsonObjectToMap(fast)
      }
    }
    return payload
  }

  private fun getSettledFastEndOutcome(
    context: Context,
    ownerId: String,
    clientId: String
  ): SettledFastEndOutcome? {
    if (ownerId.isEmpty() || clientId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val raw = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(SETTLED_FAST_END_IDS_KEY, null) ?: return null
      return try {
        val root = JSONObject(raw)
        val arr = root.optJSONArray(ownerId) ?: return null
        for (i in arr.length() - 1 downTo 0) {
          val item = arr.opt(i)
          when (item) {
            is JSONObject -> {
              if (item.optString("clientId", "") == clientId) {
                val known = item.optBoolean("fastKnown", false)
                val fastObj = if (known && item.has("fast") && !item.isNull("fast")) {
                  item.optJSONObject("fast")
                } else {
                  null
                }
                return SettledFastEndOutcome(fastKnown = known, fast = fastObj)
              }
            }
            is String -> {
              if (item == clientId) {
                return SettledFastEndOutcome(fastKnown = false, fast = null)
              }
            }
          }
        }
        null
      } catch (_: Throwable) {
        null
      }
    }
  }

  private fun recordFastEndClientSettled(
    context: Context,
    ownerId: String,
    clientId: String,
    fast: JSONObject?
  ) {
    if (ownerId.isEmpty() || clientId.isEmpty()) return
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val root = try {
        prefs.getString(SETTLED_FAST_END_IDS_KEY, null)?.let { JSONObject(it) } ?: JSONObject()
      } catch (_: Throwable) {
        JSONObject()
      }
      val existingArr = root.optJSONArray(ownerId)
      val deduped = LinkedHashMap<String, JSONObject>()
      if (existingArr != null) {
        for (i in 0 until existingArr.length()) {
          val item = existingArr.opt(i)
          when (item) {
            is JSONObject -> {
              val id = item.optString("clientId", "")
              if (id.isNotEmpty()) {
                deduped.remove(id)
                deduped[id] = item
              }
            }
            is String -> {
              if (item.isNotEmpty()) {
                deduped.remove(item)
                deduped[item] = JSONObject()
                  .put("clientId", item)
                  .put("fastKnown", false)
              }
            }
          }
        }
      }
      val entryObj = JSONObject().apply {
        put("clientId", clientId)
        put("fastKnown", true)
        if (fast != null) {
          put("fast", fast)
        }
      }
      deduped.remove(clientId)
      deduped[clientId] = entryObj
      val nextArr = JSONArray()
      for (entry in deduped.values.toList().takeLast(50)) {
        nextArr.put(entry)
      }
      root.put(ownerId, nextArr)
      prefs.edit().putString(SETTLED_FAST_END_IDS_KEY, root.toString()).apply()
    }
  }

  private fun getSettledFastStartOutcome(
    context: Context,
    ownerId: String,
    clientId: String
  ): Boolean? {
    if (ownerId.isEmpty() || clientId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val raw = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(SETTLED_FAST_START_IDS_KEY, null) ?: return null
      return try {
        val root = JSONObject(raw)
        val arr = root.optJSONArray(ownerId) ?: return null
        for (i in arr.length() - 1 downTo 0) {
          val item = arr.opt(i)
          when (item) {
            is JSONObject -> {
              if (item.optString("clientId", "") == clientId) {
                return item.optBoolean("ok", true)
              }
            }
            is String -> {
              if (item == clientId) {
                return true
              }
            }
          }
        }
        null
      } catch (_: Throwable) {
        null
      }
    }
  }

  private fun recordFastStartClientSettled(
    context: Context,
    ownerId: String,
    clientId: String,
    ok: Boolean
  ) {
    if (ownerId.isEmpty() || clientId.isEmpty()) return
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val root = try {
        prefs.getString(SETTLED_FAST_START_IDS_KEY, null)?.let { JSONObject(it) } ?: JSONObject()
      } catch (_: Throwable) {
        JSONObject()
      }
      val existingArr = root.optJSONArray(ownerId)
      val deduped = LinkedHashMap<String, JSONObject>()
      if (existingArr != null) {
        for (i in 0 until existingArr.length()) {
          val item = existingArr.opt(i)
          when (item) {
            is JSONObject -> {
              val id = item.optString("clientId", "")
              if (id.isNotEmpty()) {
                deduped.remove(id)
                deduped[id] = item
              }
            }
            is String -> {
              if (item.isNotEmpty()) {
                deduped.remove(item)
                deduped[item] = JSONObject()
                  .put("clientId", item)
                  .put("ok", true)
              }
            }
          }
        }
      }
      val entryObj = JSONObject()
        .put("clientId", clientId)
        .put("ok", ok)
      deduped.remove(clientId)
      deduped[clientId] = entryObj
      val nextArr = JSONArray()
      for (entry in deduped.values.toList().takeLast(50)) {
        nextArr.put(entry)
      }
      root.put(ownerId, nextArr)
      prefs.edit().putString(SETTLED_FAST_START_IDS_KEY, root.toString()).apply()
    }
    clearInFlightForegroundFastStart(clientId, ownerId)
  }

  private fun fetchFreshFastState(creds: HeadlessCredentials): Pair<Boolean, JSONObject?> {
    val (curStatus, curBody) = performHeadlessHttp(creds, "/api/fasting/current", "GET", null)
    if (curStatus in 200..299 && curBody != null) {
      val curTrimmed = curBody.trim()
      if (curTrimmed == "null") {
        return true to null
      } else if (curTrimmed.isNotEmpty()) {
        return try {
          val curObj = JSONObject(curTrimmed)
          val parsed = toWatchFastJson(curObj)
          if (parsed != null || curObj.optBoolean("is_eating_window", false) || isTerminalFastJson(curObj)) {
            true to parsed
          } else {
            false to null
          }
        } catch (_: Throwable) {
          false to null
        }
      }
    }
    return false to null
  }

  private fun medicationDoseMutex(
    ownerId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String
  ): Mutex {
    val key = "$ownerId|$entryDate|$medicationId|$scheduleId"
    synchronized(headlessMedicationMutexLock) {
      val existing = headlessMedicationMutexes[key]
      if (existing != null) return existing
      val created = Mutex()
      headlessMedicationMutexes[key] = created
      if (headlessMedicationMutexes.size > 256) {
        val iter = headlessMedicationMutexes.entries.iterator()
        while (iter.hasNext() && headlessMedicationMutexes.size > 128) {
          val entry = iter.next()
          if (entry.key != key && !entry.value.isLocked) {
            iter.remove()
          }
        }
      }
      return created
    }
  }

  private fun parseIsoMillis(iso: String?): Long? {
    val trimmed = iso?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return try {
      Instant.parse(trimmed).toEpochMilli()
    } catch (_: Throwable) {
      try {
        OffsetDateTime.parse(trimmed).toInstant().toEpochMilli()
      } catch (_: Throwable) {
        null
      }
    }
  }

  private fun isTerminalFastJson(fastObj: JSONObject): Boolean {
    val status = if (fastObj.has("status") && !fastObj.isNull("status")) {
      fastObj.optString("status", "").trim()
    } else ""
    if (status.equals("COMPLETED", ignoreCase = true) || status.equals("CANCELLED", ignoreCase = true)) {
      return true
    }
    if (status.equals("ACTIVE", ignoreCase = true)) {
      return false
    }
    val endStr = if (fastObj.has("end_time") && !fastObj.isNull("end_time")) {
      fastObj.optString("end_time", "").trim()
    } else ""
    return endStr.isNotEmpty()
  }

  private fun toWatchFastJson(fastObj: JSONObject): JSONObject? {
    if (fastObj.optBoolean("is_eating_window", false)) return null
    if (isTerminalFastJson(fastObj)) return null
    val startStr = if (fastObj.has("start_time") && !fastObj.isNull("start_time")) {
      fastObj.optString("start_time", "")
    } else ""
    val startedAt = parseIsoMillis(startStr) ?: return null
    val targetStr = if (fastObj.has("target_end_time") && !fastObj.isNull("target_end_time")) {
      fastObj.optString("target_end_time", "")
    } else null
    val targetEndAt = parseIsoMillis(targetStr)
    val label = if (fastObj.has("fasting_type") && !fastObj.isNull("fasting_type")) {
      fastObj.optString("fasting_type", "").takeIf { it.isNotEmpty() }
    } else null
    val manualId = if (!fastObj.optBoolean("is_auto_calculated", false) && fastObj.has("id") && !fastObj.isNull("id")) {
      fastObj.optString("id", "").trim().takeIf { it.isNotEmpty() }
    } else null
    return JSONObject().apply {
      if (manualId != null) put("id", manualId)
      put("startedAt", startedAt)
      put("targetEndAt", targetEndAt ?: JSONObject.NULL)
      put("label", label ?: JSONObject.NULL)
    }
  }

  private fun waterOwnerMutex(ownerId: String): Mutex {
    synchronized(headlessWaterMutexLock) {
      val existing = headlessWaterMutexes[ownerId]
      if (existing != null) return existing
      val created = Mutex()
      headlessWaterMutexes[ownerId] = created
      if (headlessWaterMutexes.size > 64) {
        val iter = headlessWaterMutexes.entries.iterator()
        while (iter.hasNext() && headlessWaterMutexes.size > 32) {
          val entry = iter.next()
          if (entry.key != ownerId && !entry.value.isLocked) {
            iter.remove()
          }
        }
      }
      return created
    }
  }

  private fun performHeadlessHttp(
    creds: HeadlessCredentials,
    endpoint: String,
    method: String,
    bodyJson: JSONObject?
  ): Pair<Int, String?> {
    if (!isHeadlessOwnerStillActive(creds.appCtx, creds)) {
      return HEADLESS_HTTP_OWNER_RETIRED to null
    }
    var conn: HttpURLConnection? = null
    return try {
      ensureClientCertificateInstalled(creds.appCtx)
      if (!isHeadlessOwnerStillActive(creds.appCtx, creds)) {
        return HEADLESS_HTTP_OWNER_RETIRED to null
      }
      conn = (URL("${creds.baseUrl}$endpoint").openConnection() as HttpURLConnection).apply {
        (this as? javax.net.ssl.HttpsURLConnection)?.sslSocketFactory =
          javax.net.ssl.HttpsURLConnection.getDefaultSSLSocketFactory()
        requestMethod = method
        connectTimeout = 10_000
        readTimeout = 10_000
        instanceFollowRedirects = false
        for ((k, v) in creds.headers) {
          setRequestProperty(k, v)
        }
        if (bodyJson != null) {
          doOutput = true
          setRequestProperty("Content-Type", "application/json")
        }
      }
      if (bodyJson != null) {
        conn.outputStream.use { os ->
          os.write(bodyJson.toString().toByteArray(Charsets.UTF_8))
        }
      }
      val status = conn.responseCode
      val respText = try {
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
      } catch (_: Throwable) {
        null
      }
      status to respText
    } catch (e: Throwable) {
      Log.w(TAG, "performHeadlessHttp ($method $endpoint) failed: ${e.message}")
      -1 to null
    } finally {
      conn?.disconnect()
    }
  }

  private fun readCachedContextSeq(context: Context): Long {
    val appCtx = context.applicationContext
    return synchronized(credentialsStateLock) {
      appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
    }
  }

  private data class HeadlessContextPatchResult(
    val generation: Long,
    val seq: Long,
    val json: String,
    val waterTotalApplied: Boolean,
    val fastRev: Long? = null
  )

  private fun ensureWaterCancelStateLoadedLocked(appCtx: Context) {
    if (waterCancelStateLoaded) return
    waterCancelStateLoaded = true
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.getString(CANCELLED_WATER_TAP_IDS_KEY, null)?.let { raw ->
      try {
        val root = JSONObject(raw)
        val keys = root.keys()
        while (keys.hasNext()) {
          val owner = keys.next().trim()
          if (owner.isEmpty()) continue
          val arr = root.optJSONArray(owner) ?: continue
          val set = cancelledWaterTapIdsByOwner.getOrPut(owner) { LinkedHashSet() }
          for (i in 0 until arr.length()) {
            val id = arr.optString(i, "").trim()
            if (id.isNotEmpty()) set.add(id)
          }
          while (set.size > 100) {
            val oldest = set.iterator().next()
            set.remove(oldest)
          }
        }
      } catch (_: Throwable) {}
    }
    prefs.getString(CREATED_WATER_ENTRY_IDS_KEY, null)?.let { raw ->
      try {
        val root = JSONObject(raw)
        val keys = root.keys()
        while (keys.hasNext()) {
          val owner = keys.next().trim()
          if (owner.isEmpty()) continue
          val obj = root.optJSONObject(owner) ?: continue
          val map = createdWaterEntryIdByOwnerClient.getOrPut(owner) { LinkedHashMap() }
          val idKeys = obj.keys()
          while (idKeys.hasNext()) {
            val clientId = idKeys.next().trim()
            val entryId = obj.optString(clientId, "").trim()
            if (clientId.isNotEmpty() && entryId.isNotEmpty()) {
              map[clientId] = entryId
            }
          }
          while (map.size > 100) {
            val oldest = map.keys.iterator().next()
            map.remove(oldest)
          }
        }
      } catch (_: Throwable) {}
    }
    prefs.getString(UNCERTAIN_WATER_WRITES_KEY, null)?.let { raw ->
      try {
        val root = JSONObject(raw)
        val keys = root.keys()
        while (keys.hasNext()) {
          val owner = keys.next().trim()
          if (owner.isEmpty()) continue
          val obj = root.optJSONObject(owner) ?: continue
          val map = uncertainWaterWritesByOwnerClient.getOrPut(owner) { LinkedHashMap() }
          val idKeys = obj.keys()
          while (idKeys.hasNext()) {
            val clientId = idKeys.next().trim()
            val entryDate = obj.optString(clientId, "").trim()
            if (clientId.isNotEmpty() && entryDate.isNotEmpty()) {
              map[clientId] = entryDate
            }
          }
          while (map.size > 100) {
            val oldest = map.keys.iterator().next()
            map.remove(oldest)
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun persistWaterCancelStateLocked(appCtx: Context) {
    val cancelledRoot = JSONObject()
    for ((owner, ids) in cancelledWaterTapIdsByOwner) {
      if (ids.isEmpty()) continue
      val arr = JSONArray()
      for (id in ids) arr.put(id)
      cancelledRoot.put(owner, arr)
    }
    val createdRoot = JSONObject()
    for ((owner, entries) in createdWaterEntryIdByOwnerClient) {
      if (entries.isEmpty()) continue
      val obj = JSONObject()
      for ((clientId, entryId) in entries) obj.put(clientId, entryId)
      createdRoot.put(owner, obj)
    }
    val uncertainRoot = JSONObject()
    for ((owner, entries) in uncertainWaterWritesByOwnerClient) {
      if (entries.isEmpty()) continue
      val obj = JSONObject()
      for ((clientId, entryDate) in entries) obj.put(clientId, entryDate)
      uncertainRoot.put(owner, obj)
    }
    val editor = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
    if (cancelledRoot.length() > 0) {
      editor.putString(CANCELLED_WATER_TAP_IDS_KEY, cancelledRoot.toString())
    } else {
      editor.remove(CANCELLED_WATER_TAP_IDS_KEY)
    }
    if (createdRoot.length() > 0) {
      editor.putString(CREATED_WATER_ENTRY_IDS_KEY, createdRoot.toString())
    } else {
      editor.remove(CREATED_WATER_ENTRY_IDS_KEY)
    }
    if (uncertainRoot.length() > 0) {
      editor.putString(UNCERTAIN_WATER_WRITES_KEY, uncertainRoot.toString())
    } else {
      editor.remove(UNCERTAIN_WATER_WRITES_KEY)
    }
    editor.apply()
  }

  private fun markWaterTapCancelled(context: Context, ownerId: String, clientId: String) {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      val set = cancelledWaterTapIdsByOwner.getOrPut(cleanOwner) { LinkedHashSet() }
      set.remove(cleanId)
      set.add(cleanId)
      while (set.size > 100) {
        val oldest = set.iterator().next()
        set.remove(oldest)
      }
      persistWaterCancelStateLocked(appCtx)
    }
  }

  private fun isWaterTapCancelled(context: Context, ownerId: String, clientId: String): Boolean {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return false
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      return cancelledWaterTapIdsByOwner[cleanOwner]?.contains(cleanId) == true
    }
  }

  private fun recordCreatedWaterEntryId(context: Context, ownerId: String, clientId: String, entryId: String) {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    val cleanEntryId = entryId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty() || cleanEntryId.isEmpty()) return
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      val map = createdWaterEntryIdByOwnerClient.getOrPut(cleanOwner) { LinkedHashMap() }
      map.remove(cleanId)
      map[cleanId] = cleanEntryId
      while (map.size > 100) {
        val oldest = map.keys.iterator().next()
        map.remove(oldest)
      }
      persistWaterCancelStateLocked(appCtx)
    }
  }

  private fun peekCreatedWaterEntryId(context: Context, ownerId: String, clientId: String): String? {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      return createdWaterEntryIdByOwnerClient[cleanOwner]?.get(cleanId)
    }
  }

  private fun consumeCreatedWaterEntryId(context: Context, ownerId: String, clientId: String): String? {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      val removed = createdWaterEntryIdByOwnerClient[cleanOwner]?.remove(cleanId)
      if (removed != null) {
        persistWaterCancelStateLocked(appCtx)
      }
      return removed
    }
  }

  private fun recordUncertainWaterWrite(context: Context, ownerId: String, clientId: String, entryDate: String) {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    val cleanDate = entryDate.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty() || cleanDate.isEmpty()) return
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      val map = uncertainWaterWritesByOwnerClient.getOrPut(cleanOwner) { LinkedHashMap() }
      map.remove(cleanId)
      map[cleanId] = cleanDate
      while (map.size > 100) {
        val oldest = map.keys.iterator().next()
        map.remove(oldest)
      }
      persistWaterCancelStateLocked(appCtx)
    }
  }

  private fun peekUncertainWaterWriteDate(context: Context, ownerId: String, clientId: String): String? {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      return uncertainWaterWritesByOwnerClient[cleanOwner]?.get(cleanId)
    }
  }

  private fun consumeUncertainWaterWrite(context: Context, ownerId: String, clientId: String): String? {
    val cleanOwner = ownerId.trim()
    val cleanId = clientId.trim()
    if (cleanOwner.isEmpty() || cleanId.isEmpty()) return null
    val appCtx = context.applicationContext
    synchronized(waterCancelLock) {
      ensureWaterCancelStateLoadedLocked(appCtx)
      val removed = uncertainWaterWritesByOwnerClient[cleanOwner]?.remove(cleanId)
      if (removed != null) {
        persistWaterCancelStateLocked(appCtx)
      }
      return removed
    }
  }

  private fun clearWaterCancellationState(appCtx: Context) {
    synchronized(waterCancelLock) {
      waterCancelStateLoaded = true
      cancelledWaterTapIdsByOwner.clear()
      createdWaterEntryIdByOwnerClient.clear()
      uncertainWaterWritesByOwnerClient.clear()
      appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .remove(CANCELLED_WATER_TAP_IDS_KEY)
        .remove(CREATED_WATER_ENTRY_IDS_KEY)
        .remove(UNCERTAIN_WATER_WRITES_KEY)
        .apply()
    }
  }

  private fun extractExplicitWaterEntryId(respText: String?): String? {
    if (respText.isNullOrBlank()) return null
    return try {
      val obj = JSONObject(respText)
      for (key in listOf("log_entry_id", "water_intake_entry_id", "entry_id")) {
        if (obj.has(key) && !obj.isNull(key)) {
          val v = obj.optString(key, "").trim()
          if (v.isNotEmpty()) return v
        }
      }
      val nested = obj.optJSONObject("entry")
      if (nested != null && nested.has("id") && !nested.isNull("id")) {
        val v = nested.optString("id", "").trim()
        if (v.isNotEmpty()) return v
      }
      null
    } catch (_: Throwable) {
      null
    }
  }

  private sealed class WaterLogLookupResult {
    data class Found(val entryId: String) : WaterLogLookupResult()
    data object Absent : WaterLogLookupResult()
    data object TransientError : WaterLogLookupResult()
  }

  private fun findWaterLogEntryIdByClientIdWithStatus(
    creds: HeadlessCredentials,
    entryDate: String,
    clientId: String
  ): WaterLogLookupResult {
    val cleanId = clientId.trim()
    if (entryDate.isBlank() || cleanId.isEmpty()) return WaterLogLookupResult.TransientError
    val encDate = URLEncoder.encode(entryDate, "UTF-8")
    val (status, body) = performHeadlessHttp(
      creds,
      "/api/v2/measurements/water-intake/$encDate/log",
      "GET",
      null
    )
    if (status !in 200..299 || body.isNullOrBlank()) return WaterLogLookupResult.TransientError
    return try {
      val arr = JSONArray(body)
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        val rowClientId = if (item.has("client_id") && !item.isNull("client_id")) {
          item.optString("client_id", "").trim()
        } else ""
        if (rowClientId == cleanId) {
          val id = if (item.has("id") && !item.isNull("id")) {
            item.optString("id", "").trim()
          } else ""
          if (id.isNotEmpty()) return WaterLogLookupResult.Found(id)
        }
      }
      WaterLogLookupResult.Absent
    } catch (_: Throwable) {
      WaterLogLookupResult.TransientError
    }
  }

  private fun findWaterLogEntryIdByClientId(
    creds: HeadlessCredentials,
    entryDate: String,
    clientId: String
  ): String? {
    return when (val result = findWaterLogEntryIdByClientIdWithStatus(creds, entryDate, clientId)) {
      is WaterLogLookupResult.Found -> result.entryId
      else -> null
    }
  }

  private suspend fun executeCompensatingWaterDeleteHeadless(
    context: Context,
    creds: HeadlessCredentials,
    payloadOwner: String,
    clientId: String,
    entryId: String,
    expectedEpoch: Long? = null
  ): Boolean {
    val (delStatus, _) = performHeadlessHttp(
      creds,
      "/api/v2/measurements/water-intake/log/${Uri.encode(entryId)}",
      "DELETE",
      null
    )
    if (delStatus == HEADLESS_HTTP_OWNER_RETIRED) return true
    if (delStatus == 400 || delStatus == 422) {
      consumeCreatedWaterEntryId(context, payloadOwner, clientId)
      removeQueuedInboundEvent(
        context,
        clientId,
        type = "waterTapCancel",
        ownerId = payloadOwner,
        expectedEpoch = expectedEpoch
      )
      if (isHeadlessOwnerStillActive(context, creds) && clientId.isNotEmpty()) {
        sendMessageOrTransfer(
          context,
          mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
          durable = false
        )
      }
      return true
    }
    if (delStatus !in 200..299 && delStatus != 404) return false
    consumeCreatedWaterEntryId(context, payloadOwner, clientId)
    removeQueuedInboundEvent(
      context,
      clientId,
      type = "waterTapCancel",
      ownerId = payloadOwner,
      expectedEpoch = expectedEpoch
    )
    if (!isHeadlessOwnerStillActive(context, creds)) return true
    val today = LocalDate.now().toString()
    val seqBeforeRead = readCachedContextSeq(context)
    val (totalStatus, totalBody) = performHeadlessHttp(
      creds,
      "/api/measurements/water-intake/${URLEncoder.encode(today, "UTF-8")}",
      "GET",
      null
    )
    if (totalStatus == HEADLESS_HTTP_OWNER_RETIRED) return true
    val newWaterMl = try {
      if (totalStatus in 200..299) {
        totalBody?.let { JSONObject(it).optDouble("water_ml") }?.takeIf { !it.isNaN() }
      } else null
    } catch (_: Throwable) {
      null
    }
    if (!isHeadlessOwnerStillActive(context, creds)) return true
    val waterTotalApplied = patchCachedContextAfterHeadlessWrite(
      context = context,
      expectedOwner = payloadOwner,
      expectedGeneration = creds.generation,
      clientId = "",
      entryDate = today,
      newWaterConsumedMl = newWaterMl,
      waterReadAfterSeq = seqBeforeRead,
      deletedWaterEntryId = entryId
    )
    if (newWaterMl == null || !waterTotalApplied) {
      scheduleWaterTotalReconcile(
        context = context,
        ownerId = payloadOwner,
        expectedGeneration = creds.generation,
        clientId = "",
        entryDate = today,
        deletedWaterEntryId = entryId
      )
    }
    if (clientId.isNotEmpty()) {
      sendMessageOrTransfer(
        context,
        mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
        durable = false
      )
    }
    activeModule?.emitEvent(
      "onWatchServerSynced",
      mapOf("domain" to "water", "ownerId" to payloadOwner, "entryDate" to today)
    )
    return true
  }

  private suspend fun patchCachedContextAfterHeadlessWrite(
    context: Context,
    expectedOwner: String,
    expectedGeneration: Long,
    clientId: String,
    entryDate: String? = null,
    newWaterConsumedMl: Double? = null,
    waterReadAfterSeq: Long? = null,
    deletedWaterEntryId: String? = null,
    medicationDoseId: String? = null,
    medicationStatus: String? = null,
    updateFast: Boolean = false,
    fastUpdate: JSONObject? = null,
    fastReadRev: Long? = null,
    sendFastAckOnSuccess: Boolean = false,
    hasCheckIn: Boolean = false,
    checkInWeightKg: Double? = null,
    checkInBodyFat: Double? = null,
    checkInReadAfterSeq: Long? = null
  ): Boolean {
    if (expectedOwner.isEmpty()) return false
    val appCtx = context.applicationContext
    val updatedSnapshot = synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val currentGeneration = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      if (currentGeneration != expectedGeneration) {
        return@synchronized null
      }
      if (!isContextCacheAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)) {
        return@synchronized null
      }
      val raw = prefs.getString(LAST_CONTEXT_JSON_KEY, null)
      if (raw == null) {
        val currentFastRev = prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L)
        if (updateFast && fastReadRev != null && currentFastRev == fastReadRev) {
          val nextFastRev = currentFastRev + 1L
          val snapshotObj = JSONObject().apply {
            put("owner", expectedOwner)
            put("generation", expectedGeneration)
            put("fastRev", nextFastRev)
            if (clientId.isNotEmpty()) put("clientId", clientId)
            put("fast", fastUpdate ?: JSONObject.NULL)
            put("fastKnown", true)
          }
          prefs.edit()
            .putLong(LAST_CACHED_FAST_REV_KEY, nextFastRev)
            .putString(LAST_CACHED_FAST_SNAPSHOT_KEY, snapshotObj.toString())
            .apply()
          return@synchronized HeadlessContextPatchResult(
            expectedGeneration,
            0L,
            "",
            true,
            fastRev = nextFastRev
          )
        }
        return@synchronized null
      }
      try {
        val obj = JSONObject(raw)
        val ctxOwner = obj.optString("workoutServerId", "")
        if (ctxOwner.isNotEmpty() && ctxOwner != expectedOwner) return@synchronized null
        val isSameDay = !entryDate.isNullOrEmpty() && obj.optString("today", "") == entryDate
        val currentCachedSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L)
        if (hasCheckIn) {
          if (
            entryDate.isNullOrEmpty() ||
            checkInWeightKg == null ||
            !checkInWeightKg.isFinite() ||
            checkInWeightKg <= 0.0
          ) {
            return@synchronized null
          }
          val validCheckInBodyFat =
            checkInBodyFat?.takeIf { it.isFinite() && it > 0.0 }
          if (checkInReadAfterSeq != null && currentCachedSeq != checkInReadAfterSeq) {
            return@synchronized null
          }
          if (isSameDay) {
            obj.put("todayWeightKg", checkInWeightKg)
            if (validCheckInBodyFat != null) {
              obj.put("todayBodyFatPercentage", validCheckInBodyFat)
            }
          }
          if (validCheckInBodyFat != null) {
            val existingBfHistory = obj.optJSONArray("bodyFatHistory") ?: JSONArray()
            val bfByDay = LinkedHashMap<String, JSONObject>()
            for (i in 0 until existingBfHistory.length()) {
              val bObj = existingBfHistory.optJSONObject(i) ?: continue
              val d = bObj.optString("day", "")
              if (d.isNotEmpty()) bfByDay[d] = bObj
            }
            bfByDay[entryDate] = JSONObject().apply {
              put("day", entryDate)
              put("bodyFatPercentage", validCheckInBodyFat)
            }
            val nextBfHistory = JSONArray()
            for ((_, bfObj) in bfByDay.entries.sortedBy { it.key }) {
              nextBfHistory.put(bfObj)
            }
            obj.put("bodyFatHistory", nextBfHistory)
          }
          val existingHistory = obj.optJSONArray("history") ?: JSONArray()
          val rowsByDay = LinkedHashMap<String, JSONObject>()
          for (i in 0 until existingHistory.length()) {
            val hObj = existingHistory.optJSONObject(i) ?: continue
            val d = hObj.optString("day", "")
            if (d.isNotEmpty()) rowsByDay[d] = hObj
          }
          val priorPoint = rowsByDay[entryDate]
          val updatedPoint = JSONObject().apply {
            put("day", entryDate)
            put("weightKg", checkInWeightKg)
            if (validCheckInBodyFat != null) {
              put("bodyFatPercentage", validCheckInBodyFat)
            } else if (priorPoint != null && priorPoint.has("bodyFatPercentage") && !priorPoint.isNull("bodyFatPercentage")) {
              val priorBf = priorPoint.optDouble("bodyFatPercentage")
              if (priorBf.isFinite() && priorBf > 0.0) {
                put("bodyFatPercentage", priorBf)
              }
            }
          }
          rowsByDay[entryDate] = updatedPoint
          val nextHistory = JSONArray()
          for ((_, rowObj) in rowsByDay.entries.sortedBy { it.key }) {
            nextHistory.put(rowObj)
          }
          obj.put("history", nextHistory)
        }
        val currentFastRev = prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L)
        val fastRevMismatch = updateFast && fastReadRev != null && currentFastRev != fastReadRev
        if (fastRevMismatch) {
          return@synchronized null
        }
        val nextSeq = currentCachedSeq + 1L
        obj.put("pushedAt", System.currentTimeMillis())
        obj.put("contextGeneration", expectedGeneration)
        obj.put("contextSeq", nextSeq)
        var waterTotalApplied = false
        if (
          isSameDay &&
          newWaterConsumedMl != null &&
          newWaterConsumedMl.isFinite() &&
          (waterReadAfterSeq == null || currentCachedSeq == waterReadAfterSeq)
        ) {
          obj.put("waterConsumedMl", newWaterConsumedMl)
          waterTotalApplied = true
        }
        if (!deletedWaterEntryId.isNullOrEmpty()) {
          val logArr = obj.optJSONArray("waterLog")
          if (logArr != null) {
            val nextLog = JSONArray()
            for (i in 0 until logArr.length()) {
              val item = logArr.optJSONObject(i) ?: continue
              if (item.optString("id", "") != deletedWaterEntryId) {
                nextLog.put(item)
              }
            }
            obj.put("waterLog", nextLog)
          }
        }
        if (isSameDay && medicationDoseId != null && medicationStatus != null) {
          val medsArr = obj.optJSONArray("medications")
          if (medsArr != null) {
            for (i in 0 until medsArr.length()) {
              val dObj = medsArr.optJSONObject(i) ?: continue
              if (dObj.optString("id") == medicationDoseId) {
                dObj.put("status", medicationStatus)
              }
            }
          }
        }
        if (updateFast) {
          obj.put("fast", fastUpdate ?: JSONObject.NULL)
          obj.put("fastKnown", true)
        }
        if (clientId.isNotEmpty()) {
          val existingAcked = obj.optJSONArray("ackedClientIds") ?: JSONArray()
          val deduped = LinkedHashSet<String>()
          for (i in 0 until existingAcked.length()) {
            val id = existingAcked.optString(i, "")
            if (id.isNotEmpty()) deduped.add(id)
          }
          deduped.add(clientId)
          val trimmedAcked = JSONArray()
          for (id in deduped.toList().takeLast(20)) {
            trimmedAcked.put(id)
          }
          obj.put("ackedClientIds", trimmedAcked)
        }
        val nextJson = obj.toString()
        val editor = prefs.edit()
          .putString(LAST_CONTEXT_JSON_KEY, nextJson)
          .putLong(LAST_CACHED_CONTEXT_SEQ_KEY, nextSeq)
        val nextFastRev = if (updateFast) currentFastRev + 1L else null
        if (nextFastRev != null) {
          editor.putLong(LAST_CACHED_FAST_REV_KEY, nextFastRev)
          editor.remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
        }
        editor.apply()
        HeadlessContextPatchResult(
          expectedGeneration,
          nextSeq,
          nextJson,
          waterTotalApplied,
          fastRev = nextFastRev
        )
      } catch (_: Throwable) {
        null
      }
    } ?: return false
    if (updateFast) {
      val acceptedFastRev = updatedSnapshot.fastRev ?: return false
      return publishFastContextAndAckUnderMutex(
        appCtx = appCtx,
        expectedOwner = expectedOwner,
        expectedGeneration = updatedSnapshot.generation,
        expectedSeq = updatedSnapshot.seq,
        json = updatedSnapshot.json,
        acceptedFastRev = acceptedFastRev,
        ackClientId = if (sendFastAckOnSuccess) clientId else null,
        ackFast = fastUpdate
      )
    }
    if (updatedSnapshot.json.isNotEmpty()) {
      publishAuthorizedContextJson(
        appCtx = appCtx,
        expectedOwner = expectedOwner,
        expectedGeneration = updatedSnapshot.generation,
        expectedSeq = updatedSnapshot.seq,
        json = updatedSnapshot.json
      )
    }
    return updatedSnapshot.waterTotalApplied
  }

  private fun hasAuthoritativeFastState(obj: JSONObject): Boolean =
    obj.optBoolean("fastKnown", false) || obj.optJSONObject("fast") != null

  private fun bumpCachedFastRevForContextLocked(
    prefs: android.content.SharedPreferences,
    editor: android.content.SharedPreferences.Editor,
    prevRaw: String?,
    hadFastSnapshot: Boolean,
    nextObj: JSONObject
  ) {
    val shouldBump = if (hasAuthoritativeFastState(nextObj)) {
      true
    } else if (hadFastSnapshot) {
      true
    } else if (prevRaw.isNullOrEmpty()) {
      false
    } else {
      try {
        hasAuthoritativeFastState(JSONObject(prevRaw))
      } catch (_: Throwable) {
        true
      }
    }
    if (shouldBump) {
      editor.putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
    }
  }

  private suspend fun invalidateCachedEndedFastIfMatches(
    context: Context,
    expectedOwner: String,
    expectedGeneration: Long,
    endedFastId: String
  ) {
    if (expectedOwner.isEmpty() || endedFastId.isEmpty()) return
    val appCtx = context.applicationContext
    val updatedSnapshot = synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val currentGeneration = prefs.getLong(CREDENTIALS_GENERATION_KEY, 0L)
      if (currentGeneration != expectedGeneration) return@synchronized null
      if (!isContextCacheAuthorizedLocked(appCtx, expectedOwner, expectedGeneration)) {
        return@synchronized null
      }
      val raw = prefs.getString(LAST_CONTEXT_JSON_KEY, null)
      if (raw == null) {
        val fastSnapRaw = prefs.getString(LAST_CACHED_FAST_SNAPSHOT_KEY, null) ?: return@synchronized null
        try {
          val snapObj = JSONObject(fastSnapRaw)
          if (
            snapObj.optString("owner", "") == expectedOwner &&
            snapObj.optLong("generation", -1L) == expectedGeneration
          ) {
            val cachedFast = snapObj.optJSONObject("fast") ?: return@synchronized null
            val cachedFastId = if (cachedFast.has("id") && !cachedFast.isNull("id")) {
              cachedFast.optString("id", "").trim()
            } else ""
            if (cachedFastId == endedFastId) {
              prefs.edit()
                .remove(LAST_CACHED_FAST_SNAPSHOT_KEY)
                .putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
                .apply()
            }
          }
        } catch (_: Throwable) {}
        return@synchronized null
      }
      try {
        val obj = JSONObject(raw)
        val ctxOwner = obj.optString("workoutServerId", "")
        if (ctxOwner.isNotEmpty() && ctxOwner != expectedOwner) return@synchronized null
        val cachedFast = obj.optJSONObject("fast") ?: return@synchronized null
        val cachedFastId = if (cachedFast.has("id") && !cachedFast.isNull("id")) {
          cachedFast.optString("id", "").trim()
        } else ""
        if (cachedFastId != endedFastId) return@synchronized null
        val nextSeq = prefs.getLong(LAST_CACHED_CONTEXT_SEQ_KEY, 0L) + 1L
        obj.remove("fast")
        obj.put("fastKnown", false)
        obj.put("pushedAt", System.currentTimeMillis())
        obj.put("contextGeneration", expectedGeneration)
        obj.put("contextSeq", nextSeq)
        val nextJson = obj.toString()
        val editor = prefs.edit()
          .putString(LAST_CONTEXT_JSON_KEY, nextJson)
          .putLong(LAST_CACHED_CONTEXT_SEQ_KEY, nextSeq)
          .putLong(LAST_CACHED_FAST_REV_KEY, prefs.getLong(LAST_CACHED_FAST_REV_KEY, 0L) + 1L)
        editor.apply()
        HeadlessContextPatchResult(expectedGeneration, nextSeq, nextJson, false)
      } catch (_: Throwable) {
        null
      }
    } ?: return
    publishAuthorizedContextJson(
      appCtx = appCtx,
      expectedOwner = expectedOwner,
      expectedGeneration = updatedSnapshot.generation,
      expectedSeq = updatedSnapshot.seq,
      json = updatedSnapshot.json
    )
  }

  private fun normalizeMedicationDayString(raw: String?): String? {
    val trimmed = raw?.trim()?.takeIf { it.length >= 10 } ?: return null
    val candidate = trimmed.substring(0, 10)
    return try {
      LocalDate.parse(candidate).toString()
    } catch (_: Throwable) {
      null
    }
  }

  private fun isHeadlessMedicationScheduleDueOnDate(
    schedObj: JSONObject,
    dateString: String
  ): Boolean {
    if (schedObj.has("active") && !schedObj.isNull("active") && !schedObj.optBoolean("active", true)) {
      return false
    }
    val type = if (schedObj.has("schedule_type_id") && !schedObj.isNull("schedule_type_id")) {
      schedObj.optString("schedule_type_id", "").trim()
    } else ""
    if (type.isEmpty() || type == "prn") return false

    val targetDate = try {
      LocalDate.parse(dateString)
    } catch (_: Throwable) {
      return false
    }
    val startDateStr = if (schedObj.has("start_date") && !schedObj.isNull("start_date")) {
      normalizeMedicationDayString(schedObj.optString("start_date", ""))
    } else null
    val endDateStr = if (schedObj.has("end_date") && !schedObj.isNull("end_date")) {
      normalizeMedicationDayString(schedObj.optString("end_date", ""))
    } else null
    if (startDateStr == null && schedObj.has("created_at") && !schedObj.isNull("created_at")) {
      val createdMs = parseIsoMillis(schedObj.optString("created_at", ""))
      if (createdMs != null) {
        val fallbackStart = Instant.ofEpochMilli(createdMs).atZone(ZoneId.systemDefault()).toLocalDate().toString()
        if (dateString < fallbackStart) return false
      }
    }
    if (startDateStr != null && dateString < startDateStr) return false
    if (endDateStr != null && dateString > endDateStr) return false

    return when (type) {
      "daily", "taper" -> true
      "weekly", "specific_days" -> {
        val daysArr = schedObj.optJSONArray("days_of_week") ?: return false
        if (daysArr.length() == 0) return false
        val jsDow = targetDate.dayOfWeek.value % 7
        var matched = false
        for (i in 0 until daysArr.length()) {
          if (!daysArr.isNull(i) && daysArr.optInt(i, -1) == jsDow) {
            matched = true
            break
          }
        }
        matched
      }
      "every_n_days" -> {
        val intervalDays = if (schedObj.has("interval_days") && !schedObj.isNull("interval_days")) {
          schedObj.optInt("interval_days", -1)
        } else -1
        if (intervalDays <= 0) return false
        val anchorDate = try {
          LocalDate.parse(startDateStr ?: "2020-01-01")
        } catch (_: Throwable) {
          return false
        }
        val diff = ChronoUnit.DAYS.between(anchorDate, targetDate)
        diff >= 0L && diff % intervalDays.toLong() == 0L
      }
      "monthly" -> {
        val targetDom = if (schedObj.has("day_of_month") && !schedObj.isNull("day_of_month")) {
          schedObj.optInt("day_of_month", -1)
        } else -1
        if (targetDom <= 0) return false
        val dom = targetDate.dayOfMonth
        if (dom == targetDom) return true
        val lastDay = targetDate.lengthOfMonth()
        targetDom > dom && dom == lastDay && targetDom >= lastDay
      }
      "cyclic" -> {
        val onDays = if (schedObj.has("cycle_on_days") && !schedObj.isNull("cycle_on_days")) {
          schedObj.optInt("cycle_on_days", -1)
        } else -1
        if (onDays <= 0) return false
        val offDays = if (schedObj.has("cycle_off_days") && !schedObj.isNull("cycle_off_days")) {
          schedObj.optInt("cycle_off_days", 0).coerceAtLeast(0)
        } else 0
        val period = (onDays + offDays).toLong()
        val anchorDate = try {
          LocalDate.parse(startDateStr ?: "2020-01-01")
        } catch (_: Throwable) {
          return false
        }
        val diff = ChronoUnit.DAYS.between(anchorDate, targetDate)
        diff >= 0L && (diff % period) < onDays.toLong()
      }
      else -> false
    }
  }

  private fun hasHeadlessLegacyMedicationEntry(
    entries: JSONArray,
    medicationId: String
  ): Boolean {
    for (i in 0 until entries.length()) {
      val row = entries.optJSONObject(i) ?: continue
      val eMed = if (row.has("medication_id") && !row.isNull("medication_id")) row.optString("medication_id") else ""
      val eSched = if (row.has("schedule_id") && !row.isNull("schedule_id")) row.optString("schedule_id").takeIf { it.isNotEmpty() } else null
      val eStatus = if (row.has("status") && !row.isNull("status")) row.optString("status") else ""
      if (eMed == medicationId && eSched == null && eStatus != "prn_taken") {
        return true
      }
    }
    return false
  }

  private enum class HeadlessLegacyMedicationFallback {
    ALLOW_LEGACY,
    DISALLOW_LEGACY,
    RETRY_LATER,
    OWNER_RETIRED
  }

  private fun resolveHeadlessLegacyMedicationFallback(
    creds: HeadlessCredentials,
    entryDate: String,
    medicationId: String,
    scheduleId: String
  ): HeadlessLegacyMedicationFallback {
    if (scheduleId.isEmpty()) return HeadlessLegacyMedicationFallback.DISALLOW_LEGACY
    val (mStatus, mBody) = performHeadlessHttp(
      creds,
      "/api/v2/medications?activeOnly=true",
      "GET",
      null
    )
    if (mStatus == HEADLESS_HTTP_OWNER_RETIRED) {
      return HeadlessLegacyMedicationFallback.OWNER_RETIRED
    }
    if (mStatus !in 200..299 || mBody.isNullOrBlank()) {
      return HeadlessLegacyMedicationFallback.RETRY_LATER
    }
    return try {
      val medsArr = JSONArray(mBody)
      for (i in 0 until medsArr.length()) {
        val medObj = medsArr.optJSONObject(i) ?: continue
        val id = if (medObj.has("id") && !medObj.isNull("id")) medObj.optString("id", "").trim() else ""
        if (id != medicationId) continue
        if (medObj.has("is_active") && !medObj.isNull("is_active") && !medObj.optBoolean("is_active", true)) {
          return HeadlessLegacyMedicationFallback.DISALLOW_LEGACY
        }
        val schedules = medObj.optJSONArray("schedules")
          ?: return HeadlessLegacyMedicationFallback.DISALLOW_LEGACY
        var dueCount = 0
        var matchedSchedule = false
        for (j in 0 until schedules.length()) {
          val schedObj = schedules.optJSONObject(j) ?: continue
          if (!isHeadlessMedicationScheduleDueOnDate(schedObj, entryDate)) continue
          dueCount += 1
          val sId = if (schedObj.has("id") && !schedObj.isNull("id")) schedObj.optString("id", "").trim() else ""
          if (sId == scheduleId) {
            matchedSchedule = true
          }
        }
        return if (dueCount == 1 && matchedSchedule) {
          HeadlessLegacyMedicationFallback.ALLOW_LEGACY
        } else {
          HeadlessLegacyMedicationFallback.DISALLOW_LEGACY
        }
      }
      HeadlessLegacyMedicationFallback.DISALLOW_LEGACY
    } catch (_: Throwable) {
      HeadlessLegacyMedicationFallback.RETRY_LATER
    }
  }

  private fun findHeadlessMedicationDoseEntry(
    entries: JSONArray,
    medicationId: String,
    scheduleId: String,
    allowLegacyFallback: Boolean
  ): JSONObject? {
    val asNeeded = scheduleId.isEmpty()
    var exactMatch: JSONObject? = null
    var legacyFallback: JSONObject? = null
    for (i in 0 until entries.length()) {
      val row = entries.optJSONObject(i) ?: continue
      val eMed = if (row.has("medication_id") && !row.isNull("medication_id")) row.optString("medication_id") else ""
      val eSched = if (row.has("schedule_id") && !row.isNull("schedule_id")) row.optString("schedule_id").takeIf { it.isNotEmpty() } else null
      val eStatus = if (row.has("status") && !row.isNull("status")) row.optString("status") else ""
      if (asNeeded) {
        if (eMed == medicationId && eStatus == "prn_taken") {
          exactMatch = row
          break
        }
      } else if (eSched == scheduleId) {
        exactMatch = row
        break
      } else if (
        allowLegacyFallback &&
        legacyFallback == null &&
        eMed == medicationId &&
        eSched == null &&
        eStatus != "prn_taken"
      ) {
        legacyFallback = row
      }
    }
    return exactMatch ?: if (allowLegacyFallback) legacyFallback else null
  }

  private data class MedicationDoseWatermark(
    val clientId: String,
    val watchTs: Long,
    val watchSeq: Long,
    val phoneOrder: Long
  )

  private data class PendingForegroundMedicationAction(
    val ownerId: String,
    val entryDate: String,
    val medicationId: String,
    val scheduleId: String,
    val clientId: String,
    val watchTs: Long,
    val watchSeq: Long,
    val phoneOrder: Long,
    val epoch: Long
  )

  private val medicationDoseOrderLock = Any()
  private val medicationFirstSeenOrder = LinkedHashMap<String, Long>()
  private val pendingForegroundMedActions = LinkedHashMap<String, PendingForegroundMedicationAction>()
  private var lastMedicationPhoneOrder = 0L
  private var medicationPhoneOrderSeeded = false

  private fun medicationDoseKey(
    ownerId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String
  ): String = "$ownerId|$entryDate|$medicationId|$scheduleId"

  private fun nextMedicationPhoneOrderLocked(): Long {
    val now = System.currentTimeMillis().coerceAtLeast(1L)
    val next = if (now > lastMedicationPhoneOrder) now else lastMedicationPhoneOrder + 1L
    lastMedicationPhoneOrder = next
    return next
  }

  private fun clearMedicationDoseOrderState() {
    synchronized(medicationDoseOrderLock) {
      medicationFirstSeenOrder.clear()
      pendingForegroundMedActions.clear()
    }
  }

  private fun resolveMedicationPhoneOrder(
    context: Context,
    ownerId: String,
    clientId: String,
    persistedPhoneOrder: Long? = null
  ): Long {
    val cleanId = clientId.trim()
    synchronized(medicationDoseOrderLock) {
      if (!medicationPhoneOrderSeeded) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        for (wm in readMedicationDoseWatermarksLocked(prefs).values) {
          if (wm.phoneOrder > lastMedicationPhoneOrder) {
            lastMedicationPhoneOrder = wm.phoneOrder
          }
        }
        medicationPhoneOrderSeeded = true
      }
      if (persistedPhoneOrder != null && persistedPhoneOrder > 0L) {
        if (persistedPhoneOrder > lastMedicationPhoneOrder) {
          lastMedicationPhoneOrder = persistedPhoneOrder
        }
        if (cleanId.isNotEmpty()) {
          val key = "$ownerId|$cleanId"
          val existing = medicationFirstSeenOrder[key]
          if (existing == null || persistedPhoneOrder < existing) {
            putBoundedLocked(medicationFirstSeenOrder, key, persistedPhoneOrder, maxSize = 256)
          }
          return medicationFirstSeenOrder[key] ?: persistedPhoneOrder
        }
        return persistedPhoneOrder
      }
      if (cleanId.isEmpty()) {
        return nextMedicationPhoneOrderLocked()
      }
      val key = "$ownerId|$cleanId"
      val existing = medicationFirstSeenOrder[key]
      if (existing != null) return existing
      val assigned = nextMedicationPhoneOrderLocked()
      putBoundedLocked(medicationFirstSeenOrder, key, assigned, maxSize = 256)
      return assigned
    }
  }

  private fun isMedicationActionOlderThan(
    clientId: String,
    watchTs: Long,
    watchSeq: Long,
    phoneOrder: Long,
    watermark: MedicationDoseWatermark
  ): Boolean {
    if (clientId.isNotEmpty() && watermark.clientId.isNotEmpty() && clientId == watermark.clientId) {
      return false
    }
    if (watchTs > 0L && watermark.watchTs > 0L) {
      if (watchTs != watermark.watchTs) return watchTs < watermark.watchTs
      if (watchSeq > 0L && watermark.watchSeq > 0L && watchSeq != watermark.watchSeq) {
        return watchSeq < watermark.watchSeq
      }
      return phoneOrder > 0L && watermark.phoneOrder > 0L && phoneOrder < watermark.phoneOrder
    }
    // Never treat missing/unknown arrival order (0L) as proof that a row is older.
    return phoneOrder > 0L && watermark.phoneOrder > 0L && phoneOrder < watermark.phoneOrder
  }

  private fun readMedicationDoseWatermarksLocked(prefs: android.content.SharedPreferences): LinkedHashMap<String, MedicationDoseWatermark> {
    val out = LinkedHashMap<String, MedicationDoseWatermark>()
    val raw = prefs.getString(MEDICATION_DOSE_WATERMARKS_KEY, null) ?: return out
    try {
      val obj = JSONObject(raw)
      val keys = obj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val entry = obj.optJSONObject(k) ?: continue
        out[k] = MedicationDoseWatermark(
          clientId = entry.optString("clientId", ""),
          watchTs = entry.optLong("watchTs", 0L),
          watchSeq = entry.optLong("watchSeq", 0L),
          phoneOrder = entry.optLong("phoneOrder", 0L)
        )
      }
    } catch (_: Throwable) {}
    return out
  }

  private fun isMedicationDoseActionSuperseded(
    context: Context,
    doseKey: String,
    clientId: String,
    watchTs: Long,
    watchSeq: Long,
    phoneOrder: Long
  ): Boolean {
    val appCtx = context.applicationContext
    val watermark = synchronized(medicationDoseOrderLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      readMedicationDoseWatermarksLocked(prefs)[doseKey]
    } ?: return false
    return isMedicationActionOlderThan(clientId, watchTs, watchSeq, phoneOrder, watermark)
  }

  private fun purgeOlderQueuedMedicationDoseActions(
    context: Context,
    ownerId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String,
    watermark: MedicationDoseWatermark,
    expectedEpoch: Long?
  ) {
    val appCtx = context.applicationContext
    var scheduleRetryForDeferred = false
    synchronized(inboundLock) {
      val curEpoch = deferredOwnerEpoch.get()
      if (expectedEpoch != null && curEpoch != expectedEpoch) return
      fun shouldDropRow(raw: String): Boolean {
        return try {
          val obj = JSONObject(raw)
          if (obj.optString("type", "").trim() != "medicationTaken") return false
          if (obj.optString("ownerId", "").trim() != ownerId) return false
          if (obj.optString("entryDate", "").trim() != entryDate) return false
          if (obj.optString("medicationId", "").trim() != medicationId) return false
          if (obj.optString("scheduleId", "").trim() != scheduleId) return false
          val rowClientId = obj.optString("clientId", "").trim()
          val rowWatchTs = obj.optLong("watchTs", 0L).takeIf { it > 0L } ?: 0L
          val rowWatchSeq = obj.optLong("watchSeq", 0L).takeIf { it > 0L } ?: 0L
          val rowPhoneOrder = obj.optLong("phoneOrder", 0L).takeIf { it > 0L }
            ?: synchronized(medicationDoseOrderLock) {
              if (rowClientId.isNotEmpty()) medicationFirstSeenOrder["$ownerId|$rowClientId"] ?: 0L else 0L
            }
          isMedicationActionOlderThan(rowClientId, rowWatchTs, rowWatchSeq, rowPhoneOrder, watermark)
        } catch (_: Throwable) {
          false
        }
      }
      val file = inboundQueueFile(appCtx)
      if (file.exists()) {
        val retained = JSONArray()
        var removedAny = false
        var readOk = true
        try {
          val arr = JSONArray(file.readText(Charsets.UTF_8))
          for (i in 0 until arr.length()) {
            val raw = arr.optString(i, "")
            if (raw.isEmpty()) continue
            if (shouldDropRow(raw)) {
              removedAny = true
            } else {
              retained.put(raw)
            }
          }
        } catch (_: Throwable) {
          readOk = false
        }
        if (readOk && removedAny) {
          writeInboundQueueAtomicallyLocked(file, retained)
        }
      }
      if (deferredLiveMessages.isNotEmpty() || deferredLiveMessagesFile(appCtx).exists()) {
        val loaded = ensureDeferredLiveMessagesLoadedUnderInboundLock(appCtx, curEpoch)
        val removedDeferred = deferredLiveMessages.removeAll { item -> shouldDropRow(item.json) }
        if (removedDeferred) {
          val persisted = loaded && persistDeferredLiveMessagesUnderInboundLock(appCtx, curEpoch)
          if (!persisted) {
            deferredLivePersistDirty = true
            scheduleRetryForDeferred = true
          }
        }
      }
    }
    if (scheduleRetryForDeferred) {
      scheduleRetainedDrainRetry(appCtx)
    }
  }

  private fun recordSettledMedicationDoseWatermark(
    context: Context,
    ownerId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String,
    clientId: String,
    watchTs: Long,
    watchSeq: Long,
    phoneOrder: Long,
    expectedEpoch: Long?
  ): Boolean {
    val appCtx = context.applicationContext
    val doseKey = medicationDoseKey(ownerId, entryDate, medicationId, scheduleId)
    val nextWatermark = MedicationDoseWatermark(
      clientId = clientId.trim(),
      watchTs = watchTs,
      watchSeq = watchSeq,
      phoneOrder = phoneOrder
    )
    var persisted = false
    val shouldPurge = synchronized(medicationDoseOrderLock) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return@synchronized false
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val map = readMedicationDoseWatermarksLocked(prefs)
      val existing = map[doseKey]
      if (existing != null && isMedicationActionOlderThan(clientId, watchTs, watchSeq, phoneOrder, existing)) {
        persisted = true
        return@synchronized false
      }
      map.remove(doseKey)
      map[doseKey] = nextWatermark
      while (map.size > 128) {
        val oldest = map.keys.iterator().next()
        map.remove(oldest)
      }
      val outObj = JSONObject()
      for ((k, v) in map) {
        outObj.put(
          k,
          JSONObject()
            .put("clientId", v.clientId)
            .put("watchTs", v.watchTs)
            .put("watchSeq", v.watchSeq)
            .put("phoneOrder", v.phoneOrder)
        )
      }
      persisted = try {
        prefs.edit().putString(MEDICATION_DOSE_WATERMARKS_KEY, outObj.toString()).commit()
      } catch (_: Throwable) {
        false
      }
      persisted
    }
    if (shouldPurge) {
      purgeOlderQueuedMedicationDoseActions(
        context = appCtx,
        ownerId = ownerId,
        entryDate = entryDate,
        medicationId = medicationId,
        scheduleId = scheduleId,
        watermark = nextWatermark,
        expectedEpoch = expectedEpoch
      )
    }
    return persisted
  }

  private fun recordForegroundMedicationDispatch(
    ownerId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String,
    clientId: String,
    watchTs: Long,
    watchSeq: Long,
    phoneOrder: Long,
    epoch: Long
  ) {
    val cleanId = clientId.trim()
    if (cleanId.isEmpty() || entryDate.isEmpty() || medicationId.isEmpty() || ownerId.isEmpty()) return
    synchronized(medicationDoseOrderLock) {
      putBoundedLocked(
        pendingForegroundMedActions,
        cleanId,
        PendingForegroundMedicationAction(
          ownerId = ownerId,
          entryDate = entryDate,
          medicationId = medicationId,
          scheduleId = scheduleId,
          clientId = cleanId,
          watchTs = watchTs,
          watchSeq = watchSeq,
          phoneOrder = phoneOrder,
          epoch = epoch
        ),
        maxSize = 128
      )
    }
  }

  internal fun recordForegroundMedicationAck(context: Context, clientId: String, ok: Boolean) {
    val cleanId = clientId.trim()
    if (cleanId.isEmpty()) return
    val action = synchronized(medicationDoseOrderLock) {
      pendingForegroundMedActions.remove(cleanId)
    } ?: return
    if (!ok) return
    recordSettledMedicationDoseWatermark(
      context = context,
      ownerId = action.ownerId,
      entryDate = action.entryDate,
      medicationId = action.medicationId,
      scheduleId = action.scheduleId,
      clientId = action.clientId,
      watchTs = action.watchTs,
      watchSeq = action.watchSeq,
      phoneOrder = action.phoneOrder,
      expectedEpoch = action.epoch
    )
  }

  private fun readBoundedStringMapLocked(
    prefs: android.content.SharedPreferences,
    key: String
  ): LinkedHashMap<String, String> {
    val out = LinkedHashMap<String, String>()
    val raw = prefs.getString(key, null) ?: return out
    try {
      val obj = JSONObject(raw)
      val keys = obj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val v = obj.optString(k, "")
        if (v.isNotEmpty()) out[k] = v
      }
    } catch (_: Throwable) {}
    return out
  }

  private fun writeBoundedStringMapLocked(
    editor: android.content.SharedPreferences.Editor,
    key: String,
    map: LinkedHashMap<String, String>,
    maxSize: Int = 32
  ) {
    while (map.size > maxSize) {
      val oldest = map.keys.iterator().next()
      map.remove(oldest)
    }
    if (map.isEmpty()) {
      editor.remove(key)
    } else {
      val obj = JSONObject()
      for ((k, v) in map) {
        obj.put(k, v)
      }
      editor.putString(key, obj.toString())
    }
  }

  private fun readBoundedLongMapLocked(
    prefs: android.content.SharedPreferences,
    key: String
  ): LinkedHashMap<String, Long> {
    val out = LinkedHashMap<String, Long>()
    val raw = prefs.getString(key, null) ?: return out
    try {
      val obj = JSONObject(raw)
      val keys = obj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val v = obj.optLong(k, 0L)
        if (v > 0L) out[k] = v
      }
    } catch (_: Throwable) {}
    return out
  }

  private fun writeBoundedLongMapLocked(
    editor: android.content.SharedPreferences.Editor,
    key: String,
    map: LinkedHashMap<String, Long>,
    maxSize: Int = 32
  ) {
    while (map.size > maxSize) {
      val oldest = map.keys.iterator().next()
      map.remove(oldest)
    }
    if (map.isEmpty()) {
      editor.remove(key)
    } else {
      val obj = JSONObject()
      for ((k, v) in map) {
        obj.put(k, v)
      }
      editor.putString(key, obj.toString())
    }
  }

  private fun watchGenMapKey(producerNodeId: String, watchAccountGen: Long): String {
    val cleanNode = producerNodeId.trim()
    return if (cleanNode.isNotEmpty()) "$cleanNode|$watchAccountGen" else watchAccountGen.toString()
  }

  private fun retiredWatchAccountGenFloorLocked(
    prefs: android.content.SharedPreferences,
    producerNodeId: String
  ): Long {
    val cleanNode = producerNodeId.trim()
    return if (cleanNode.isNotEmpty()) {
      readBoundedLongMapLocked(prefs, RETIRED_WATCH_ACCOUNT_GEN_FLOOR_BY_NODE_KEY)[cleanNode] ?: 0L
    } else {
      prefs.getLong(RETIRED_WATCH_ACCOUNT_GEN_FLOOR_KEY, 0L)
    }
  }

  private fun recordMaxObservedWatchAccountGenLocked(
    prefs: android.content.SharedPreferences,
    editor: android.content.SharedPreferences.Editor,
    producerNodeId: String,
    watchAccountGen: Long
  ): Boolean {
    if (watchAccountGen <= 0L) return false
    val cleanNode = producerNodeId.trim()
    return if (cleanNode.isNotEmpty()) {
      val map = readBoundedLongMapLocked(prefs, MAX_OBSERVED_WATCH_ACCOUNT_GEN_BY_NODE_KEY)
      val prev = map[cleanNode] ?: 0L
      if (watchAccountGen > prev) {
        map.remove(cleanNode)
        map[cleanNode] = watchAccountGen
        writeBoundedLongMapLocked(editor, MAX_OBSERVED_WATCH_ACCOUNT_GEN_BY_NODE_KEY, map)
        true
      } else {
        false
      }
    } else {
      val prev = prefs.getLong(MAX_OBSERVED_WATCH_ACCOUNT_GEN_KEY, 0L)
      if (watchAccountGen > prev) {
        editor.putLong(MAX_OBSERVED_WATCH_ACCOUNT_GEN_KEY, watchAccountGen)
        true
      } else {
        false
      }
    }
  }

  internal fun recordWatchWorkoutStartAssociation(
    context: Context,
    sessionId: String?,
    ownerId: String?,
    watchAccountGen: Long = 0L,
    producerNodeId: String = ""
  ) {
    val cleanOwner = ownerId?.trim().orEmpty()
    val cleanSessionId = sessionId?.trim().orEmpty()
    if (cleanOwner.isEmpty() || (cleanSessionId.isEmpty() && watchAccountGen <= 0L)) return
    val appCtx = context.applicationContext
    synchronized(credentialsStateLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val activeOwner = prefs.getString(TELEMETRY_OWNER_KEY, "")?.trim().orEmpty()
      if (activeOwner.isEmpty() || activeOwner != cleanOwner) return
      val editor = prefs.edit()
      if (cleanSessionId.isNotEmpty()) {
        val sessionOwners = readBoundedStringMapLocked(prefs, KNOWN_WORKOUT_SESSION_OWNERS_KEY)
        sessionOwners.remove(cleanSessionId)
        sessionOwners[cleanSessionId] = cleanOwner
        writeBoundedStringMapLocked(editor, KNOWN_WORKOUT_SESSION_OWNERS_KEY, sessionOwners)
      }
      if (watchAccountGen > 0L) {
        val retiredFloor = retiredWatchAccountGenFloorLocked(prefs, producerNodeId)
        if (watchAccountGen > retiredFloor) {
          val genOwners = readBoundedStringMapLocked(prefs, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY)
          val genKey = watchGenMapKey(producerNodeId, watchAccountGen)
          if (genOwners[genKey].isNullOrEmpty() || genOwners[genKey] == cleanOwner) {
            genOwners.remove(genKey)
            genOwners[genKey] = cleanOwner
            writeBoundedStringMapLocked(editor, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY, genOwners)
          }
          recordMaxObservedWatchAccountGenLocked(prefs, editor, producerNodeId, watchAccountGen)
        }
      }
      editor.apply()
    }
  }

  private fun recordIncomingWatchOwnershipLocked(
    appCtx: Context,
    payload: Map<String, Any?>,
    watchAccountGen: Long,
    producerNodeId: String = ""
  ) {
    val explicitOwner = (payload["ownerId"] as? String)?.trim().orEmpty().ifEmpty {
      (payload["serverId"] as? String)?.trim().orEmpty()
    }
    val sessionId = (payload["sessionId"] as? String)?.trim().orEmpty()
    val payloadAccountGen = asDouble(payload["accountGen"])?.toLong()?.takeIf { it > 0L } ?: 0L
    val effectiveWatchGen = if (watchAccountGen > 0L) watchAccountGen else payloadAccountGen
    if (explicitOwner.isEmpty() && effectiveWatchGen <= 0L) return
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val activeOwner = prefs.getString(TELEMETRY_OWNER_KEY, "")?.trim().orEmpty()
    val retiredFloor = retiredWatchAccountGenFloorLocked(prefs, producerNodeId)
    val editor = prefs.edit()
    var mutated = false
    if (explicitOwner.isNotEmpty() && effectiveWatchGen > 0L) {
      val genOwners = readBoundedStringMapLocked(prefs, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY)
      val genKey = watchGenMapKey(producerNodeId, effectiveWatchGen)
      if (genOwners[genKey].isNullOrEmpty()) {
        genOwners[genKey] = explicitOwner
        writeBoundedStringMapLocked(editor, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY, genOwners)
        mutated = true
      }
    }
    if (
      effectiveWatchGen > 0L &&
      (
        (explicitOwner.isNotEmpty() && explicitOwner == activeOwner) ||
          (explicitOwner.isEmpty() && !prefs.getBoolean(HR_OWNER_SWITCH_OCCURRED_KEY, false))
      )
    ) {
      if (recordMaxObservedWatchAccountGenLocked(prefs, editor, producerNodeId, effectiveWatchGen)) {
        mutated = true
      }
    }
    if (
      explicitOwner.isNotEmpty() &&
      explicitOwner == activeOwner &&
      sessionId.isNotEmpty() &&
      (effectiveWatchGen == 0L || effectiveWatchGen > retiredFloor)
    ) {
      val sessionOwners = readBoundedStringMapLocked(prefs, KNOWN_WORKOUT_SESSION_OWNERS_KEY)
      val existing = sessionOwners[sessionId]
      if (existing == null || existing == explicitOwner) {
        sessionOwners.remove(sessionId)
        sessionOwners[sessionId] = explicitOwner
        writeBoundedStringMapLocked(editor, KNOWN_WORKOUT_SESSION_OWNERS_KEY, sessionOwners)
        mutated = true
      }
    }
    if (mutated) {
      editor.apply()
    }
  }

  /**
   * Resolves and validates the producer owner for an incoming `heartRateBatch`
   * while holding [credentialsStateLock]. Rejects batches from retired watch
   * generations (scoped per producer node so a replacement watch starting at
   * generation 1 is not blocked by an old watch's retired floor) or prior
   * accounts, and refuses to relabel unassociated legacy batches to a new owner
   * after an account switch or logout.
   */
  private fun resolveVerifiedHeartRateBatchOwnerLocked(
    appCtx: Context,
    payload: Map<String, Any?>,
    watchAccountGen: Long,
    producerNodeId: String = ""
  ): String? {
    val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val activeOwner = prefs.getString(TELEMETRY_OWNER_KEY, "")?.trim().orEmpty()
    if (activeOwner.isEmpty()) return null

    val explicitOwner = (payload["ownerId"] as? String)?.trim().orEmpty()
    // Detached batches must explicitly carry their owning config id so an
    // ownerless/malformed detached payload is dropped rather than attributed
    // to whichever config happens to be active on the phone.
    if (payload["allowDetachedSync"] == true && explicitOwner.isEmpty()) return null
    val payloadAccountGen = asDouble(payload["accountGen"])?.toLong()?.takeIf { it > 0L } ?: 0L
    val effectiveWatchGen = if (watchAccountGen > 0L) watchAccountGen else payloadAccountGen
    val sessionId = (payload["sessionId"] as? String)?.trim().orEmpty()

    val retiredFloor = retiredWatchAccountGenFloorLocked(prefs, producerNodeId)
    val genKey = if (effectiveWatchGen > 0L) watchGenMapKey(producerNodeId, effectiveWatchGen) else ""
    val genOwner = if (genKey.isNotEmpty()) {
      readBoundedStringMapLocked(prefs, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY)[genKey]
    } else {
      null
    }
    val sessOwner = if (sessionId.isNotEmpty()) {
      readBoundedStringMapLocked(prefs, KNOWN_WORKOUT_SESSION_OWNERS_KEY)[sessionId]
    } else {
      null
    }

    // Reject any conflicting or retired ownership signal BEFORE accepting any match.
    if (explicitOwner.isNotEmpty() && explicitOwner != activeOwner) return null
    if (effectiveWatchGen > 0L && effectiveWatchGen <= retiredFloor) return null
    if (!genOwner.isNullOrEmpty() && genOwner != activeOwner) return null
    if (!sessOwner.isNullOrEmpty() && sessOwner != activeOwner) return null

    val positiveMatch =
      explicitOwner == activeOwner ||
        genOwner == activeOwner ||
        sessOwner == activeOwner
    if (!positiveMatch && prefs.getBoolean(HR_OWNER_SWITCH_OCCURRED_KEY, false)) {
      return null
    }

    if (effectiveWatchGen > 0L) {
      val editor = prefs.edit()
      var mutated = false
      if (positiveMatch && genOwner.isNullOrEmpty()) {
        val genOwners = readBoundedStringMapLocked(prefs, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY)
        genOwners[genKey] = activeOwner
        writeBoundedStringMapLocked(editor, WATCH_ACCOUNT_GEN_OWNER_MAP_KEY, genOwners)
        mutated = true
      }
      if (recordMaxObservedWatchAccountGenLocked(prefs, editor, producerNodeId, effectiveWatchGen)) {
        mutated = true
      }
      if (mutated) {
        editor.apply()
      }
    }
    return activeOwner
  }

  private suspend fun performHeadlessMedicationTaken(
    context: Context,
    clientId: String,
    entryDate: String,
    medicationId: String,
    scheduleId: String,
    taken: Boolean,
    skipped: Boolean,
    payloadOwner: String,
    rawJson: String?,
    expectedEpoch: Long? = null,
    watchTs: Long = 0L,
    watchSeq: Long = 0L,
    phoneOrder: Long = 0L
  ) {
    if (entryDate.isEmpty() || medicationId.isEmpty() || payloadOwner.isEmpty()) {
      removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
      return
    }
    val doseKey = medicationDoseKey(payloadOwner, entryDate, medicationId, scheduleId)
    val effectivePhoneOrder = if (phoneOrder > 0L) phoneOrder else resolveMedicationPhoneOrder(context, payloadOwner, clientId)
    val doseMutex = medicationDoseMutex(payloadOwner, entryDate, medicationId, scheduleId)
    doseMutex.withLock {
      withContext(Dispatchers.IO) {
        if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
          return@withContext
        }
        if (isMedicationDoseActionSuperseded(context, doseKey, clientId, watchTs, watchSeq, effectivePhoneOrder)) {
          removeCompletedHeadlessInbound(context, clientId, "medicationTaken", payloadOwner, rawJson, expectedEpoch)
          if (
            (expectedEpoch == null || deferredOwnerEpoch.get() == expectedEpoch) &&
            activeOwnerId(context) == payloadOwner
          ) {
            sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to true), durable = false)
          }
          return@withContext
        }
        val creds = acquireHeadlessCredentials(context, payloadOwner, expectedEpoch)
        if (creds == null) {
          if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
            return@withContext
          }
          if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          return@withContext
        }
        val encDate = URLEncoder.encode(entryDate, "UTF-8")
        val encMed = URLEncoder.encode(medicationId, "UTF-8")
        val (lStatus, lBody) = performHeadlessHttp(
          creds,
          "/api/v2/medications/entries?fromDate=$encDate&toDate=$encDate&medicationId=$encMed",
          "GET",
          null
        )
        if (lStatus == HEADLESS_HTTP_OWNER_RETIRED) {
          return@withContext
        }
        if (lStatus !in 200..299 || lBody.isNullOrBlank()) {
          if (lStatus == 400 || lStatus == 422) {
            removeCompletedHeadlessInbound(context, clientId, "medicationTaken", payloadOwner, rawJson, expectedEpoch)
            if (isHeadlessOwnerStillActive(context, creds)) {
              sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
            }
          } else if (rawJson != null) {
            enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          }
          return@withContext
        }
        if (!isHeadlessOwnerStillActive(context, creds)) {
          return@withContext
        }
        try {
          val entries = JSONArray(lBody)
          val asNeeded = scheduleId.isEmpty()
          var existing = findHeadlessMedicationDoseEntry(
            entries,
            medicationId,
            scheduleId,
            allowLegacyFallback = false
          )
          if (existing == null && !asNeeded && hasHeadlessLegacyMedicationEntry(entries, medicationId)) {
            val legacyDecision = resolveHeadlessLegacyMedicationFallback(
              creds = creds,
              entryDate = entryDate,
              medicationId = medicationId,
              scheduleId = scheduleId
            )
            when (legacyDecision) {
              HeadlessLegacyMedicationFallback.OWNER_RETIRED -> return@withContext
              HeadlessLegacyMedicationFallback.RETRY_LATER -> {
                if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
                  enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
                }
                return@withContext
              }
              HeadlessLegacyMedicationFallback.ALLOW_LEGACY -> {
                if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                existing = findHeadlessMedicationDoseEntry(
                  entries,
                  medicationId,
                  scheduleId,
                  allowLegacyFallback = true
                )
              }
              HeadlessLegacyMedicationFallback.DISALLOW_LEGACY -> {
                if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
              }
            }
          }
          val existingId = existing?.optString("id", "")?.takeIf { it.isNotEmpty() }
          val existingStatus = existing?.optString("status", "") ?: ""
          val isTaken = existingStatus == "taken" || existingStatus == "prn_taken"
          val isSkipped = existingStatus == "skipped"
          val wantSkip = skipped && !asNeeded
          val nowIso = Instant.ofEpochMilli(System.currentTimeMillis()).toString()

          val (wStatus, _) = when {
            !wantSkip && !taken -> {
              if (existingId != null && (isTaken || isSkipped)) {
                performHeadlessHttp(creds, "/api/v2/medications/entries/${Uri.encode(existingId)}", "DELETE", null)
              } else {
                200 to "{}"
              }
            }
            if (wantSkip) isSkipped else isTaken -> 200 to "{}"
            existingId != null -> {
              val targetSt = if (wantSkip) "skipped" else "taken"
              val body = JSONObject().apply {
                if (scheduleId.isNotEmpty()) put("schedule_id", scheduleId)
                put("status", targetSt)
                if (targetSt != "skipped") put("taken_at", nowIso)
              }
              performHeadlessHttp(creds, "/api/v2/medications/entries/${Uri.encode(existingId)}", "PUT", body)
            }
            else -> {
              val targetSt = if (asNeeded) "prn_taken" else if (wantSkip) "skipped" else "taken"
              val body = JSONObject().apply {
                put("medication_id", medicationId)
                if (scheduleId.isNotEmpty()) put("schedule_id", scheduleId)
                put("status", targetSt)
                put("entry_date", entryDate)
                if (targetSt != "skipped") put("taken_at", nowIso)
              }
              performHeadlessHttp(creds, "/api/v2/medications/entries", "POST", body)
            }
          }
          if (wStatus == HEADLESS_HTTP_OWNER_RETIRED) {
            return@withContext
          }
          if (wStatus in 200..299 || (!wantSkip && !taken && wStatus == 404)) {
            if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
            val watermarkSaved = recordSettledMedicationDoseWatermark(
              context = context,
              ownerId = payloadOwner,
              entryDate = entryDate,
              medicationId = medicationId,
              scheduleId = scheduleId,
              clientId = clientId,
              watchTs = watchTs,
              watchSeq = watchSeq,
              phoneOrder = effectivePhoneOrder,
              expectedEpoch = expectedEpoch
            )
            if (!watermarkSaved) {
              if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
              return@withContext
            }
            removeCompletedHeadlessInbound(context, clientId, "medicationTaken", payloadOwner, rawJson, expectedEpoch)
            val nextDoseStatus = when {
              wantSkip -> "skipped"
              taken -> "taken"
              else -> "pending"
            }
            sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to true), durable = false)
            patchCachedContextAfterHeadlessWrite(
              context = context,
              expectedOwner = payloadOwner,
              expectedGeneration = creds.generation,
              clientId = clientId,
              entryDate = entryDate,
              medicationDoseId = "$medicationId:$scheduleId",
              medicationStatus = nextDoseStatus
            )
            activeModule?.emitEvent(
              "onWatchServerSynced",
              mapOf("domain" to "medications", "ownerId" to payloadOwner, "entryDate" to entryDate)
            )
          } else if (wStatus == 400 || wStatus == 422) {
            removeCompletedHeadlessInbound(context, clientId, "medicationTaken", payloadOwner, rawJson, expectedEpoch)
            if (isHeadlessOwnerStillActive(context, creds)) {
              sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
            }
          } else if (rawJson != null) {
            enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          }
        } catch (_: Throwable) {
          if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        }
      }
    }
  }

  private suspend fun performHeadlessFastStart(
    context: Context,
    clientId: String,
    presetId: String,
    requestedStartedAt: Long?,
    payloadOwner: String,
    rawJson: String?,
    expectedEpoch: Long? = null
  ) {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
    val creds = acquireHeadlessCredentials(context, payloadOwner, expectedEpoch)
    if (creds == null) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    val readCachedFastRev: () -> Long = {
      synchronized(credentialsStateLock) {
        context.applicationContext
          .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .getLong(LAST_CACHED_FAST_REV_KEY, 0L)
      }
    }
    val settledStartOk = if (clientId.isNotEmpty()) {
      getSettledFastStartOutcome(context, payloadOwner, clientId)
    } else {
      null
    }
    if (settledStartOk != null) {
      if (settledStartOk) {
        val settledReadRev = readCachedFastRev()
        val (freshKnown, freshFast) = fetchFreshFastState(creds)
        if (!freshKnown) {
          if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
            enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          }
          if (isHeadlessOwnerStillActive(context, creds)) {
            scheduleHeadlessFastReconcile(
              context = context,
              ownerId = payloadOwner,
              expectedGeneration = creds.generation,
              clientId = clientId,
              queueType = "fastStart",
              expectedEpoch = expectedEpoch
            )
          }
          return
        }
        removeCompletedHeadlessInbound(context, clientId, "fastStart", payloadOwner, rawJson, expectedEpoch)
        clearInFlightForegroundFastStart(clientId, payloadOwner)
        if (!isHeadlessOwnerStillActive(context, creds)) return
        val settledPatchApplied = patchCachedContextAfterHeadlessWrite(
          context = context,
          expectedOwner = payloadOwner,
          expectedGeneration = creds.generation,
          clientId = clientId,
          updateFast = true,
          fastUpdate = freshFast,
          fastReadRev = settledReadRev,
          sendFastAckOnSuccess = true
        )
        if (!isHeadlessOwnerStillActive(context, creds)) return
        if (!settledPatchApplied) {
          drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
          if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
            enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          }
          if (isHeadlessOwnerStillActive(context, creds)) {
            scheduleHeadlessFastReconcile(
              context = context,
              ownerId = payloadOwner,
              expectedGeneration = creds.generation,
              clientId = clientId,
              queueType = "fastStart",
              expectedEpoch = expectedEpoch
            )
          }
          return
        }
        cancelHeadlessFastReconcile(payloadOwner, "fastStart", clientId)
        drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
      } else {
        removeCompletedHeadlessInbound(context, clientId, "fastStart", payloadOwner, rawJson, expectedEpoch)
        clearInFlightForegroundFastStart(clientId, payloadOwner)
        if (isHeadlessOwnerStillActive(context, creds)) {
          sendMessageOrTransfer(
            context,
            mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
            durable = false
          )
          drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
        }
      }
      return
    }
    val presetSpec = when (presetId) {
      "16-8" -> "16:8 Leangains" to 16.0
      "18-6" -> "18:6 Warrior" to 18.0
      "20-4" -> "20:4 Warrior" to 20.0
      "circumadian" -> "Circadian Rhythm" to 13.0
      "custom" -> "Custom Fast" to 12.0
      else -> null
    }
    if (presetSpec == null) {
      removeCompletedHeadlessInbound(context, clientId, "fastStart", payloadOwner, rawJson, expectedEpoch)
      clearInFlightForegroundFastStart(clientId, payloadOwner)
      if (isHeadlessOwnerStillActive(context, creds)) {
        sendMessageOrTransfer(
          context,
          buildFastAckPayload(
            clientId = clientId,
            ok = false,
            fastKnown = false,
            fast = null
          ),
          durable = false
        )
        drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
      }
      return
    }
    val (fastingType, hours) = presetSpec
    var fastReadRev = readCachedFastRev()
    val (cStatus, cBody) = performHeadlessHttp(creds, "/api/fasting/current", "GET", null)
    if (cStatus == HEADLESS_HTTP_OWNER_RETIRED) return
    if (cStatus !in 200..299 || cBody == null) {
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    val trimmed = cBody.trim()
    if (trimmed.isEmpty()) {
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    val existingManualFast: JSONObject? = if (trimmed == "null") {
      null
    } else {
      try {
        val currentObj = JSONObject(trimmed)
        if (currentObj.optBoolean("is_auto_calculated", false)) null else currentObj
      } catch (_: Throwable) {
        if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        return
      }
    }
    if (!isHeadlessOwnerStillActive(context, creds)) {
      return
    }
    val confirmedFastJson: JSONObject?
    var replayRefreshFailed = false
    var endedReplayFastId: String? = null
    var startSyncOutcome: String? = "confirmed"
    val isMatchingFastJsonForStart: (JSONObject, String, Long?) -> Boolean = { fastObj, cid, reqStartMs ->
      val cleanCid = cid.trim()
      val isUuidCid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        .matches(cleanCid)
      if (fastObj.has("client_id")) {
        val rowCid = if (!fastObj.isNull("client_id")) fastObj.optString("client_id", "").trim() else ""
        if (cleanCid.isNotEmpty() && isUuidCid) {
          rowCid.isNotEmpty() && rowCid.equals(cleanCid, ignoreCase = true)
        } else if (rowCid.isNotEmpty()) {
          cleanCid.isNotEmpty() && rowCid.equals(cleanCid, ignoreCase = true)
        } else if (reqStartMs != null && reqStartMs > 0L) {
          val sMs = fastObj.optString("start_time", "").trim().takeIf { it.isNotEmpty() }?.let { parseIsoMillis(it) }
          sMs != null && kotlin.math.abs(sMs - reqStartMs) <= 1_000L
        } else {
          false
        }
      } else if (reqStartMs != null && reqStartMs > 0L) {
        val sMs = fastObj.optString("start_time", "").trim().takeIf { it.isNotEmpty() }?.let { parseIsoMillis(it) }
        sMs != null && kotlin.math.abs(sMs - reqStartMs) <= 1_000L
      } else {
        false
      }
    }
    if (existingManualFast == null) {
      val startMs = requestedStartedAt?.takeIf { it > 0L } ?: System.currentTimeMillis()
      val targetMs = startMs + (hours * 3_600_000.0).toLong()
      val isUuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        .matches(clientId)
      val body = JSONObject()
        .put("start_time", Instant.ofEpochMilli(startMs).toString())
        .put("target_end_time", Instant.ofEpochMilli(targetMs).toString())
        .put("fasting_type", fastingType)
        .apply {
          if (isUuid) put("client_id", clientId)
        }
      fastReadRev = readCachedFastRev()
      val (sStatus, sBody) = performHeadlessHttp(creds, "/api/fasting/start", "POST", body)
      if (sStatus == HEADLESS_HTTP_OWNER_RETIRED) return
      if (sStatus !in 200..299) {
        if (sStatus == 400 || sStatus == 422) {
          removeCompletedHeadlessInbound(context, clientId, "fastStart", payloadOwner, rawJson, expectedEpoch)
          if (isHeadlessOwnerStillActive(context, creds)) {
            recordFastStartClientSettled(context, payloadOwner, clientId, ok = false)
            sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
            drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
          }
        } else if (rawJson != null) {
          enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        }
        return
      }
      val createdObj = try {
        sBody?.trim()?.takeIf { it.isNotEmpty() && it != "null" }?.let { JSONObject(it) }
      } catch (_: Throwable) {
        null
      }
      val isAlreadyEnded = createdObj != null && isTerminalFastJson(createdObj)
      if (isAlreadyEnded) {
        startSyncOutcome = "terminal"
      }
      if (isAlreadyEnded && createdObj != null && createdObj.has("id") && !createdObj.isNull("id")) {
        endedReplayFastId = createdObj.optString("id", "").trim().takeIf { it.isNotEmpty() }
      }
      val parsedCreatedFast = if (createdObj != null && !isAlreadyEnded) {
        toWatchFastJson(createdObj)
      } else {
        null
      }
      val needsCurrentRefresh = isAlreadyEnded || parsedCreatedFast == null
      confirmedFastJson = if (needsCurrentRefresh) {
        fastReadRev = readCachedFastRev()
        val (latestStatus, latestBody) = performHeadlessHttp(creds, "/api/fasting/current", "GET", null)
        if (latestStatus == HEADLESS_HTTP_OWNER_RETIRED) return
        if (!isHeadlessOwnerStillActive(context, creds)) return
        val latestTrimmed = latestBody?.trim()
        if (latestStatus in 200..299 && !latestTrimmed.isNullOrEmpty()) {
          if (latestTrimmed == "null") {
            if (!isAlreadyEnded) startSyncOutcome = "terminal"
            null
          } else {
            try {
              val latestObj = JSONObject(latestTrimmed)
              val parsedLatest = toWatchFastJson(latestObj)
              if (
                parsedLatest == null &&
                !latestObj.optBoolean("is_eating_window", false) &&
                !isTerminalFastJson(latestObj)
              ) {
                replayRefreshFailed = true
                if (!isAlreadyEnded) startSyncOutcome = null
              } else if (!isAlreadyEnded) {
                startSyncOutcome = when {
                  parsedLatest == null -> "terminal"
                  isMatchingFastJsonForStart(latestObj, clientId, startMs) -> "confirmed"
                  else -> "superseded"
                }
              }
              parsedLatest
            } catch (_: Throwable) {
              replayRefreshFailed = true
              if (!isAlreadyEnded) startSyncOutcome = null
              null
            }
          }
        } else {
          replayRefreshFailed = true
          if (!isAlreadyEnded) startSyncOutcome = null
          null
        }
      } else {
        parsedCreatedFast
      }
    } else {
      val parsedExisting = toWatchFastJson(existingManualFast)
      if (
        parsedExisting == null &&
        !existingManualFast.optBoolean("is_eating_window", false) &&
        !isTerminalFastJson(existingManualFast)
      ) {
        if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        return
      }
      if (parsedExisting == null || !isMatchingFastJsonForStart(existingManualFast, clientId, requestedStartedAt)) {
        startSyncOutcome = "superseded"
      }
      confirmedFastJson = parsedExisting
    }
    removeCompletedHeadlessInbound(context, clientId, "fastStart", payloadOwner, rawJson, expectedEpoch)
    if (!isHeadlessOwnerStillActive(context, creds)) return
    recordFastStartClientSettled(context, payloadOwner, clientId, ok = true)
    var fastAckSent = if (!replayRefreshFailed) {
      patchCachedContextAfterHeadlessWrite(
        context = context,
        expectedOwner = payloadOwner,
        expectedGeneration = creds.generation,
        clientId = clientId,
        updateFast = true,
        fastUpdate = confirmedFastJson,
        fastReadRev = fastReadRev,
        sendFastAckOnSuccess = true
      )
    } else {
      false
    }
    if (!replayRefreshFailed && !fastAckSent && isHeadlessOwnerStillActive(context, creds)) {
      val reconcileRev = readCachedFastRev()
      val (freshKnown, freshFast) = fetchFreshFastState(creds)
      if (freshKnown && isHeadlessOwnerStillActive(context, creds)) {
        fastAckSent = patchCachedContextAfterHeadlessWrite(
          context = context,
          expectedOwner = payloadOwner,
          expectedGeneration = creds.generation,
          clientId = clientId,
          updateFast = true,
          fastUpdate = freshFast,
          fastReadRev = reconcileRev,
          sendFastAckOnSuccess = true
        )
      }
    }
    if (!fastAckSent && endedReplayFastId != null && isHeadlessOwnerStillActive(context, creds)) {
      invalidateCachedEndedFastIfMatches(
        context = context,
        expectedOwner = payloadOwner,
        expectedGeneration = creds.generation,
        endedFastId = endedReplayFastId
      )
    }
    if (!isHeadlessOwnerStillActive(context, creds)) return
    val startSyncEvent = mutableMapOf<String, Any?>("domain" to "fasting", "ownerId" to payloadOwner)
    if (clientId.isNotEmpty()) startSyncEvent["clientId"] = clientId
    if (startSyncOutcome != null) startSyncEvent["fastStartOutcome"] = startSyncOutcome
    val confirmedFastId = if (startSyncOutcome == "confirmed") {
      confirmedFastJson?.optString("id", "")?.trim()?.takeIf { it.isNotEmpty() }
    } else {
      null
    }
    if (confirmedFastId != null) startSyncEvent["fastId"] = confirmedFastId
    activeModule?.emitEvent("onWatchServerSynced", startSyncEvent)
    drainQueuedFastEndsForOwner(context, payloadOwner, expectedEpoch)
    if (fastAckSent) {
      cancelHeadlessFastReconcile(payloadOwner, "fastStart", clientId)
    } else {
      if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
        enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      }
      if (isHeadlessOwnerStillActive(context, creds)) {
        scheduleHeadlessFastReconcile(
          context = context,
          ownerId = payloadOwner,
          expectedGeneration = creds.generation,
          clientId = clientId,
          queueType = "fastStart",
          expectedEpoch = expectedEpoch
        )
      }
    }
  }

  internal suspend fun drainQueuedFastEndsForOwnerUnderMutex(context: Context, payloadOwner: String) {
    if (payloadOwner.isEmpty()) return
    val appCtx = context.applicationContext
    val drainEpoch = deferredOwnerEpoch.get()
    val fastMutex = fastOwnerMutex(payloadOwner)
    fastMutex.withLock {
      withContext(Dispatchers.IO) {
        if (deferredOwnerEpoch.get() != drainEpoch) return@withContext
        drainQueuedFastEndsForOwner(appCtx, payloadOwner, expectedEpoch = drainEpoch)
      }
    }
  }

  private suspend fun drainQueuedFastEndsForOwner(
    context: Context,
    payloadOwner: String,
    expectedEpoch: Long? = null
  ) {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
    val queuedEnds = peekQueuedFastEndsForOwnerIfNoQueuedStart(context, payloadOwner)
    for (endRaw in queuedEnds) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
      val map = try {
        jsonObjectToMap(JSONObject(endRaw))
      } catch (_: Throwable) {
        continue
      }
      val endClientId = map["clientId"] as? String ?: ""
      val endFastId = (map["fastId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
      val endRequestedStartedAt = asDouble(map["startedAt"])?.toLong()?.takeIf { it > 0L }
      val endRequestedEndedAt = asDouble(map["endedAt"])?.toLong()?.takeIf { it > 0L }
      performHeadlessFastEnd(
        context = context,
        clientId = endClientId,
        requestedFastId = endFastId,
        requestedStartedAt = endRequestedStartedAt,
        requestedEndedAt = endRequestedEndedAt,
        payloadOwner = payloadOwner,
        rawJson = endRaw,
        expectedEpoch = expectedEpoch
      )
    }
  }

  private suspend fun performHeadlessFastEnd(
    context: Context,
    clientId: String,
    requestedFastId: String?,
    requestedStartedAt: Long?,
    requestedEndedAt: Long?,
    payloadOwner: String,
    rawJson: String?,
    expectedEpoch: Long? = null
  ) {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
    val creds = acquireHeadlessCredentials(context, payloadOwner, expectedEpoch)
    if (creds == null) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    val readCachedFastRev: () -> Long = {
      synchronized(credentialsStateLock) {
        context.applicationContext
          .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .getLong(LAST_CACHED_FAST_REV_KEY, 0L)
      }
    }
    suspend fun finishFastEndWithReconciliation(
      initialFast: JSONObject?,
      observedFastRev: Long
    ) {
      removeCompletedHeadlessInbound(context, clientId, "fastEnd", payloadOwner, rawJson, expectedEpoch)
      if (!isHeadlessOwnerStillActive(context, creds)) return
      recordFastEndClientSettled(context, payloadOwner, clientId, initialFast)
      var endAckSent = patchCachedContextAfterHeadlessWrite(
        context = context,
        expectedOwner = payloadOwner,
        expectedGeneration = creds.generation,
        clientId = clientId,
        updateFast = true,
        fastUpdate = initialFast,
        fastReadRev = observedFastRev,
        sendFastAckOnSuccess = true
      )
      if (!endAckSent && isHeadlessOwnerStillActive(context, creds)) {
        val reconcileRev = readCachedFastRev()
        val (freshKnown, freshFast) = fetchFreshFastState(creds)
        if (freshKnown && isHeadlessOwnerStillActive(context, creds)) {
          endAckSent = patchCachedContextAfterHeadlessWrite(
            context = context,
            expectedOwner = payloadOwner,
            expectedGeneration = creds.generation,
            clientId = clientId,
            updateFast = true,
            fastUpdate = freshFast,
            fastReadRev = reconcileRev,
            sendFastAckOnSuccess = true
          )
        }
      }
      if (!isHeadlessOwnerStillActive(context, creds)) return
      activeModule?.emitEvent("onWatchServerSynced", mapOf("domain" to "fasting", "ownerId" to payloadOwner))
      if (endAckSent) {
        cancelHeadlessFastReconcile(payloadOwner, "fastEnd", clientId)
      } else {
        if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
          enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        }
        if (isHeadlessOwnerStillActive(context, creds)) {
          scheduleHeadlessFastReconcile(
            context = context,
            ownerId = payloadOwner,
            expectedGeneration = creds.generation,
            clientId = clientId,
            queueType = "fastEnd",
            expectedEpoch = expectedEpoch
          )
        }
      }
    }
    val settledOutcome = if (clientId.isNotEmpty()) {
      getSettledFastEndOutcome(context, payloadOwner, clientId)
    } else {
      null
    }
    if (settledOutcome != null) {
      val settledReadRev = readCachedFastRev()
      val (freshKnown, freshFast) = fetchFreshFastState(creds)
      if (!freshKnown) {
        if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
          enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        }
        if (isHeadlessOwnerStillActive(context, creds)) {
          scheduleHeadlessFastReconcile(
            context = context,
            ownerId = payloadOwner,
            expectedGeneration = creds.generation,
            clientId = clientId,
            queueType = "fastEnd",
            expectedEpoch = expectedEpoch
          )
        }
        return
      }
      removeCompletedHeadlessInbound(context, clientId, "fastEnd", payloadOwner, rawJson, expectedEpoch)
      if (!isHeadlessOwnerStillActive(context, creds)) return
      val settledAckSent = patchCachedContextAfterHeadlessWrite(
        context = context,
        expectedOwner = payloadOwner,
        expectedGeneration = creds.generation,
        clientId = clientId,
        updateFast = true,
        fastUpdate = freshFast,
        fastReadRev = settledReadRev,
        sendFastAckOnSuccess = true
      )
      if (!isHeadlessOwnerStillActive(context, creds)) return
      if (settledAckSent) {
        cancelHeadlessFastReconcile(payloadOwner, "fastEnd", clientId)
      } else {
        if (rawJson != null) {
          enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        }
        scheduleHeadlessFastReconcile(
          context = context,
          ownerId = payloadOwner,
          expectedGeneration = creds.generation,
          clientId = clientId,
          queueType = "fastEnd",
          expectedEpoch = expectedEpoch
        )
      }
      return
    }
    if (hasQueuedFastStartForOwner(context, payloadOwner)) {
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    var fastReadRev = readCachedFastRev()
    val (cStatus, cBody) = performHeadlessHttp(creds, "/api/fasting/current", "GET", null)
    if (cStatus == HEADLESS_HTTP_OWNER_RETIRED) return
    if (cStatus !in 200..299 || cBody == null) {
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    val trimmed = cBody.trim()
    if (trimmed.isEmpty()) {
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }
    var settledFastJson: JSONObject? = null
    if (trimmed != "null") {
      try {
        val obj = JSONObject(trimmed)
        if (obj.optBoolean("is_auto_calculated", false)) {
          if (!obj.optBoolean("is_eating_window", false)) {
            val calculatedFast = toWatchFastJson(obj)
            if (calculatedFast == null) {
              if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
              return
            }
            settledFastJson = calculatedFast
          }
        } else {
          val id = if (obj.has("id") && !obj.isNull("id")) obj.optString("id", "").trim() else ""
          val startTime = if (obj.has("start_time") && !obj.isNull("start_time")) obj.optString("start_time", "").trim() else ""
          if (id.isEmpty() || startTime.isEmpty()) {
            if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
            return
          }
          val serverStartedAtMs = parseIsoMillis(startTime)
          if (requestedFastId.isNullOrEmpty() && requestedStartedAt == null) {
            removeCompletedHeadlessInbound(context, clientId, "fastEnd", payloadOwner, rawJson, expectedEpoch)
            if (isHeadlessOwnerStillActive(context, creds)) {
              sendMessageOrTransfer(
                context,
                mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
                durable = false
              )
            }
            return
          }
          val staleReplay = if (!requestedFastId.isNullOrEmpty()) {
            id != requestedFastId
          } else {
            val expectedStartedAt = requestedStartedAt!!
            serverStartedAtMs == null ||
              kotlin.math.abs(serverStartedAtMs - expectedStartedAt) > 1_000L ||
              (requestedEndedAt != null && requestedEndedAt > 0L && serverStartedAtMs > requestedEndedAt)
          }
          if (staleReplay) {
            val activeWatchFast = toWatchFastJson(obj)
            if (
              activeWatchFast == null &&
              !obj.optBoolean("is_eating_window", false) &&
              !isTerminalFastJson(obj)
            ) {
              if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
              return
            }
            finishFastEndWithReconciliation(activeWatchFast, fastReadRev)
            return
          }
          if (!isHeadlessOwnerStillActive(context, creds)) {
            return
          }
          val rawEndMs = requestedEndedAt?.takeIf { it > 0L } ?: System.currentTimeMillis()
          val safeEndMs = if (serverStartedAtMs != null && rawEndMs < serverStartedAtMs) {
            serverStartedAtMs
          } else {
            rawEndMs
          }
          val body = JSONObject()
            .put("id", id)
            .put("start_time", startTime)
            .put("end_time", Instant.ofEpochMilli(safeEndMs).toString())
          val (eStatus, _) = performHeadlessHttp(creds, "/api/fasting/end", "POST", body)
          if (eStatus == HEADLESS_HTTP_OWNER_RETIRED) return
          if (eStatus !in 200..299) {
            if (eStatus == 400 || eStatus == 422) {
              removeCompletedHeadlessInbound(context, clientId, "fastEnd", payloadOwner, rawJson, expectedEpoch)
              if (isHeadlessOwnerStillActive(context, creds)) {
                sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
              }
            } else if (rawJson != null) {
              enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
            }
            return
          }
          fastReadRev = readCachedFastRev()
          val (freshKnown, freshFast) = fetchFreshFastState(creds)
          if (!isHeadlessOwnerStillActive(context, creds)) return
          if (!freshKnown) {
            removeCompletedHeadlessInbound(context, clientId, "fastEnd", payloadOwner, rawJson, expectedEpoch)
            if (!isHeadlessOwnerStillActive(context, creds)) return
            recordFastEndClientSettled(context, payloadOwner, clientId, null)
            activeModule?.emitEvent("onWatchServerSynced", mapOf("domain" to "fasting", "ownerId" to payloadOwner))
            if (rawJson != null && isHeadlessOwnerStillActive(context, creds)) {
              enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
            }
            if (isHeadlessOwnerStillActive(context, creds)) {
              scheduleHeadlessFastReconcile(
                context = context,
                ownerId = payloadOwner,
                expectedGeneration = creds.generation,
                clientId = clientId,
                queueType = "fastEnd",
                expectedEpoch = expectedEpoch
              )
            }
            return
          }
          settledFastJson = freshFast
        }
      } catch (_: Throwable) {
        if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
        return
      }
    }
    finishFastEndWithReconciliation(settledFastJson, fastReadRev)
  }

  private fun sessionNeedsPresetTargets(sessionObj: JSONObject): Boolean {
    val exercises = sessionObj.optJSONArray("exercises") ?: return true
    if (exercises.length() == 0) return true
    var sawAnySet = false
    for (i in 0 until exercises.length()) {
      val ex = exercises.optJSONObject(i) ?: continue
      val sets = ex.optJSONArray("sets") ?: continue
      for (sIdx in 0 until sets.length()) {
        val s = sets.optJSONObject(sIdx) ?: continue
        sawAnySet = true
        val hasTarget =
          (s.has("reps") && !s.isNull("reps")) ||
            (s.has("weight") && !s.isNull("weight")) ||
            (s.has("duration") && !s.isNull("duration")) ||
            (s.has("distance") && !s.isNull("distance"))
        if (!hasTarget) return true
      }
    }
    return !sawAnySet
  }

  private suspend fun performHeadlessWorkoutStart(
    context: Context,
    presetIdStr: String,
    payloadOwner: String,
    rawJson: String?,
    preMintedSessionId: String? = null,
    accountGen: Long? = null,
    expectedEpoch: Long? = null,
    skipInitialSessionLookup: Boolean = false,
    producerNodeId: String = ""
  ) {
    if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
    val cleanPreMintedId = preMintedSessionId?.trim()?.takeIf { it.isNotEmpty() }
    val presetId = presetIdStr.toIntOrNull()
    if (cleanPreMintedId == null && presetId == null) {
      removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
      return
    }

    val creds = acquireHeadlessCredentials(context, payloadOwner, expectedEpoch)
    if (creds == null) {
      if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) return
      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      return
    }

    var recoveredSessionObj: JSONObject? = null
    if (cleanPreMintedId != null && !skipInitialSessionLookup) {
      val (existingStatus, existingBody) = performHeadlessHttp(
        creds,
        "/api/exercise-preset-entries/${Uri.encode(cleanPreMintedId)}",
        "GET",
        null
      )
      when {
        existingStatus in 200..299 && !existingBody.isNullOrBlank() -> {
          recoveredSessionObj = try {
            JSONObject(existingBody).takeIf { it.optString("id", "").isNotEmpty() }
          } catch (_: Throwable) {
            null
          }
          if (recoveredSessionObj == null) {
            if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
            return
          }
        }
        existingStatus == HEADLESS_HTTP_OWNER_RETIRED -> {
          return
        }
        existingStatus == 404 -> {
          // Session was not created yet; proceed to preset GET + POST below.
        }
        existingStatus in 400..499 && existingStatus != 408 && existingStatus != 429 -> {
          removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
          return
        }
        else -> {
          if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          return
        }
      }
    }

    if (recoveredSessionObj == null && presetId == null) {
      removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
      return
    }

    val (pStatus, pBody) = if (presetId != null) {
      performHeadlessHttp(
        creds,
        "/api/workout-presets/$presetId",
        "GET",
        null
      )
    } else {
      404 to null
    }
    if (pStatus == HEADLESS_HTTP_OWNER_RETIRED) return
    if (recoveredSessionObj == null && (pStatus !in 200..299 || pBody.isNullOrBlank())) {
      if (pStatus !in 400..499 || pStatus == 408 || pStatus == 429) {
        if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      } else {
        removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
      }
      return
    }
    if (!isHeadlessOwnerStillActive(context, creds)) {
      return
    }
    fun enqueueWorkoutRecovery(sessionIdForRecovery: String?) {
      val cleanId = sessionIdForRecovery?.trim()?.takeIf { it.isNotEmpty() }
      if (cleanId != null) {
        if (cleanPreMintedId != null && cleanPreMintedId == cleanId && rawJson != null) {
          enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
          return
        }
        val recoveryJson = try {
          (if (!rawJson.isNullOrEmpty()) JSONObject(rawJson) else JSONObject())
            .put("type", "workoutStartRequested")
            .put("presetId", presetIdStr)
            .put("serverId", payloadOwner)
            .put("sessionId", cleanId)
            .apply {
              if (accountGen != null && accountGen > 0L) {
                put("accountGen", accountGen)
              }
            }
            .toString()
        } catch (_: Throwable) {
          rawJson
        }
        if (recoveryJson != null) {
          val saved = enqueueInboundOrDeferRetry(context, recoveryJson, expectedEpoch)
          if (saved && rawJson != null && recoveryJson != rawJson && cleanPreMintedId != cleanId) {
            removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
          }
        }
      } else if (rawJson != null) {
        enqueueInboundOrDeferRetry(context, rawJson, expectedEpoch)
      }
    }

    var recoverySessionId: String? = cleanPreMintedId
    try {
      val presetObj = if (pStatus in 200..299 && !pBody.isNullOrBlank()) {
        try {
          JSONObject(pBody)
        } catch (_: Throwable) {
          null
        }
      } else {
        null
      }
      if (recoveredSessionObj == null && presetObj == null) {
        enqueueWorkoutRecovery(recoverySessionId)
        return
      }
      if (
        recoveredSessionObj != null &&
        presetObj == null &&
        presetId != null &&
        sessionNeedsPresetTargets(recoveredSessionObj) &&
        (pStatus !in 400..499 || pStatus == 408 || pStatus == 429)
      ) {
        enqueueWorkoutRecovery(recoverySessionId)
        return
      }
      val presetName = presetObj?.optString("name", "")?.takeIf { it.isNotBlank() }
        ?: recoveredSessionObj?.optString("name", "")?.takeIf { it.isNotBlank() }
        ?: "Workout"
      val workoutFormat = recoveredSessionObj?.optString("workout_format", "")?.takeIf { it.isNotBlank() }
        ?: presetObj?.optString("workout_format", "")?.takeIf { it.isNotBlank() }
        ?: "standard"
      val timeCapSec = when {
        recoveredSessionObj != null && recoveredSessionObj.has("time_cap_seconds") && !recoveredSessionObj.isNull("time_cap_seconds") ->
          recoveredSessionObj.optInt("time_cap_seconds")
        presetObj != null && presetObj.has("time_cap_seconds") && !presetObj.isNull("time_cap_seconds") ->
          presetObj.optInt("time_cap_seconds")
        else -> null
      }
      val presetExArr = presetObj?.optJSONArray("exercises") ?: JSONArray()

      val reqExArr = JSONArray()
      val plannedTargetsByEx = mutableListOf<Map<Int, JSONObject>>()
      val plannedSetsByExOccurrence = HashMap<String, Map<Int, JSONObject>>()
      val presetExOccurrences = HashMap<String, Int>()
      val presetSupersetGroups = mutableListOf<Int?>()

      for (i in 0 until presetExArr.length()) {
        val pEx = presetExArr.optJSONObject(i) ?: continue
        val exId = pEx.optString("exercise_id", "").trim()
        if (exId.isEmpty()) continue
        val occ = presetExOccurrences.getOrDefault(exId, 0)
        presetExOccurrences[exId] = occ + 1
        val modality = pEx.optString("modality", "")
        val category = pEx.optString("category", "")
        val isCardio = modality == "duration_distance" || category.equals("Cardio", ignoreCase = true)

        val pSets = pEx.optJSONArray("sets") ?: JSONArray()
        val reqSets = JSONArray()
        val setsByNumber = LinkedHashMap<Int, JSONObject>()

        if (pSets.length() == 0) {
          val sObj = JSONObject().apply {
            put("set_number", 1)
            put("set_type", "normal")
            put("rest_time", if (isCardio) 0 else 90)
          }
          reqSets.put(sObj)
          setsByNumber[1] = JSONObject()
        } else {
          for (sIdx in 0 until pSets.length()) {
            val ps = pSets.optJSONObject(sIdx) ?: continue
            val setNum = if (ps.has("set_number") && !ps.isNull("set_number")) {
              ps.optInt("set_number").takeIf { it > 0 } ?: (sIdx + 1)
            } else {
              sIdx + 1
            }
            val restSec = if (isCardio) 0 else if (ps.has("rest_time") && !ps.isNull("rest_time")) ps.optInt("rest_time", 90) else 90
            val sObj = JSONObject().apply {
              put("set_number", setNum)
              put("set_type", ps.optString("set_type", "normal").ifBlank { "normal" })
              put("rest_time", restSec)
              if (ps.has("notes") && !ps.isNull("notes")) put("notes", ps.optString("notes"))
            }
            reqSets.put(sObj)
            setsByNumber[setNum] = ps
          }
        }
        plannedTargetsByEx.add(setsByNumber)
        plannedSetsByExOccurrence["$exId#$occ"] = setsByNumber
        val supersetGroup = if (pEx.has("superset_group") && !pEx.isNull("superset_group")) {
          pEx.optInt("superset_group")
        } else null
        presetSupersetGroups.add(supersetGroup)
        val reqEx = JSONObject().apply {
          put("exercise_id", exId)
          put("sort_order", i)
          put("duration_minutes", 0)
          if (supersetGroup != null) {
            put("superset_group", supersetGroup)
          }
          put("sets", reqSets)
        }
        reqExArr.put(reqEx)
      }

      val isRecovered = recoveredSessionObj != null
      val sessionObj: JSONObject = if (recoveredSessionObj != null) {
          recoveredSessionObj
        } else {
          if (reqExArr.length() == 0 || presetId == null) {
            removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
            return
          }
          val createSessionId = cleanPreMintedId ?: UUID.randomUUID().toString()
          val createReq = JSONObject().apply {
            put("id", createSessionId)
            put("name", presetName)
            put("entry_date", LocalDate.now().toString())
            put("source", "sparky")
            put("workout_preset_id", presetId)
            put("exercises", reqExArr)
          }

          val (cStatus, cBody) = performHeadlessHttp(
            creds,
            "/api/exercise-preset-entries/",
            "POST",
            createReq
          )
          if (cStatus == HEADLESS_HTTP_OWNER_RETIRED) return
          if (cStatus in 200..299) {
            recoverySessionId = createSessionId
            if (cBody.isNullOrBlank()) {
              enqueueWorkoutRecovery(recoverySessionId)
              return
            }
          } else {
            if (cStatus !in 400..499 || cStatus == 408 || cStatus == 429) {
              recoverySessionId = createSessionId
              enqueueWorkoutRecovery(recoverySessionId)
            } else {
              removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
            }
            return
          }
          if (!isHeadlessOwnerStillActive(context, creds)) return
          JSONObject(cBody).also { created ->
            created.optString("id", "").trim().takeIf { it.isNotEmpty() }?.let {
              recoverySessionId = it
            }
          }
        }

        val sessionId = sessionObj.optString("id", "").trim().ifEmpty { recoverySessionId ?: "" }
        if (sessionId.isEmpty()) {
          enqueueWorkoutRecovery(recoverySessionId)
          return
        }
        recoverySessionId = sessionId
        val sessionExercises = sessionObj.optJSONArray("exercises") ?: JSONArray()

        data class HeadlessBuiltExercise(
          val supersetGroup: Int?,
          val watchSets: List<MutableMap<String, Any?>>,
          val exMap: MutableMap<String, Any?>
        )

        val builtExercises = mutableListOf<HeadlessBuiltExercise>()
        val sessionExOccurrences = HashMap<String, Int>()

        for (i in 0 until sessionExercises.length()) {
          val sEx = sessionExercises.optJSONObject(i) ?: continue
          val entryId = sEx.optString("id", "")
          val snap = sEx.optJSONObject("exercise_snapshot")
          val sExId = sEx.optString("exercise_id", "").trim().ifEmpty {
            snap?.optString("id", "")?.trim() ?: ""
          }
          val sOcc = if (sExId.isNotEmpty()) {
            val cur = sessionExOccurrences.getOrDefault(sExId, 0)
            sessionExOccurrences[sExId] = cur + 1
            cur
          } else {
            -1
          }
          val exName = snap?.optString("name")?.takeIf { it.isNotBlank() } ?: "Exercise"
          val modality = snap?.optString("modality") ?: ""
          val isBodyweight = modality == "bodyweight_reps"
          val isTimed = modality == "duration" || modality == "duration_distance" || modality == "weight_duration"
          val isCarry = modality == "weight_distance"
          val isWeightedTimed = modality == "weight_duration"
          val supersetGroup = if (sEx.has("superset_group") && !sEx.isNull("superset_group")) {
            sEx.optInt("superset_group")
          } else if (!isRecovered) {
            presetSupersetGroups.getOrNull(i)
          } else {
            null
          }

          val sSets = sEx.optJSONArray("sets") ?: JSONArray()
          val plannedSetsByNum: Map<Int, JSONObject> = if (sExId.isNotEmpty() && sOcc >= 0) {
            plannedSetsByExOccurrence["$sExId#$sOcc"] ?: emptyMap()
          } else if (!isRecovered) {
            plannedTargetsByEx.getOrNull(i) ?: emptyMap()
          } else {
            emptyMap()
          }
          val watchSets = mutableListOf<MutableMap<String, Any?>>()

          for (sIdx in 0 until sSets.length()) {
            val ss = sSets.optJSONObject(sIdx) ?: continue
            val setId = ss.opt("id")?.toString() ?: continue
            val setNum = if (ss.has("set_number") && !ss.isNull("set_number")) {
              ss.optInt("set_number").takeIf { it > 0 } ?: (sIdx + 1)
            } else {
              sIdx + 1
            }
            val planned = plannedSetsByNum[setNum]
            val targetReps = when {
              ss.has("reps") && !ss.isNull("reps") -> ss.optInt("reps")
              planned != null && planned.has("reps") && !planned.isNull("reps") -> planned.optInt("reps")
              else -> null
            }
            val targetWeightKg = when {
              ss.has("weight") && !ss.isNull("weight") -> ss.optDouble("weight")
              planned != null && planned.has("weight") && !planned.isNull("weight") -> planned.optDouble("weight")
              else -> null
            }
            val targetDurationSec = when {
              ss.has("duration") && !ss.isNull("duration") -> ss.optInt("duration")
              planned != null && planned.has("duration") && !planned.isNull("duration") -> planned.optInt("duration")
              else -> null
            }
            val targetDistanceKm = when {
              ss.has("distance") && !ss.isNull("distance") -> ss.optDouble("distance")
              planned != null && planned.has("distance") && !planned.isNull("distance") -> planned.optDouble("distance")
              else -> null
            }
            val restSeconds = if (ss.has("rest_time") && !ss.isNull("rest_time")) ss.optInt("rest_time", 0) else 0
            val setType = ss.optString("set_type", "normal")

            val setMap = mutableMapOf<String, Any?>(
              "setId" to setId,
              "targetReps" to targetReps,
              "targetWeightKg" to targetWeightKg,
              "targetDurationSec" to targetDurationSec,
              "targetDistanceKm" to targetDistanceKm,
              "restSeconds" to restSeconds,
              "restAfterSeconds" to restSeconds,
              "setType" to setType
            )
            if (isTimed) setMap["timed"] = true
            if (isCarry) setMap["carry"] = true
            if (isWeightedTimed) setMap["weighted"] = true
            watchSets.add(setMap)
          }

          val exMap = mutableMapOf<String, Any?>(
            "exerciseEntryId" to entryId,
            "name" to exName,
            "bodyweight" to isBodyweight,
            "sets" to watchSets
          )
          snap?.optJSONArray("equipment")?.optString(0)?.takeIf { it.isNotBlank() }?.let {
            exMap["equipment"] = it
          }
          snap?.optJSONArray("primary_muscles")?.optString(0)?.takeIf { it.isNotBlank() }?.let {
            exMap["muscle"] = it
          }
          val imageId = snap?.optString("id")?.takeIf { it.isNotBlank() }
          val imagesArr = snap?.optJSONArray("images")
          if (imageId != null && imagesArr != null && imagesArr.length() > 0) {
            exMap["imageKey"] = imageId
            exMap["imageCount"] = minOf(imagesArr.length(), 2)
          }
          builtExercises.add(HeadlessBuiltExercise(supersetGroup, watchSets, exMap))
        }
        if (builtExercises.isEmpty() || builtExercises.all { it.watchSets.isEmpty() }) {
          enqueueWorkoutRecovery(sessionId)
          return
        }

        // Mirror getSupersetRuns + buildStepsFromSession on the phone: identify
        // adjacent runs of 2+ exercises sharing a non-null superset_group, assign
        // 0-based supersetRun indices, interleave setOrder round-robin, and set
        // restSeconds to 0 inside a superset round (groupRest before each round).
        val setOrder = mutableListOf<String>()
        var nextSupersetRun = 0
        var idx = 0
        while (idx < builtExercises.size) {
          val current = builtExercises[idx]
          val group = current.supersetGroup
          if (group != null) {
            var end = idx + 1
            while (end < builtExercises.size && builtExercises[end].supersetGroup == group) {
              end += 1
            }
            if (end - idx >= 2) {
              val runIdx = nextSupersetRun++
              val members = builtExercises.subList(idx, end)
              for (member in members) {
                member.exMap["supersetRun"] = runIdx
              }
              val roundCount = members.maxOfOrNull { it.watchSets.size } ?: 0
              for (round in 0 until roundCount) {
                val groupRest = (members[0].watchSets.getOrNull(round)?.get("restAfterSeconds") as? Int) ?: 90
                var firstInRound = true
                for (member in members) {
                  val setMap = member.watchSets.getOrNull(round) ?: continue
                  val isDrop = (setMap["setType"] as? String).equals("drop", ignoreCase = true)
                  setMap["restSeconds"] = if (isDrop) 0 else if (firstInRound) groupRest else 0
                  firstInRound = false
                  setOrder.add(setMap["setId"] as String)
                }
              }
              idx = end
              continue
            }
          }
          for (setMap in current.watchSets) {
            val ownRest = (setMap["restAfterSeconds"] as? Int) ?: 0
            val isDrop = (setMap["setType"] as? String).equals("drop", ignoreCase = true)
            setMap["restSeconds"] = if (isDrop) 0 else ownRest
            setOrder.add(setMap["setId"] as String)
          }
          idx += 1
        }
        val watchExercises = builtExercises.map { it.exMap }

        val nowMs = System.currentTimeMillis()
        val nowIso = Instant.ofEpochMilli(nowMs).toString()
        val sessionStartedAt =
          sessionObj.optString("start_time", "").trim().takeIf { it.isNotEmpty() }
            ?: sessionObj.optString("created_at", "").trim().takeIf { it.isNotEmpty() }
            ?: nowIso
        val startPayload = mutableMapOf<String, Any?>(
          "type" to "workoutStart",
          "sessionId" to sessionId,
          "ownerId" to payloadOwner,
          "workoutName" to sessionObj.optString("name", presetName),
          "exercises" to watchExercises,
          "setOrder" to setOrder,
          "workoutFormat" to workoutFormat,
          "startedAt" to sessionStartedAt,
          "armedAt" to nowIso,
          "fromPreset" to true
        )
        if (accountGen != null && accountGen > 0L) {
          startPayload["accountGen"] = accountGen
        }
        if (timeCapSec != null) {
          startPayload["timeCapSeconds"] = timeCapSec
        }
        if (!isHeadlessOwnerStillActive(context, creds)) return
        recordWatchWorkoutStartAssociation(
          context = context,
          sessionId = sessionId,
          ownerId = payloadOwner,
          watchAccountGen = accountGen ?: 0L,
          producerNodeId = producerNodeId
        )
        val transferResult = sendMessageOrTransfer(context, startPayload, durable = true, slotKey = "latest")
        if (transferResult.durableQueued) {
          removeQueuedWorkoutRecovery(context, sessionId, payloadOwner, expectedEpoch = expectedEpoch)
          removeHeadlessPersistedInbound(context, rawJson, expectedEpoch)
        } else {
          enqueueWorkoutRecovery(sessionId)
        }
        if (!transferResult.liveSent && !transferResult.durableQueued) {
          return
        }
        lastWorkoutArmedAtMs.set(nowMs)
        launchWatchApp(context, "workout")
        activeModule?.emitEvent(
          "onWatchServerSynced",
          mapOf("domain" to "workout", "ownerId" to payloadOwner)
        )
    } catch (e: Throwable) {
      Log.w(TAG, "performHeadlessWorkoutStart failed: ${e.message}")
      enqueueWorkoutRecovery(recoverySessionId)
    }
  }

  private fun cancelHeadlessFastReconcile(
    ownerId: String,
    queueType: String,
    clientId: String
  ) {
    if (ownerId.isEmpty()) return
    val key = "$ownerId:$queueType:$clientId"
    val existing = synchronized(fastReconcileLock) {
      activeFastReconcileJobs.remove(key)
    }
    existing?.job?.cancel()
  }

  private fun scheduleHeadlessFastReconcile(
    context: Context,
    ownerId: String,
    expectedGeneration: Long,
    clientId: String,
    queueType: String,
    expectedEpoch: Long? = null
  ) {
    if (ownerId.isEmpty()) return
    val appCtx = context.applicationContext
    val reconcileEpoch = expectedEpoch ?: deferredOwnerEpoch.get()
    val fastMutex = fastOwnerMutex(ownerId)
    val key = "$ownerId:$queueType:$clientId"
    var jobToCancel: Job? = null
    var jobToStart: Job? = null
    synchronized(fastReconcileLock) {
      val existing = activeFastReconcileJobs[key]
      if (existing != null && existing.job.isActive) {
        if (existing.generation >= expectedGeneration) return
        jobToCancel = existing.job
      }
      lateinit var job: Job
      job = scope.launch(start = CoroutineStart.LAZY) {
        try {
          val backoffMs = longArrayOf(2_000L, 5_000L, 12_000L)
          for ((attemptIdx, waitMs) in backoffMs.withIndex()) {
            delay(waitMs)
            val isLastAttempt = attemptIdx == backoffMs.lastIndex
            val done = fastMutex.withLock {
              withContext(Dispatchers.IO) {
                var attemptDone = false
                var keepRegistered = false
                try {
                  val creds = if (deferredOwnerEpoch.get() != reconcileEpoch) {
                    null
                  } else {
                    acquireHeadlessCredentials(appCtx, ownerId, reconcileEpoch)
                  }
                  if (creds == null || creds.generation != expectedGeneration) {
                    attemptDone = true
                  } else {
                    val stillSettled = if (clientId.isEmpty()) {
                      true
                    } else if (queueType == "fastEnd") {
                      getSettledFastEndOutcome(appCtx, ownerId, clientId) != null
                    } else {
                      getSettledFastStartOutcome(appCtx, ownerId, clientId) == true
                    }
                    if (!stillSettled) {
                      attemptDone = true
                    } else {
                      val readRev = synchronized(credentialsStateLock) {
                        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                          .getLong(LAST_CACHED_FAST_REV_KEY, 0L)
                      }
                      val (freshKnown, freshFast) = fetchFreshFastState(creds)
                      if (!isHeadlessOwnerStillActive(appCtx, creds)) {
                        attemptDone = true
                      } else if (freshKnown) {
                        val applied = patchCachedContextAfterHeadlessWrite(
                          context = appCtx,
                          expectedOwner = ownerId,
                          expectedGeneration = creds.generation,
                          clientId = clientId,
                          updateFast = true,
                          fastUpdate = freshFast,
                          fastReadRev = readRev,
                          sendFastAckOnSuccess = true
                        )
                        if (!isHeadlessOwnerStillActive(appCtx, creds)) {
                          attemptDone = true
                        } else if (applied) {
                          removeQueuedInboundEvent(
                            appCtx,
                            clientId,
                            type = queueType,
                            ownerId = ownerId,
                            expectedEpoch = reconcileEpoch
                          )
                          if (queueType == "fastStart") {
                            clearInFlightForegroundFastStart(clientId, ownerId)
                            val syncEvent = mutableMapOf<String, Any?>("domain" to "fasting", "ownerId" to ownerId)
                            if (clientId.isNotEmpty()) syncEvent["clientId"] = clientId
                            if (freshFast == null) syncEvent["fastStartOutcome"] = "terminal"
                            activeModule?.emitEvent("onWatchServerSynced", syncEvent)
                            drainQueuedFastEndsForOwner(appCtx, ownerId, expectedEpoch = reconcileEpoch)
                          } else {
                            activeModule?.emitEvent(
                              "onWatchServerSynced",
                              mapOf("domain" to "fasting", "ownerId" to ownerId)
                            )
                          }
                          attemptDone = true
                        }
                      }
                    }
                  }
                  keepRegistered = !attemptDone && !isLastAttempt
                } finally {
                  if (!keepRegistered) {
                    synchronized(fastReconcileLock) {
                      if (activeFastReconcileJobs[key]?.job === job) {
                        activeFastReconcileJobs.remove(key)
                      }
                    }
                  }
                }
                attemptDone
              }
            }
            if (done) return@launch
          }
        } finally {
          synchronized(fastReconcileLock) {
            if (activeFastReconcileJobs[key]?.job === job) {
              activeFastReconcileJobs.remove(key)
            }
          }
        }
      }
      activeFastReconcileJobs[key] = FastReconcileEntry(expectedGeneration, job)
      jobToStart = job
    }
    jobToCancel?.cancel()
    jobToStart?.start()
  }

  private fun scheduleWaterTotalReconcile(
    context: Context,
    ownerId: String,
    expectedGeneration: Long,
    clientId: String,
    entryDate: String,
    deletedWaterEntryId: String? = null
  ) {
    val appCtx = context.applicationContext
    val waterMutex = waterOwnerMutex(ownerId)
    scope.launch {
      val backoffMs = longArrayOf(2_000L, 5_000L, 12_000L)
      for (waitMs in backoffMs) {
        delay(waitMs)
        val reconciled = waterMutex.withLock {
          withContext(Dispatchers.IO) {
            val creds = acquireHeadlessCredentials(appCtx, ownerId) ?: return@withContext true
            if (creds.generation != expectedGeneration) return@withContext true
            val seqBeforeRead = readCachedContextSeq(appCtx)
            val (totalStatus, totalBody) = performHeadlessHttp(
              creds,
              "/api/measurements/water-intake/${URLEncoder.encode(entryDate, "UTF-8")}",
              "GET",
              null
            )
            if (totalStatus == HEADLESS_HTTP_OWNER_RETIRED) return@withContext true
            val refreshedWaterMl = try {
              if (totalStatus in 200..299) {
                totalBody?.let { JSONObject(it).optDouble("water_ml") }?.takeIf { !it.isNaN() }
              } else null
            } catch (_: Throwable) {
              null
            }
            if (refreshedWaterMl == null) return@withContext false
            if (!isHeadlessOwnerStillActive(appCtx, creds)) return@withContext true
            val waterTotalApplied = patchCachedContextAfterHeadlessWrite(
              context = appCtx,
              expectedOwner = ownerId,
              expectedGeneration = creds.generation,
              clientId = clientId,
              entryDate = entryDate,
              newWaterConsumedMl = refreshedWaterMl,
              waterReadAfterSeq = seqBeforeRead,
              deletedWaterEntryId = deletedWaterEntryId
            )
            if (!waterTotalApplied) return@withContext false
            activeModule?.emitEvent(
              "onWatchServerSynced",
              mapOf("domain" to "water", "ownerId" to ownerId)
            )
            true
          }
        }
        if (reconciled) return@launch
      }
    }
  }

  private fun scheduleCheckInReconcile(
    context: Context,
    ownerId: String,
    expectedGeneration: Long,
    clientId: String,
    entryDate: String
  ) {
    val appCtx = context.applicationContext
    val checkInMutex = checkInOwnerMutex(ownerId)
    scope.launch {
      val backoffMs = longArrayOf(2_000L, 5_000L, 12_000L)
      for (waitMs in backoffMs) {
        delay(waitMs)
        val reconciled = checkInMutex.withLock {
          withContext(Dispatchers.IO) {
            val creds = acquireHeadlessCredentials(appCtx, ownerId) ?: return@withContext true
            if (creds.generation != expectedGeneration) return@withContext true
            val seqBeforeRead = readCachedContextSeq(appCtx)
            val encDate = URLEncoder.encode(entryDate, "UTF-8")
            val (status, body) = performHeadlessHttp(
              creds,
              "/api/measurements/check-in-measurements-range/$encDate/$encDate",
              "GET",
              null
            )
            if (status == HEADLESS_HTTP_OWNER_RETIRED) return@withContext true
            if (status !in 200..299 || body.isNullOrBlank()) return@withContext false
            val parsed = try {
              val arr = JSONArray(body)
              val obj = if (arr.length() > 0) arr.optJSONObject(0) else null
              if (obj == null) {
                null
              } else {
                val w = obj.optDouble("weight")
                if (w.isNaN() || w <= 0.0) {
                  null
                } else {
                  val bf = if (obj.has("body_fat_percentage") && !obj.isNull("body_fat_percentage")) {
                    obj.optDouble("body_fat_percentage").takeIf { !it.isNaN() && it > 0.0 }
                  } else null
                  w to bf
                }
              }
            } catch (_: Throwable) {
              null
            } ?: return@withContext false
            if (!isHeadlessOwnerStillActive(appCtx, creds)) return@withContext true
            val applied = patchCachedContextAfterHeadlessWrite(
              context = appCtx,
              expectedOwner = ownerId,
              expectedGeneration = creds.generation,
              clientId = clientId,
              entryDate = entryDate,
              hasCheckIn = true,
              checkInWeightKg = parsed.first,
              checkInBodyFat = parsed.second,
              checkInReadAfterSeq = seqBeforeRead
            )
            if (!applied) return@withContext false
            activeModule?.emitEvent(
              "onWatchServerSynced",
              mapOf("domain" to "checkIn", "ownerId" to ownerId, "entryDate" to entryDate)
            )
            true
          }
        }
        if (reconciled) return@launch
      }
    }
  }

  private fun isWaterIntakeTapExpired(payload: Map<String, Any?>, entryDate: String): Boolean {
    val expiresAtMs = asDouble(payload["expiresAtMs"])?.toLong()?.takeIf { it > 0L }
    if (expiresAtMs != null) {
      return System.currentTimeMillis() > expiresAtMs
    }
    if (entryDate.isBlank()) return false
    return try {
      LocalDate.parse(entryDate).isBefore(LocalDate.now().minusDays(1))
    } catch (_: Throwable) {
      false
    }
  }

  private fun activeOwnerId(context: Context): String {
    return getTelemetryOwner(context)
  }

  private fun buildSetCompletedEvent(
    payload: Map<String, Any?>,
    fallbackSessionId: String = ""
  ): MutableMap<String, Any?> {
    val sessionId = (payload["sessionId"] as? String)?.takeIf { it.isNotEmpty() } ?: fallbackSessionId
    val event = mutableMapOf<String, Any?>(
      "clientId" to (payload["clientId"] as? String ?: ""),
      "sessionId" to sessionId,
      "setId" to (payload["setId"] as? String ?: "")
    )
    asDouble(payload["weightKg"])?.let { event["weightKg"] = it }
    asDouble(payload["reps"])?.let { event["reps"] = it }
    asDouble(payload["rpe"])?.let { event["rpe"] = it }
    if (payload["rpeOnly"] == true) event["rpeOnly"] = true
    if (payload["requireAlreadyCompleted"] == true) event["requireAlreadyCompleted"] = true
    asInt(payload["duration"])?.let { event["duration"] = it }
    asDouble(payload["distanceKm"])?.let { event["distanceKm"] = it }
    (payload["completedAt"] as? String)?.let { event["completedAt"] = it }
    (payload["ownerId"] as? String)?.takeIf { it.isNotBlank() }?.let { event["ownerId"] = it }
    if (payload["allowDetachedSync"] == true) event["allowDetachedSync"] = true
    if (payload["replay"] == true) event["replay"] = true
    parseStrictPositiveRevision(payload["expectedRevision"])?.let {
      event["expectedRevision"] = it
    }
    parseStrictPositiveRevision(payload["putBaseRevision"])?.let {
      event["putBaseRevision"] = it
    }
    return event
  }

  private fun parseStrictPositiveRevision(rawRev: Any?): Int? = when (rawRev) {
    is Int -> rawRev.takeIf { it > 0 }
    is Long -> rawRev.takeIf { it in 1L..Int.MAX_VALUE.toLong() }?.toInt()
    is Double -> rawRev.takeIf {
      it.isFinite() && it >= 1.0 && it <= Int.MAX_VALUE.toDouble() && kotlin.math.floor(it) == it
    }?.toInt()
    is Float -> rawRev.toDouble().takeIf {
      it.isFinite() && it >= 1.0 && it <= Int.MAX_VALUE.toDouble() && kotlin.math.floor(it) == it
    }?.toInt()
    else -> null
  }

  private fun routePayloadOutcome(
    context: Context,
    payload: Map<String, Any?>,
    rawJson: String? = null,
    expectedEpoch: Long? = null,
    watchAccountGen: Long = 0L,
    producerNodeId: String = "",
    skipDirectSyncNoticePersist: Boolean = false
  ): RouteOutcome {
    val mod = activeModule
    val jsForeground = mod != null && isAppInForeground.get()
    val retryEpoch = expectedEpoch ?: deferredOwnerEpoch.get()
    if ((payload["type"] as? String) != "heartRateBatch") {
      synchronized(credentialsStateLock) {
        if (expectedEpoch == null || deferredOwnerEpoch.get() == expectedEpoch) {
          recordIncomingWatchOwnershipLocked(
            context.applicationContext,
            payload,
            watchAccountGen,
            producerNodeId
          )
        }
      }
    }
    fun enqueuePendingOrConsume(): RouteOutcome {
      if (rawJson == null) return RouteOutcome.CONSUMED
      return if (enqueueInboundJson(context, rawJson, expectedEpoch)) {
        RouteOutcome.QUEUED_IN_PENDING
      } else {
        RouteOutcome.REJECTED
      }
    }
    when (payload["type"] as? String) {
      "watchDirectSynced" -> {
        val domain = payload["domain"] as? String ?: ""
        val ownerId = payload["ownerId"] as? String ?: ""
        val entryDate = (payload["entryDate"] as? String)?.takeIf { it.isNotEmpty() }
        val clientId = (payload["clientId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        val activeOwner = activeOwnerId(context)
        if (domain == "fasting" && ownerId.isNotEmpty() && ownerId == activeOwner && clientId != null) {
          val removedQueuedStart = removeQueuedInboundEvent(
            context,
            clientId,
            type = "fastStart",
            ownerId = ownerId,
            expectedEpoch = retryEpoch
          )
          val clearedInFlightStart = clearInFlightForegroundFastStart(clientId, ownerId).isNotEmpty()
          if (removedQueuedStart || clearedInFlightStart) {
            val fastMutex = fastOwnerMutex(ownerId)
            scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
              fastMutex.withLock {
                withContext(Dispatchers.IO) {
                  if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                  val creds = acquireHeadlessCredentials(context, ownerId, retryEpoch)
                  if (creds != null && isHeadlessOwnerStillActive(context, creds)) {
                    recordFastStartClientSettled(context, ownerId, clientId, ok = true)
                    drainQueuedFastEndsForOwner(context, ownerId, expectedEpoch = retryEpoch)
                  }
                }
              }
            }
          }
        }
        val event = mutableMapOf<String, Any?>("domain" to domain, "ownerId" to ownerId)
        if (entryDate != null) event["entryDate"] = entryDate
        if (clientId != null) event["clientId"] = clientId
        val fastStartOutcome = (payload["fastStartOutcome"] as? String)?.trim()?.takeIf {
          it == "confirmed" || it == "terminal" || it == "superseded"
        }
        if (fastStartOutcome != null) event["fastStartOutcome"] = fastStartOutcome
        val fastId = (payload["fastId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        if (fastId != null) event["fastId"] = fastId
        val sessionId = (payload["sessionId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        if (sessionId != null) event["sessionId"] = sessionId
        if (domain == "workout") {
          event["noticeKey"] = directSyncNoticeKey(domain, ownerId, entryDate, sessionId)
          if (
            rawJson != null &&
            !skipDirectSyncNoticePersist &&
            !enqueueDirectSyncNoticeJson(context, rawJson, expectedEpoch)
          ) {
            return RouteOutcome.REJECTED
          }
        }
        if (mod != null) {
          mod.emitEvent("onWatchServerSynced", event)
        }
      }
      "checkIn" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val clientId = payload["clientId"] as? String ?: ""
        val entryDate = payload["entryDate"] as? String ?: ""
        val weightKg = asDouble(payload["weightKg"]) ?: 0.0
        val bodyFat = asDouble(payload["bodyFatPercentage"])
        if (jsForeground && mod != null) {
          val event = mutableMapOf<String, Any?>(
            "clientId" to clientId,
            "entryDate" to entryDate,
            "weightKg" to weightKg,
            "ownerId" to payloadOwner
          )
          bodyFat?.let { event["bodyFatPercentage"] = it }
          mod.emitEvent("onCheckIn", event)
        } else {
          val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
            ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          val checkInMutex = checkInOwnerMutex(payloadOwner)
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              checkInMutex.withLock {
                withContext(Dispatchers.IO) {
                  if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                  val creds = acquireHeadlessCredentials(context, payloadOwner, retryEpoch)
                  if (creds == null) {
                    if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                    if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                    return@withContext
                  }
                  val seqBeforeWrite = readCachedContextSeq(context)
                  val body = JSONObject().apply {
                    put("entry_date", entryDate)
                    put("weight", weightKg)
                    if (bodyFat != null) put("body_fat_percentage", bodyFat)
                  }
                  val (status, _) = performHeadlessHttp(creds, "/api/measurements/check-in", "POST", body)
                  if (status == HEADLESS_HTTP_OWNER_RETIRED) return@withContext
                  if (status in 200..299) {
                    removeCompletedHeadlessInbound(context, clientId, "checkIn", payloadOwner, rawJson, retryEpoch)
                    if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                    sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to true), durable = false)
                    val checkInApplied = patchCachedContextAfterHeadlessWrite(
                      context = context,
                      expectedOwner = payloadOwner,
                      expectedGeneration = creds.generation,
                      clientId = clientId,
                      entryDate = entryDate,
                      hasCheckIn = true,
                      checkInWeightKg = weightKg,
                      checkInBodyFat = bodyFat,
                      checkInReadAfterSeq = seqBeforeWrite
                    )
                    if (!checkInApplied) {
                      scheduleCheckInReconcile(
                        context = context,
                        ownerId = payloadOwner,
                        expectedGeneration = creds.generation,
                        clientId = clientId,
                        entryDate = entryDate
                      )
                    }
                    activeModule?.emitEvent(
                      "onWatchServerSynced",
                      mapOf("domain" to "checkIn", "ownerId" to payloadOwner, "entryDate" to entryDate)
                    )
                  } else if (status == 400 || status == 422) {
                    removeCompletedHeadlessInbound(context, clientId, "checkIn", payloadOwner, rawJson, retryEpoch)
                    if (isHeadlessOwnerStillActive(context, creds)) {
                      sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
                    }
                  } else if (rawJson != null) {
                    enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                  }
                }
              }
            } finally {
              finishHeadlessInFlight(context, retryEpoch, rawJson)
            }
          }
          return claim.outcome
        }
      }
      "credentialsAck" -> {
        handleCredentialsAck(context, payload)
      }
      "requestContext" -> {
        val needsCredentials = payload["needsCredentials"] as? Boolean == true
        if (needsCredentials) {
          val appCtx = context.applicationContext
          synchronized(credentialsStateLock) {
            val wm = readRevocationWatermarksLocked(appCtx)
            val cur = readCredentialTransportSnapshotLocked(appCtx)
            val requiresMtls = isPhoneClientCertificateConfigured(appCtx)
            val curValid =
              !wm.hasUnfinished &&
                cur.ownerId.isNotEmpty() &&
                cur.baseUrl != null &&
                cur.headersObj != null &&
                cur.generation > 0L &&
                (wm.pending == 0L || cur.generation > wm.pending)
            if (curValid) {
              val curRev = resolveTransportRevisionLocked(appCtx, cur.generation, requiresMtls)
              appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(PENDING_FORCED_CRED_REPUBLISH_GEN_KEY, cur.generation)
                .putLong(PENDING_FORCED_CRED_REPUBLISH_REV_KEY, curRev)
                .apply()
            }
          }
        }
        scope.launch {
          publishWatchCredentials(context, forcePublish = needsCredentials)
        }
        if (jsForeground && mod != null) {
          mod.emitEvent("onContextRequest", emptyMap<String, Any?>())
        } else {
          scope.launch {
            replayCachedContextIfAuthorized(context)
            replayCachedComplicationConfig(context)
          }
        }
      }
      "waterTapCancel" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return RouteOutcome.CONSUMED
        }
        val clientId = (payload["clientId"] as? String)?.trim() ?: ""
        if (clientId.isEmpty()) return RouteOutcome.CONSUMED
        val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
          ?: return RouteOutcome.REJECTED
        markWaterTapCancelled(context, payloadOwner, clientId)
        removeQueuedInboundEvent(
          context,
          clientId,
          type = "waterIntake",
          ownerId = payloadOwner,
          expectedEpoch = retryEpoch
        )
        if (jsForeground && mod != null) {
          mod.emitEvent(
            "onWaterTapCancel",
            mapOf("clientId" to clientId, "ownerId" to payloadOwner)
          )
        }
        if (claim.alreadyInFlight) return claim.outcome
        val waterMutex = waterOwnerMutex(payloadOwner)
        scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
          try {
            waterMutex.withLock {
              withContext(Dispatchers.IO) {
                if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                val committedEntryId = peekCreatedWaterEntryId(context, payloadOwner, clientId)
                if (committedEntryId == COMMITTED_WATER_TAP_NO_ROW_ID) {
                  consumeCreatedWaterEntryId(context, payloadOwner, clientId)
                  removeCompletedHeadlessInbound(context, clientId, "waterTapCancel", payloadOwner, rawJson, retryEpoch)
                  if (deferredOwnerEpoch.get() == retryEpoch && activeOwnerId(context) == payloadOwner) {
                    sendMessageOrTransfer(
                      context,
                      mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
                      durable = false
                    )
                    activeModule?.emitEvent(
                      "onWatchServerSynced",
                      mapOf("domain" to "water", "ownerId" to payloadOwner, "entryDate" to LocalDate.now().toString())
                    )
                  }
                } else if (committedEntryId != null) {
                  val creds = acquireHeadlessCredentials(context, payloadOwner, retryEpoch)
                  if (creds == null) {
                    if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                    if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                    return@withContext
                  }
                  val settled = executeCompensatingWaterDeleteHeadless(
                    context = context,
                    creds = creds,
                    payloadOwner = payloadOwner,
                    clientId = clientId,
                    entryId = committedEntryId,
                    expectedEpoch = retryEpoch
                  )
                  if (!settled && rawJson != null) {
                    enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                  }
                } else {
                  val uncertainEntryDate = peekUncertainWaterWriteDate(context, payloadOwner, clientId)
                  if (uncertainEntryDate != null) {
                    val creds = acquireHeadlessCredentials(context, payloadOwner, retryEpoch)
                    if (creds == null) {
                      if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                      if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                      return@withContext
                    }
                    when (val lookup = findWaterLogEntryIdByClientIdWithStatus(creds, uncertainEntryDate, clientId)) {
                      is WaterLogLookupResult.Found -> {
                        val settled = executeCompensatingWaterDeleteHeadless(
                          context = context,
                          creds = creds,
                          payloadOwner = payloadOwner,
                          clientId = clientId,
                          entryId = lookup.entryId,
                          expectedEpoch = retryEpoch
                        )
                        if (settled) {
                          consumeUncertainWaterWrite(context, payloadOwner, clientId)
                        } else if (rawJson != null) {
                          enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                        }
                      }
                      WaterLogLookupResult.Absent -> {
                        consumeUncertainWaterWrite(context, payloadOwner, clientId)
                        removeCompletedHeadlessInbound(context, clientId, "waterTapCancel", payloadOwner, rawJson, retryEpoch)
                        if (isHeadlessOwnerStillActive(context, creds)) {
                          sendMessageOrTransfer(
                            context,
                            mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
                            durable = false
                          )
                        }
                      }
                      WaterLogLookupResult.TransientError -> {
                        if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                      }
                    }
                  } else {
                    removeCompletedHeadlessInbound(context, clientId, "waterTapCancel", payloadOwner, rawJson, retryEpoch)
                    if (
                      !(jsForeground && mod != null) &&
                      deferredOwnerEpoch.get() == retryEpoch &&
                      activeOwnerId(context) == payloadOwner
                    ) {
                      sendMessageOrTransfer(
                        context,
                        mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
                        durable = false
                      )
                    }
                  }
                }
              }
            }
          } finally {
            finishHeadlessInFlight(context, retryEpoch, rawJson)
          }
        }
        return claim.outcome
      }
      "waterIntake" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val clientId = payload["clientId"] as? String ?: ""
        val entryDate = (payload["entryDate"] as? String)?.trim() ?: ""
        if (clientId.isNotEmpty() && isWaterTapCancelled(context, payloadOwner, clientId)) {
          removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
          scope.launch {
            sendMessageOrTransfer(
              context,
              mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
              durable = false
            )
          }
          return RouteOutcome.CONSUMED
        }
        if (isWaterIntakeTapExpired(payload, entryDate)) {
          removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
          if (clientId.isNotEmpty()) {
            scope.launch {
              sendMessageOrTransfer(
                context,
                mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
                durable = false
              )
            }
          }
          return RouteOutcome.CONSUMED
        }
        val containerId = asInt(payload["containerId"]) ?: 0
        if (jsForeground && mod != null) {
          mod.emitEvent(
            "onWaterIntake",
            mapOf(
              "clientId" to clientId,
              "entryDate" to entryDate,
              "containerId" to containerId,
              "ownerId" to payloadOwner
            )
          )
        } else {
          val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
            ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          val waterMutex = waterOwnerMutex(payloadOwner)
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              waterMutex.withLock {
                withContext(Dispatchers.IO) {
                  if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                  if (clientId.isNotEmpty() && isWaterTapCancelled(context, payloadOwner, clientId)) {
                    removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
                    if (deferredOwnerEpoch.get() == retryEpoch && activeOwnerId(context) == payloadOwner) {
                      sendMessageOrTransfer(
                        context,
                        mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
                        durable = false
                      )
                    }
                    return@withContext
                  }
                  if (isWaterIntakeTapExpired(payload, entryDate)) {
                    removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
                    if (
                      clientId.isNotEmpty() &&
                      deferredOwnerEpoch.get() == retryEpoch &&
                      activeOwnerId(context) == payloadOwner
                    ) {
                      sendMessageOrTransfer(
                        context,
                        mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
                        durable = false
                      )
                    }
                    return@withContext
                  }
                  val creds = acquireHeadlessCredentials(context, payloadOwner, retryEpoch)
                  if (creds == null) {
                    if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                    if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                    return@withContext
                  }
                  if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                  if (clientId.isNotEmpty() && isWaterTapCancelled(context, payloadOwner, clientId)) {
                    removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
                    sendMessageOrTransfer(
                      context,
                      mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
                      durable = false
                    )
                    return@withContext
                  }
                  val seqBeforeRead = readCachedContextSeq(context)
                  val body = JSONObject().apply {
                    put("entry_date", entryDate)
                    put("change_drinks", 1)
                    put("container_id", containerId)
                    if (clientId.isNotEmpty()) put("client_id", clientId)
                  }
                  if (clientId.isNotEmpty() && entryDate.isNotBlank()) {
                    recordUncertainWaterWrite(context, payloadOwner, clientId, entryDate)
                  }
                  val (status, respText) = performHeadlessHttp(creds, "/api/measurements/water-intake", "POST", body)
                  if (status == HEADLESS_HTTP_OWNER_RETIRED) return@withContext
                  if (status in 200..299) {
                    consumeUncertainWaterWrite(context, payloadOwner, clientId)
                    removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
                    if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                    val createdEntryId = extractExplicitWaterEntryId(respText)
                      ?: findWaterLogEntryIdByClientId(creds, entryDate, clientId)
                    if (clientId.isNotEmpty()) {
                      recordCreatedWaterEntryId(
                        context,
                        payloadOwner,
                        clientId,
                        createdEntryId ?: COMMITTED_WATER_TAP_NO_ROW_ID
                      )
                    }
                    if (clientId.isNotEmpty() && isWaterTapCancelled(context, payloadOwner, clientId)) {
                      val toDelete = createdEntryId
                      if (toDelete != null) {
                        val settled = executeCompensatingWaterDeleteHeadless(
                          context = context,
                          creds = creds,
                          payloadOwner = payloadOwner,
                          clientId = clientId,
                          entryId = toDelete,
                          expectedEpoch = retryEpoch
                        )
                        if (!settled) {
                          val retryCancelJson = JSONObject()
                            .put("type", "waterTapCancel")
                            .put("clientId", clientId)
                            .put("ownerId", payloadOwner)
                            .toString()
                          enqueueInboundOrDeferRetry(context, retryCancelJson, retryEpoch)
                        }
                      } else if (isHeadlessOwnerStillActive(context, creds)) {
                        consumeCreatedWaterEntryId(context, payloadOwner, clientId)
                        removeQueuedInboundEvent(
                          context,
                          clientId,
                          type = "waterTapCancel",
                          ownerId = payloadOwner,
                          expectedEpoch = retryEpoch
                        )
                        sendMessageOrTransfer(
                          context,
                          mapOf("type" to "ack", "clientId" to clientId, "ok" to false),
                          durable = false
                        )
                        activeModule?.emitEvent(
                          "onWatchServerSynced",
                          mapOf("domain" to "water", "ownerId" to payloadOwner, "entryDate" to entryDate)
                        )
                      }
                      return@withContext
                    }
                    val newWaterMl = try {
                      respText?.let { JSONObject(it).optDouble("water_ml") }?.takeIf { !it.isNaN() }
                    } catch (_: Throwable) {
                      null
                    }
                    sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to true), durable = false)
                    val waterTotalApplied = patchCachedContextAfterHeadlessWrite(
                      context = context,
                      expectedOwner = payloadOwner,
                      expectedGeneration = creds.generation,
                      clientId = clientId,
                      entryDate = entryDate,
                      newWaterConsumedMl = newWaterMl,
                      waterReadAfterSeq = seqBeforeRead
                    )
                    if (newWaterMl == null || !waterTotalApplied) {
                      scheduleWaterTotalReconcile(
                        context = context,
                        ownerId = payloadOwner,
                        expectedGeneration = creds.generation,
                        clientId = clientId,
                        entryDate = entryDate,
                        deletedWaterEntryId = null
                      )
                    }
                    val waterSyncEvent = mutableMapOf<String, Any?>(
                      "domain" to "water",
                      "ownerId" to payloadOwner,
                      "entryDate" to entryDate
                    )
                    if (clientId.isNotEmpty()) waterSyncEvent["clientId"] = clientId
                    activeModule?.emitEvent("onWatchServerSynced", waterSyncEvent)
                  } else if (status == 400 || status == 422) {
                    consumeUncertainWaterWrite(context, payloadOwner, clientId)
                    removeCompletedHeadlessInbound(context, clientId, "waterIntake", payloadOwner, rawJson, retryEpoch)
                    if (isHeadlessOwnerStillActive(context, creds)) {
                      sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
                    }
                  } else if (rawJson != null) {
                    if (clientId.isEmpty() || !isWaterTapCancelled(context, payloadOwner, clientId)) {
                      enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                    }
                  }
                }
              }
            } finally {
              finishHeadlessInFlight(context, retryEpoch, rawJson)
            }
          }
          return claim.outcome
        }
      }
      "waterDelete" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val clientId = payload["clientId"] as? String ?: ""
        val entryId = payload["entryId"] as? String ?: ""
        if (jsForeground && mod != null) {
          mod.emitEvent(
            "onWaterDelete",
            mapOf(
              "clientId" to clientId,
              "entryId" to entryId,
              "ownerId" to payloadOwner
            )
          )
        } else {
          val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
            ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          val waterMutex = waterOwnerMutex(payloadOwner)
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              waterMutex.withLock {
                withContext(Dispatchers.IO) {
                  if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                  val creds = acquireHeadlessCredentials(context, payloadOwner, retryEpoch)
                  if (creds == null) {
                    if (deferredOwnerEpoch.get() != retryEpoch) return@withContext
                    if (rawJson != null) enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                    return@withContext
                  }
                  val (status, _) = performHeadlessHttp(
                    creds,
                    "/api/v2/measurements/water-intake/log/${Uri.encode(entryId)}",
                    "DELETE",
                    null
                  )
                  if (status == HEADLESS_HTTP_OWNER_RETIRED) return@withContext
                  if (status in 200..299 || status == 404) {
                    removeCompletedHeadlessInbound(context, clientId, "waterDelete", payloadOwner, rawJson, retryEpoch)
                    if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                    val today = LocalDate.now().toString()
                    val seqBeforeRead = readCachedContextSeq(context)
                    val (totalStatus, totalBody) = performHeadlessHttp(
                      creds,
                      "/api/measurements/water-intake/${URLEncoder.encode(today, "UTF-8")}",
                      "GET",
                      null
                    )
                    val newWaterMl = try {
                      if (totalStatus in 200..299) {
                        totalBody?.let { JSONObject(it).optDouble("water_ml") }?.takeIf { !it.isNaN() }
                      } else null
                    } catch (_: Throwable) {
                      null
                    }
                    if (!isHeadlessOwnerStillActive(context, creds)) return@withContext
                    sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to true), durable = false)
                    val waterTotalApplied = patchCachedContextAfterHeadlessWrite(
                      context = context,
                      expectedOwner = payloadOwner,
                      expectedGeneration = creds.generation,
                      clientId = clientId,
                      entryDate = today,
                      newWaterConsumedMl = newWaterMl,
                      waterReadAfterSeq = seqBeforeRead,
                      deletedWaterEntryId = entryId
                    )
                    if (newWaterMl == null || !waterTotalApplied) {
                      scheduleWaterTotalReconcile(
                        context = context,
                        ownerId = payloadOwner,
                        expectedGeneration = creds.generation,
                        clientId = clientId,
                        entryDate = today,
                        deletedWaterEntryId = entryId
                      )
                    }
                    val waterDeleteSyncEvent = mutableMapOf<String, Any?>(
                      "domain" to "water",
                      "ownerId" to payloadOwner
                    )
                    if (clientId.isNotEmpty()) waterDeleteSyncEvent["clientId"] = clientId
                    activeModule?.emitEvent("onWatchServerSynced", waterDeleteSyncEvent)
                  } else if (status == 400 || status == 422) {
                    removeCompletedHeadlessInbound(context, clientId, "waterDelete", payloadOwner, rawJson, retryEpoch)
                    if (isHeadlessOwnerStillActive(context, creds)) {
                      sendMessageOrTransfer(context, mapOf("type" to "ack", "clientId" to clientId, "ok" to false), durable = false)
                    }
                  } else if (rawJson != null) {
                    enqueueInboundOrDeferRetry(context, rawJson, retryEpoch)
                  }
                }
              }
            } finally {
              finishHeadlessInFlight(context, retryEpoch, rawJson)
            }
          }
          return claim.outcome
        }
      }
      "medicationTaken" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val clientId = payload["clientId"] as? String ?: ""
        val entryDate = payload["entryDate"] as? String ?: ""
        val medicationId = payload["medicationId"] as? String ?: ""
        val scheduleId = payload["scheduleId"] as? String ?: ""
        val taken = payload["taken"] as? Boolean ?: true
        val skipped = payload["skipped"] as? Boolean ?: false
        val watchTs = asDouble(payload["watchTs"])?.toLong()?.takeIf { it > 0L } ?: 0L
        val watchSeq = asDouble(payload["watchSeq"])?.toLong()?.takeIf { it > 0L } ?: 0L
        val persistedPhoneOrder = asDouble(payload["phoneOrder"])?.toLong()?.takeIf { it > 0L }
        val phoneOrder = resolveMedicationPhoneOrder(context, payloadOwner, clientId, persistedPhoneOrder)
        val doseKey = medicationDoseKey(payloadOwner, entryDate, medicationId, scheduleId)
        if (
          entryDate.isNotEmpty() &&
          medicationId.isNotEmpty() &&
          isMedicationDoseActionSuperseded(context, doseKey, clientId, watchTs, watchSeq, phoneOrder)
        ) {
          removeCompletedHeadlessInbound(context, clientId, "medicationTaken", payloadOwner, rawJson, retryEpoch)
          if (clientId.isNotEmpty()) {
            scope.launch {
              sendMessageOrTransfer(
                context,
                mapOf("type" to "ack", "clientId" to clientId, "ok" to true),
                durable = false
              )
            }
          }
          return RouteOutcome.CONSUMED
        }
        if (jsForeground && mod != null) {
          recordForegroundMedicationDispatch(
            ownerId = payloadOwner,
            entryDate = entryDate,
            medicationId = medicationId,
            scheduleId = scheduleId,
            clientId = clientId,
            watchTs = watchTs,
            watchSeq = watchSeq,
            phoneOrder = phoneOrder,
            epoch = retryEpoch
          )
          mod.emitEvent(
            "onMedicationTaken",
            mapOf(
              "clientId" to clientId,
              "entryDate" to entryDate,
              "medicationId" to medicationId,
              "scheduleId" to scheduleId,
              "taken" to taken,
              "skipped" to skipped,
              "ownerId" to payloadOwner
            )
          )
        } else {
          if (entryDate.isEmpty() || medicationId.isEmpty()) {
            return RouteOutcome.CONSUMED
          }
          val durableRawJson = if (rawJson != null && persistedPhoneOrder == null) {
            try {
              JSONObject(rawJson).put("phoneOrder", phoneOrder).toString()
            } catch (_: Throwable) {
              rawJson
            }
          } else {
            rawJson
          }
          val claim = persistForHeadlessLaunch(
            context = context,
            rawJson = durableRawJson,
            expectedEpoch = retryEpoch,
            replaceOriginalRaw = if (durableRawJson != rawJson) rawJson else null
          ) ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              performHeadlessMedicationTaken(
                context = context,
                clientId = clientId,
                entryDate = entryDate,
                medicationId = medicationId,
                scheduleId = scheduleId,
                taken = taken,
                skipped = skipped,
                payloadOwner = payloadOwner,
                rawJson = durableRawJson,
                expectedEpoch = retryEpoch,
                watchTs = watchTs,
                watchSeq = watchSeq,
                phoneOrder = phoneOrder
              )
            } finally {
              finishHeadlessInFlight(context, retryEpoch, durableRawJson)
            }
          }
          return claim.outcome
        }
      }
      "setCompleted" -> {
        val isDetached = payload["allowDetachedSync"] == true
        var spilledSameSession = false
        if (isDetached && rawJson != null) {
          val enq = enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch)
          if (!enq.persisted) return RouteOutcome.REJECTED
          spilledSameSession = enq.spilledSameSession
        }
        if (spilledSameSession) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
        if (mod != null) {
          mod.emitEvent("onSetCompleted", buildSetCompletedEvent(payload))
          if (isDetached) return RouteOutcome.QUEUED_IN_PENDING
        } else if (!isDetached && rawJson != null) {
          return enqueuePendingOrConsume()
        } else if (isDetached) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
      }
      "setUncompleted" -> {
        val isDetached = payload["allowDetachedSync"] == true
        var spilledSameSession = false
        if (isDetached && rawJson != null) {
          val enq = enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch)
          if (!enq.persisted) return RouteOutcome.REJECTED
          spilledSameSession = enq.spilledSameSession
        }
        if (spilledSameSession) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
        if (mod != null) {
          val event = mutableMapOf<String, Any?>(
            "clientId" to (payload["clientId"] as? String ?: ""),
            "sessionId" to (payload["sessionId"] as? String ?: ""),
            "setId" to (payload["setId"] as? String ?: "")
          )
          (payload["ownerId"] as? String)?.takeIf { it.isNotBlank() }?.let { event["ownerId"] = it }
          if (isDetached) event["allowDetachedSync"] = true
          if (payload["replay"] == true) event["replay"] = true
          parseStrictPositiveRevision(payload["expectedRevision"])?.let { event["expectedRevision"] = it }
          parseStrictPositiveRevision(payload["putBaseRevision"])?.let { event["putBaseRevision"] = it }
          mod.emitEvent("onSetUncompleted", event)
          if (isDetached) return RouteOutcome.QUEUED_IN_PENDING
        } else if (!isDetached && rawJson != null) {
          return enqueuePendingOrConsume()
        } else if (isDetached) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
      }
      "restChanged" -> {
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: "")
        )
        asDouble(payload["previousEndsAt"])?.let { event["previousEndsAt"] = it }
        asDouble(payload["endsAt"])?.let { event["endsAt"] = it }
        mod?.emitEvent("onRestChanged", event)
      }
      "setTimerStarted" -> {
        val startedAt = asDouble(payload["startedAt"]) ?: return RouteOutcome.CONSUMED
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: ""),
          "setId" to (payload["setId"] as? String ?: ""),
          "startedAt" to startedAt
        )
        asDouble(payload["armedAt"])?.let { event["armedAt"] = it }
        mod?.emitEvent("onSetTimerStarted", event)
      }
      "setTimerStopped" -> {
        val seconds = asInt(payload["seconds"]) ?: return RouteOutcome.CONSUMED
        val startedAt = asDouble(payload["startedAt"]) ?: return RouteOutcome.CONSUMED
        mod?.emitEvent(
          "onSetTimerStopped",
          mapOf(
            "sessionId" to (payload["sessionId"] as? String ?: ""),
            "setId" to (payload["setId"] as? String ?: ""),
            "seconds" to seconds,
            "startedAt" to startedAt
          )
        )
      }
      "heartRateBatch" -> {
        val (event, rememberResult) = synchronized(credentialsStateLock) {
          if (expectedEpoch != null && deferredOwnerEpoch.get() != expectedEpoch) {
            return RouteOutcome.REJECTED
          }
          val verifiedOwner = resolveVerifiedHeartRateBatchOwnerLocked(
            context.applicationContext,
            payload,
            watchAccountGen,
            producerNodeId
          ) ?: return RouteOutcome.CONSUMED
          synchronized(hrLock) {
            val built = buildHeartRateEvent(payload, verifiedOwner)
            rememberHeartRateBatch(context, built)
          }
        }
        when (rememberResult) {
          HeartRateRememberResult.STORED -> mod?.emitEvent("onHeartRateBatch", event)
          HeartRateRememberResult.DROPPED -> return RouteOutcome.CONSUMED
          HeartRateRememberResult.RETRY_LATER -> return RouteOutcome.REJECTED
        }
      }
      "liveHeartRate" -> {
        val bpm = asDouble(payload["bpm"]) ?: return RouteOutcome.CONSUMED
        val at = asDouble(payload["at"]) ?: return RouteOutcome.CONSUMED
        mod?.emitEvent(
          "onLiveHeartRate",
          mapOf(
            "sessionId" to (payload["sessionId"] as? String ?: ""),
            "exerciseEntryId" to (payload["exerciseEntryId"] as? String ?: ""),
            "bpm" to bpm,
            "at" to at
          )
        )
      }
      "workoutStop" -> {
        val stopAllowDetached = payload["allowDetachedSync"] == true
        var stopExpectedRev: Int? = null
        if (payload.containsKey("expectedRevision") && payload["expectedRevision"] != null) {
          stopExpectedRev = parseStrictPositiveRevision(payload["expectedRevision"])
          if (stopExpectedRev == null) {
            Log.w(TAG, "Rejecting workoutStop with invalid expectedRevision: ${payload["expectedRevision"]}")
            return RouteOutcome.CONSUMED
          }
        }
        var spilledSameSession = false
        if (stopAllowDetached && rawJson != null) {
          val enq = enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch)
          if (!enq.persisted) return RouteOutcome.REJECTED
          spilledSameSession = enq.spilledSameSession
        }
        if (spilledSameSession) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
        if (mod != null) {
          val stopSessionId = payload["sessionId"] as? String ?: ""
          val stopOwnerId = (payload["ownerId"] as? String)?.takeIf { it.isNotBlank() }
          for (completion in asMapList(payload["completedSets"])) {
            val event = buildSetCompletedEvent(completion, fallbackSessionId = stopSessionId)
            val setId = event["setId"] as? String ?: ""
            val clientId = event["clientId"] as? String ?: ""
            if (setId.isNotEmpty() && clientId.isNotEmpty()) {
              event["replay"] = true
              if (stopAllowDetached) event["allowDetachedSync"] = true
              if (stopOwnerId != null && (event["ownerId"] as? String).isNullOrBlank()) {
                event["ownerId"] = stopOwnerId
              }
              mod.emitEvent("onSetCompleted", event)
            }
          }
          val stopEvent = mutableMapOf<String, Any?>("sessionId" to stopSessionId)
          (payload["clientId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }?.let { stopEvent["clientId"] = it }
          if (stopOwnerId != null) stopEvent["ownerId"] = stopOwnerId
          if (stopAllowDetached) stopEvent["allowDetachedSync"] = true
          (payload["finishedAt"] as? String)?.takeIf { it.isNotBlank() }?.let { stopEvent["finishedAt"] = it }
          asInt(payload["elapsedSeconds"])?.takeIf { it > 0 }?.let { stopEvent["elapsedSeconds"] = it }
          if (stopExpectedRev != null) stopEvent["expectedRevision"] = stopExpectedRev
          if (payload["conflictRetryConfirmed"] == true) stopEvent["conflictRetryConfirmed"] = true
          mod.emitEvent("onWorkoutStop", stopEvent)
          if (stopAllowDetached) return RouteOutcome.QUEUED_IN_PENDING
        } else if (!stopAllowDetached && rawJson != null) {
          return enqueuePendingOrConsume()
        } else if (stopAllowDetached) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
      }
      "workoutDiscard" -> {
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: "")
        )
        asDouble(payload["armedAt"])?.let { event["armedAt"] = it }
        (payload["ownerId"] as? String)?.takeIf { it.isNotBlank() }?.let { event["ownerId"] = it }
        val isDetached = payload["allowDetachedSync"] == true
        if (isDetached) event["allowDetachedSync"] = true
        if (payload.containsKey("expectedRevision") && payload["expectedRevision"] != null) {
          val exactRev = parseStrictPositiveRevision(payload["expectedRevision"])
          if (exactRev == null) {
            Log.w(TAG, "Rejecting workoutDiscard with invalid expectedRevision: ${payload["expectedRevision"]}")
            return RouteOutcome.CONSUMED
          }
          event["expectedRevision"] = exactRev
        }
        var spilledSameSession = false
        if (isDetached && rawJson != null) {
          val enq = enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch)
          if (!enq.persisted) return RouteOutcome.REJECTED
          spilledSameSession = enq.spilledSameSession
        }
        if (spilledSameSession) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
        if (mod != null) {
          mod.emitEvent("onWorkoutDiscard", event)
          if (isDetached) return RouteOutcome.QUEUED_IN_PENDING
        } else if (!isDetached && rawJson != null) {
          return enqueuePendingOrConsume()
        } else if (isDetached) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
      }
      "workoutStartRequested" -> {
        val presetId = payload["presetId"] as? String ?: ""
        val serverId = payload["serverId"] as? String ?: ""
        val preMintedSessionId = (payload["sessionId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        val accountGen = asDouble(payload["accountGen"])?.toLong()?.takeIf { it > 0L }
        val activeOwner = activeOwnerId(context)
        if (serverId.isEmpty() || activeOwner.isEmpty() || serverId != activeOwner) {
          return enqueuePendingOrConsume()
        }
        if (preMintedSessionId == null && jsForeground && mod != null) {
          mod.emitEvent(
            "onWorkoutStartRequested",
            mapOf(
              "presetId" to presetId,
              "serverId" to serverId
            )
          )
        } else {
          if (preMintedSessionId == null && presetId.toIntOrNull() == null) {
            return RouteOutcome.CONSUMED
          }
          // Mint and durably persist a sessionId BEFORE the first POST so a
          // process crash after server commit retries via GET lookup instead
          // of creating a duplicate workout session.
          val effectiveSessionId = preMintedSessionId ?: UUID.randomUUID().toString()
          val durableRawJson = if (preMintedSessionId != null || rawJson == null) {
            rawJson
          } else {
            try {
              JSONObject(rawJson).put("sessionId", effectiveSessionId).toString()
            } catch (_: Throwable) {
              JSONObject()
                .put("type", "workoutStartRequested")
                .put("presetId", presetId)
                .put("serverId", serverId)
                .put("sessionId", effectiveSessionId)
                .apply {
                  if (accountGen != null && accountGen > 0L) {
                    put("accountGen", accountGen)
                  }
                }
                .toString()
            }
          }
          val unmintedAliasKey = if (preMintedSessionId == null && presetId.isNotEmpty()) {
            "w:$serverId|$presetId"
          } else {
            null
          }
          val claim = persistForHeadlessLaunch(
            context = context,
            rawJson = durableRawJson,
            expectedEpoch = retryEpoch,
            extraClaimKey = unmintedAliasKey,
            replaceOriginalRaw = if (preMintedSessionId == null) rawJson else null
          ) ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            withContext(Dispatchers.IO) {
              try {
                performHeadlessWorkoutStart(
                  context = context,
                  presetIdStr = presetId,
                  payloadOwner = serverId,
                  rawJson = durableRawJson,
                  preMintedSessionId = effectiveSessionId,
                  accountGen = accountGen,
                  expectedEpoch = retryEpoch,
                  skipInitialSessionLookup = preMintedSessionId == null,
                  producerNodeId = producerNodeId
                )
              } finally {
                finishHeadlessInFlight(context, retryEpoch, durableRawJson, extraClaimKey = unmintedAliasKey)
              }
            }
          }
          return claim.outcome
        }
      }
      "workoutEffort" -> {
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: ""),
          "rating" to (asInt(payload["rating"]) ?: 0)
        )
        (payload["ownerId"] as? String)?.takeIf { it.isNotBlank() }?.let { event["ownerId"] = it }
        val isDetached = payload["allowDetachedSync"] == true
        if (isDetached) event["allowDetachedSync"] = true
        (payload["exerciseEntryId"] as? String)?.takeIf { it.isNotBlank() }?.let {
          event["exerciseEntryId"] = it
        }
        var spilledSameSession = false
        if (isDetached && rawJson != null) {
          val enq = enqueueInboundJsonWithSpillInfo(context, rawJson, expectedEpoch)
          if (!enq.persisted) return RouteOutcome.REJECTED
          spilledSameSession = enq.spilledSameSession
        }
        if (spilledSameSession) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
        if (mod != null) {
          mod.emitEvent("onWorkoutEffort", event)
          if (isDetached) return RouteOutcome.QUEUED_IN_PENDING
        } else if (!isDetached && rawJson != null) {
          return enqueuePendingOrConsume()
        } else if (isDetached) {
          return RouteOutcome.QUEUED_IN_PENDING
        }
      }
      "runEffort" -> {
        val event = mapOf(
          "clientId" to (payload["clientId"] as? String ?: ""),
          "rating" to (asInt(payload["rating"]) ?: 0)
        )
        if (mod != null) {
          mod.emitEvent("onRunEffort", event)
        } else if (rawJson != null) {
          return enqueuePendingOrConsume()
        }
      }
      "workoutEdit" -> {
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: ""),
          "clientId" to (payload["clientId"] as? String ?: ""),
          "action" to (payload["action"] as? String ?: "")
        )
        for (key in listOf("exerciseEntryId", "anchorEntryId", "setId", "exerciseId", "setType")) {
          (payload[key] as? String)?.let { event[key] = it }
        }
        for (key in listOf("weightKg", "reps", "distanceKm", "at", "armedAt")) {
          asDouble(payload[key])?.let { event[key] = it }
        }
        if (mod != null) {
          mod.emitEvent("onWorkoutEdit", event)
        } else if (rawJson != null) {
          return enqueuePendingOrConsume()
        }
      }
      "presetUpdateAnswer" -> {
        if (mod != null) {
          mod.emitEvent(
            "onPresetUpdateAnswer",
            mapOf(
              "sessionId" to (payload["sessionId"] as? String ?: ""),
              "update" to (payload["update"] as? Boolean ?: false),
              "waiting" to (payload["waiting"] as? Boolean ?: false)
            )
          )
        } else if (rawJson != null) {
          return enqueuePendingOrConsume()
        }
      }
      "recordingControl" -> {
        val event = mutableMapOf<String, Any?>(
          "sessionId" to (payload["sessionId"] as? String ?: ""),
          "action" to (payload["action"] as? String ?: "")
        )
        asDouble(payload["at"])?.let { event["at"] = it }
        mod?.emitEvent("onRecordingControl", event)
      }
      "recordingHeartRate" -> {
        mod?.emitEvent(
          "onRecordingHeartRate",
          mapOf(
            "sessionId" to (payload["sessionId"] as? String ?: ""),
            "clientId" to (payload["clientId"] as? String ?: ""),
            "samples" to asMapList(payload["samples"])
          )
        )
      }
      "fastStart" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val presetId = payload["presetId"] as? String ?: ""
        val clientId = payload["clientId"] as? String ?: ""
        val requestedStartedAt = asDouble(payload["startedAt"])?.toLong()?.takeIf { it > 0L }
        if (jsForeground && mod != null) {
          registerInFlightForegroundFastStart(payloadOwner, clientId)
          val event = mutableMapOf<String, Any?>(
            "presetId" to presetId,
            "clientId" to clientId,
            "ownerId" to payloadOwner
          )
          if (requestedStartedAt != null) {
            event["startedAt"] = requestedStartedAt.toDouble()
          }
          try {
            mod.emitEvent("onFastStartRequested", event)
          } catch (e: Throwable) {
            clearInFlightForegroundFastStart(clientId, payloadOwner)
            throw e
          }
        } else {
          val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
            ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          val fastMutex = fastOwnerMutex(payloadOwner)
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              fastMutex.withLock {
                withContext(Dispatchers.IO) {
                  performHeadlessFastStart(
                    context = context,
                    clientId = clientId,
                    presetId = presetId,
                    requestedStartedAt = requestedStartedAt,
                    payloadOwner = payloadOwner,
                    rawJson = rawJson,
                    expectedEpoch = retryEpoch
                  )
                }
              }
            } finally {
              finishHeadlessInFlight(context, retryEpoch, rawJson)
            }
          }
          return claim.outcome
        }
      }
      "fastEnd" -> {
        val payloadOwner = payload["ownerId"] as? String ?: ""
        val activeOwner = activeOwnerId(context)
        if (payloadOwner.isEmpty() || activeOwner.isEmpty() || payloadOwner != activeOwner) {
          return enqueuePendingOrConsume()
        }
        val clientId = payload["clientId"] as? String ?: ""
        val fastId = (payload["fastId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        val requestedStartedAt = asDouble(payload["startedAt"])?.toLong()?.takeIf { it > 0L }
        val endedAt = asDouble(payload["endedAt"])?.toLong()?.takeIf { it > 0L }
        if (jsForeground && mod != null) {
          val event = mutableMapOf<String, Any?>(
            "clientId" to clientId,
            "ownerId" to payloadOwner
          )
          if (fastId != null) {
            event["fastId"] = fastId
          }
          if (requestedStartedAt != null) {
            event["startedAt"] = requestedStartedAt.toDouble()
          }
          if (endedAt != null) {
            event["endedAt"] = endedAt.toDouble()
          }
          mod.emitEvent("onFastEndRequested", event)
        } else {
          val claim = persistForHeadlessLaunch(context, rawJson, retryEpoch)
            ?: return RouteOutcome.REJECTED
          if (claim.alreadyInFlight) return claim.outcome
          val fastMutex = fastOwnerMutex(payloadOwner)
          scope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
              fastMutex.withLock {
                withContext(Dispatchers.IO) {
                  performHeadlessFastEnd(
                    context = context,
                    clientId = clientId,
                    requestedFastId = fastId,
                    requestedStartedAt = requestedStartedAt,
                    requestedEndedAt = endedAt,
                    payloadOwner = payloadOwner,
                    rawJson = rawJson,
                    expectedEpoch = retryEpoch
                  )
                }
              }
            } finally {
              finishHeadlessInFlight(context, retryEpoch, rawJson)
            }
          }
          return claim.outcome
        }
      }
      "runLive" -> {
        val event = mutableMapOf<String, Any?>(
          "runId" to (payload["runId"] as? String ?: ""),
          "kind" to (payload["kind"] as? String ?: ""),
          "place" to (payload["place"] as? String ?: ""),
          "status" to (payload["status"] as? String ?: ""),
          "autoPaused" to (payload["autoPaused"] as? Boolean ?: false),
          "elapsed" to (asDouble(payload["elapsed"]) ?: 0.0),
          "distanceMeters" to (asDouble(payload["distanceMeters"]) ?: 0.0),
          "energyKcal" to (asDouble(payload["energyKcal"]) ?: 0.0),
          "lapCount" to (asInt(payload["lapCount"]) ?: 0),
          "sentAt" to (asDouble(payload["sentAt"]) ?: 0.0)
        )
        asDouble(payload["heartRate"])?.let { event["heartRate"] = it }
        (payload["stepLabel"] as? String)?.let { event["stepLabel"] = it }
        asDouble(payload["stepRemaining"])?.let { event["stepRemaining"] = it }
        (payload["nextLabel"] as? String)?.let { event["nextLabel"] = it }
        (payload["requestId"] as? String)?.let { event["requestId"] = it }
        (payload["autoPause"] as? Boolean)?.let { event["autoPause"] = it }
        (payload["voiceCues"] as? Boolean)?.let { event["voiceCues"] = it }
        (payload["paceAlert"] as? Boolean)?.let { event["paceAlert"] = it }
        (payload["heartRateAlert"] as? Boolean)?.let { event["heartRateAlert"] = it }
        activeModule?.emitEvent("onRunLive", event)
      }
      "runCue" -> {
        activeModule?.emitEvent(
          "onRunCue",
          mapOf(
            "id" to (payload["id"] as? String ?: ""),
            "text" to (payload["text"] as? String ?: ""),
            "interrupt" to (payload["interrupt"] as? Boolean ?: false),
            "language" to (payload["language"] as? String ?: "")
          )
        )
      }
      "runFinished" -> {
        val event = normalizedRunEvent(context, payload)
        rememberFinishedRun(context, event)
        activeModule?.emitEvent("onRunFinished", event)
      }
    }
    return RouteOutcome.CONSUMED
  }

  // ---- Heart-Rate Queue ----

  fun setTelemetryOwner(context: Context, ownerId: String) {
    val appCtx = context.applicationContext
    val shouldRevoke = synchronized(credentialsStateLock) {
      val previousOwner = appCtx
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(TELEMETRY_OWNER_KEY, "") ?: ""
      val revoke = ownerId.isEmpty() || (previousOwner.isNotEmpty() && previousOwner != ownerId)
      if (revoke) {
        invalidateCredentialsStateLocked(appCtx, newOwnerId = ownerId)
        synchronized(inboundLock) {
          purgeInboundQueueLocked(appCtx, retainOwnerId = ownerId)
        }
      } else {
        synchronized(hrLock) {
          appCtx
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(TELEMETRY_OWNER_KEY, ownerId)
            .apply()
        }
      }
      revoke
    }
    if (shouldRevoke) {
      // An account change, as in clearServerCredentials.
      GarminLink.clearAccount(appCtx)
      scope.launch(start = CoroutineStart.UNDISPATCHED) {
        syncCredentialsTransport(appCtx, forcePublish = false)
      }
    } else {
      scope.launch(start = CoroutineStart.UNDISPATCHED) {
        syncCredentialsTransport(appCtx, forcePublish = true)
      }
    }
  }

  internal fun getTelemetryOwner(context: Context): String {
    synchronized(credentialsStateLock) {
      return context.applicationContext
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(TELEMETRY_OWNER_KEY, "") ?: ""
    }
  }

  /**
   * The credentials generation, which every change of the signed-in server
   * credentials or of the owner raises once it is recorded here (a sign-in, a
   * sign-out, a server switch, recorded by the next credential sync).
   * GarminLink stamps its snapshot cache with it, so a copy an account change
   * failed to delete is not used once the change is recorded, after a
   * restart too.
   */
  internal fun getCredentialsGeneration(context: Context): Long {
    synchronized(credentialsStateLock) {
      return context.applicationContext
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getLong(CREDENTIALS_GENERATION_KEY, 0L)
    }
  }

  private fun hrQueueDir(context: Context): File {
    val dir = File(context.applicationContext.filesDir, "WatchHeartRateQueue")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun prepareHrQueue(context: Context) {
    if (!hrQueueLoaded) {
      val dir = hrQueueDir(context)
      val known = hrQueue.map { it.fileName }.toSet()
      val files = dir.listFiles()?.filter { it.name.endsWith(".json") && !known.contains(it.name) } ?: emptyList()
      for (file in files.sortedBy { it.name }) {
        try {
          val text = file.readText(Charsets.UTF_8)
          val event = jsonObjectToMap(JSONObject(text))
          val ownerId = event["ownerId"] as? String ?: ""
          if (ownerId.isEmpty()) {
            file.delete()
            droppedHrBatches += 1
            continue
          }
          val loadedClientId = event["clientId"] as? String ?: ""
          val legacyKey = if (loadedClientId.isEmpty()) legacyHeartRateDedupeKey(event) else ""
          hrQueue.add(
            QueuedHrBatch(
              event = event,
              fileName = file.name,
              stored = true,
              legacyTransferKey = legacyKey
            )
          )
        } catch (_: Throwable) {
          file.delete()
          droppedHrBatches += 1
        }
      }
      hrQueue.sortBy { it.fileName }
      hrQueueLoaded = true
      trimHrQueue(context)
    }
    val dir = hrQueueDir(context)
    for (batch in hrQueue) {
      if (!batch.stored) {
        batch.stored = writeHrBatch(dir, batch)
      }
    }
  }

  private fun writeHrBatch(dir: File, batch: QueuedHrBatch): Boolean {
    return try {
      val json = mapToJsonObject(batch.event).toString()
      File(dir, batch.fileName).writeText(json, Charsets.UTF_8)
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun trimHrQueue(context: Context) {
    val dir = hrQueueDir(context)
    var dropped = 0
    while (hrQueue.size > HEART_RATE_QUEUE_LIMIT) {
      val oldest = hrQueue.removeAt(0)
      File(dir, oldest.fileName).delete()
      dropped += 1
    }
    if (dropped > 0) {
      droppedHrBatches += dropped
    }
  }

  private fun buildHeartRateEvent(payload: Map<String, Any?>, verifiedOwner: String): Map<String, Any?> {
    val event = mutableMapOf<String, Any?>(
      "clientId" to (payload["clientId"] as? String ?: ""),
      "sessionId" to (payload["sessionId"] as? String ?: ""),
      "exerciseEntryId" to (payload["exerciseEntryId"] as? String ?: ""),
      "samples" to asMapList(payload["samples"])
    )
    asDouble(payload["activeEnergyKcal"])?.let { event["activeEnergyKcal"] = it }
    asDouble(payload["durationMinutes"])?.let { event["durationMinutes"] = it }
    val isDetached = payload["allowDetachedSync"] == true
    if (isDetached) {
      event["allowDetachedSync"] = true
    }
    val chunkGroupId = (payload["chunkGroupId"] as? String)?.trim().orEmpty()
    val chunkIndex = asExactInt(payload["chunkIndex"])
    val chunkCount = asExactInt(payload["chunkCount"])
    if (
      chunkGroupId.isNotEmpty() &&
      chunkCount != null &&
      chunkCount > 1 &&
      chunkIndex != null &&
      chunkIndex in 0 until chunkCount
    ) {
      event["chunkGroupId"] = chunkGroupId
      event["chunkIndex"] = chunkIndex
      event["chunkCount"] = chunkCount
    }
    if (verifiedOwner.isNotEmpty()) {
      event["ownerId"] = verifiedOwner
    }
    val clientId = event["clientId"] as? String ?: ""
    val queueId = event["queueId"] as? String ?: ""
    if (clientId.isEmpty() && queueId.isEmpty()) {
      event["queueId"] = UUID.randomUUID().toString()
    }
    return event
  }

  private enum class HeartRateRememberResult {
    STORED,
    DROPPED,
    RETRY_LATER
  }

  private fun legacyHeartRateDedupeKey(event: Map<String, Any?>): String {
    val canonical = JSONObject().apply {
      put("ownerId", event["ownerId"] as? String ?: "")
      put("sessionId", event["sessionId"] as? String ?: "")
      put("exerciseEntryId", event["exerciseEntryId"] as? String ?: "")
      put("samples", toJsonValue(asMapList(event["samples"])) ?: JSONArray())
      asDouble(event["activeEnergyKcal"])?.let { put("activeEnergyKcal", it) }
      asDouble(event["durationMinutes"])?.let { put("durationMinutes", it) }
      (event["chunkGroupId"] as? String)?.takeIf { it.isNotEmpty() }?.let {
        put("chunkGroupId", it)
        put("chunkIndex", asExactInt(event["chunkIndex"]) ?: -1)
        put("chunkCount", asExactInt(event["chunkCount"]) ?: -1)
      }
    }.toString()
    return try {
      val digest = java.security.MessageDigest.getInstance("SHA-256")
        .digest(canonical.toByteArray(Charsets.UTF_8))
      digest.joinToString("") { "%02x".format(it) }
    } catch (_: Throwable) {
      canonical
    }
  }

  private fun rememberHeartRateBatch(
    context: Context,
    event: Map<String, Any?>
  ): Pair<Map<String, Any?>, HeartRateRememberResult> {
    prepareHrQueue(context)
    val clientId = event["clientId"] as? String ?: ""
    val legacyTransferKey = if (clientId.isEmpty()) legacyHeartRateDedupeKey(event) else ""
    val existing = if (clientId.isNotEmpty()) {
      hrQueue.firstOrNull { (it.event["clientId"] as? String) == clientId }
    } else {
      hrQueue.firstOrNull {
        (it.event["clientId"] as? String).isNullOrEmpty() &&
          it.legacyTransferKey.isNotEmpty() &&
          it.legacyTransferKey == legacyTransferKey
      }
    }
    if (existing != null) {
      return existing.event to if (existing.stored) {
        HeartRateRememberResult.STORED
      } else {
        HeartRateRememberResult.RETRY_LATER
      }
    }
    val ownerId = event["ownerId"] as? String ?: ""
    if (ownerId.isEmpty()) {
      droppedHrBatches += 1
      return event to HeartRateRememberResult.DROPPED
    }
    val nowMs = System.currentTimeMillis()
    val stampedEvent = if (asDouble(event["receivedAtMs"])?.let { it.isFinite() && it > 0.0 } == true) {
      event
    } else {
      LinkedHashMap(event).apply {
        put("receivedAtMs", nowMs.toDouble())
      }
    }
    val encoded = mapToJsonObject(stampedEvent).toString().toByteArray(Charsets.UTF_8)
    if (encoded.size > HEART_RATE_BATCH_BYTE_LIMIT) {
      droppedHrBatches += 1
      return stampedEvent to HeartRateRememberResult.DROPPED
    }
    val fileName = "$nowMs-${UUID.randomUUID()}.json"
    val dir = hrQueueDir(context)
    val batch = QueuedHrBatch(
      event = stampedEvent,
      fileName = fileName,
      stored = false,
      legacyTransferKey = legacyTransferKey
    )
    batch.stored = writeHrBatch(dir, batch)
    hrQueue.add(batch)
    trimHrQueue(context)
    val result = if (batch.stored && hrQueue.any { it === batch }) {
      HeartRateRememberResult.STORED
    } else {
      HeartRateRememberResult.RETRY_LATER
    }
    return stampedEvent to result
  }

  fun pendingHeartRateBatches(context: Context): List<Map<String, Any?>> {
    synchronized(hrLock) {
      prepareHrQueue(context)
      return hrQueue.map { it.event }
    }
  }

  fun ackHeartRateBatches(context: Context, clientIds: List<String>) {
    val ids = clientIds.toSet()
    synchronized(hrLock) {
      prepareHrQueue(context)
      val dir = hrQueueDir(context)
      hrQueue.removeAll { batch ->
        val cId = batch.event["clientId"] as? String ?: ""
        val qId = batch.event["queueId"] as? String ?: ""
        val matches = (cId.isNotEmpty() && ids.contains(cId)) || (qId.isNotEmpty() && ids.contains(qId))
        if (!matches) false else {
          val file = File(dir, batch.fileName)
          !file.exists() || file.delete()
        }
      }
    }
  }

  fun takeDroppedHeartRateBatchCount(): Int {
    synchronized(hrLock) {
      val count = droppedHrBatches
      droppedHrBatches = 0
      return count
    }
  }

  // ---- Run Queue ----

  private fun runQueueFile(context: Context): File {
    val dir = File(context.applicationContext.filesDir, "WatchRunQueue")
    if (!dir.exists()) dir.mkdirs()
    return File(dir, "pending.json")
  }

  private fun loadRunQueue(context: Context) {
    if (runQueueLoaded) return
    runQueueLoaded = true
    val file = runQueueFile(context)
    if (!file.exists()) return
    try {
      val arr = JSONArray(file.readText(Charsets.UTF_8))
      val known = runQueue.mapNotNull { it["clientId"] as? String }.toSet()
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val map = jsonObjectToMap(obj)
        val id = map["clientId"] as? String ?: ""
        if (id.isNotEmpty() && !known.contains(id)) {
          runQueue.add(map)
        }
      }
    } catch (_: Throwable) {}
  }

  private fun writeRunQueue(context: Context, rows: List<Map<String, Any?>> = runQueue): Boolean {
    return try {
      val arr = JSONArray()
      for (row in rows) {
        arr.put(mapToJsonObject(row))
      }
      runQueueFile(context).writeText(arr.toString(), Charsets.UTF_8)
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun normalizedRunEvent(
    context: Context,
    payload: Map<String, Any?>
  ): Map<String, Any?> {
    val ownerId = (payload["ownerId"] as? String)?.takeIf { it.isNotEmpty() }
      ?: getTelemetryOwner(context)
    val event = mutableMapOf<String, Any?>(
      "clientId" to (payload["clientId"] as? String ?: ""),
      "ownerId" to ownerId,
      "kind" to (payload["kind"] as? String ?: ""),
      "place" to (payload["place"] as? String ?: ""),
      "startedAt" to (asDouble(payload["startedAt"]) ?: 0.0),
      "endedAt" to (asDouble(payload["endedAt"]) ?: 0.0),
      "activeSeconds" to (asDouble(payload["activeSeconds"]) ?: 0.0),
      "distanceMeters" to (asDouble(payload["distanceMeters"]) ?: 0.0),
      "activeEnergyKcal" to (asDouble(payload["activeEnergyKcal"]) ?: 0.0),
      "route" to (payload["route"] as? List<*> ?: emptyList<Any>()),
      "heartRate" to (payload["heartRate"] as? List<*> ?: emptyList<Any>()),
      "laps" to asDoubleList(payload["laps"]),
      "lapDistances" to asDoubleList(payload["lapDistances"]),
      "distanceSeries" to (payload["distanceSeries"] as? List<*> ?: emptyList<Any>()),
      "planId" to (payload["planId"] as? String ?: ""),
      "programId" to (payload["programId"] as? String ?: ""),
      "programIndex" to (asInt(payload["programIndex"]) ?: -1),
      "planCompleted" to (payload["planCompleted"] as? Boolean ?: false)
    )
    asDouble(payload["distanceScale"])?.let { event["distanceScale"] = it }
    asDouble(payload["estimatedDistanceMeters"])?.let { event["estimatedDistanceMeters"] = it }
    asInt(payload["steps"])?.let { event["steps"] = it }
    return event
  }

  private fun rememberFinishedRun(context: Context, event: Map<String, Any?>) {
    val clientId = event["clientId"] as? String ?: ""
    if (clientId.isEmpty()) return
    synchronized(runLock) {
      loadRunQueue(context)
      if (runQueue.any { (it["clientId"] as? String) == clientId }) return
      runQueue.add(event)
      while (runQueue.size > RUN_QUEUE_LIMIT) {
        runQueue.removeAt(0)
      }
      writeRunQueue(context)
    }
  }

  fun pendingWatchRuns(context: Context): List<Map<String, Any?>> {
    val ownerId = getTelemetryOwner(context)
    if (ownerId.isEmpty()) return emptyList()
    synchronized(runLock) {
      loadRunQueue(context)
      return runQueue.filter { (it["ownerId"] as? String) == ownerId }
    }
  }

  fun ackWatchRuns(context: Context, clientIds: List<String>) {
    val ids = clientIds.toSet()
    val purgedOwners = ids
      .filter { it.startsWith("owner:") }
      .map { it.removePrefix("owner:") }
      .filter { it.isNotEmpty() }
      .toSet()
    synchronized(runLock) {
      loadRunQueue(context)
      val next = runQueue.filter { row ->
        val id = row["clientId"] as? String ?: return@filter true
        val ownerId = row["ownerId"] as? String ?: ""
        !ids.contains(id) && (ownerId.isEmpty() || !purgedOwners.contains(ownerId))
      }.toMutableList()
      if (writeRunQueue(context, next)) {
        runQueue.clear()
        runQueue.addAll(next)
      }
    }
  }

  // ---- Conversion Helpers ----

  fun withoutNulls(map: Map<String, Any?>): Map<String, Any?> {
    val out = mutableMapOf<String, Any?>()
    for ((k, v) in map) {
      val cleaned = cleanValue(v)
      if (cleaned != null) {
        out[k] = cleaned
      }
    }
    return out
  }

  private fun cleanValue(value: Any?): Any? {
    return when (value) {
      null, JSONObject.NULL -> null
      is Double -> if (value.isFinite()) value else null
      is Float -> if (value.isFinite()) value else null
      is DoubleArray -> value.filter { it.isFinite() }
      is FloatArray -> value.filter { it.isFinite() }
      is Map<*, *> -> {
        val m = mutableMapOf<String, Any?>()
        for ((k, v) in value) {
          val key = k as? String ?: continue
          val c = cleanValue(v)
          if (c != null) m[key] = c
        }
        m
      }
      is Iterable<*> -> value.mapNotNull { cleanValue(it) }
      is Array<*> -> value.mapNotNull { cleanValue(it) }
      else -> value
    }
  }

  fun mapToJsonObject(map: Map<String, Any?>): JSONObject {
    val obj = JSONObject()
    for ((k, v) in map) {
      val converted = toJsonValue(v)
      if (converted != null) {
        obj.put(k, converted)
      }
    }
    return obj
  }

  private fun toJsonValue(value: Any?): Any? {
    return when (value) {
      null, JSONObject.NULL -> null
      is Double -> if (value.isFinite()) value else null
      is Float -> if (value.isFinite()) value else null
      is DoubleArray -> {
        val arr = JSONArray()
        for (item in value) {
          if (item.isFinite()) arr.put(item)
        }
        arr
      }
      is FloatArray -> {
        val arr = JSONArray()
        for (item in value) {
          if (item.isFinite()) arr.put(item.toDouble())
        }
        arr
      }
      is Map<*, *> -> {
        val sub = JSONObject()
        for ((k, v) in value) {
          val key = k as? String ?: continue
          val c = toJsonValue(v)
          if (c != null) sub.put(key, c)
        }
        sub
      }
      is Iterable<*> -> {
        val arr = JSONArray()
        for (item in value) {
          val c = toJsonValue(item)
          if (c != null) arr.put(c)
        }
        arr
      }
      is Array<*> -> {
        val arr = JSONArray()
        for (item in value) {
          val c = toJsonValue(item)
          if (c != null) arr.put(c)
        }
        arr
      }
      else -> value
    }
  }

  fun jsonObjectToMap(obj: JSONObject): Map<String, Any?> {
    val map = mutableMapOf<String, Any?>()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      val raw = obj.opt(key)
      if (raw != null && raw !== JSONObject.NULL) {
        map[key] = fromJsonValue(raw)
      }
    }
    return map
  }

  private fun fromJsonValue(raw: Any?): Any? {
    return when (raw) {
      null, JSONObject.NULL -> null
      is JSONObject -> jsonObjectToMap(raw)
      is JSONArray -> {
        val list = mutableListOf<Any?>()
        for (i in 0 until raw.length()) {
          val v = raw.opt(i)
          if (v != null && v !== JSONObject.NULL) {
            list.add(fromJsonValue(v))
          }
        }
        list
      }
      else -> raw
    }
  }

  private fun asDouble(value: Any?): Double? {
    return when (value) {
      is Double -> value
      is Number -> value.toDouble()
      is String -> value.toDoubleOrNull()
      else -> null
    }
  }

  private fun asInt(value: Any?): Int? {
    return when (value) {
      is Int -> value
      is Number -> value.toInt()
      is String -> value.toIntOrNull()
      else -> null
    }
  }

  private fun asExactInt(value: Any?): Int? {
    return when (value) {
      is Int -> value
      is Short -> value.toInt()
      is Byte -> value.toInt()
      is Long ->
        if (value in Int.MIN_VALUE.toLong()..Int.MAX_VALUE.toLong()) value.toInt() else null
      is Double ->
        if (
          value.isFinite() &&
          value == kotlin.math.truncate(value) &&
          value >= Int.MIN_VALUE.toDouble() &&
          value <= Int.MAX_VALUE.toDouble()
        ) {
          value.toInt()
        } else {
          null
        }
      is Float -> {
        val d = value.toDouble()
        if (
          d.isFinite() &&
          d == kotlin.math.truncate(d) &&
          d >= Int.MIN_VALUE.toDouble() &&
          d <= Int.MAX_VALUE.toDouble()
        ) {
          d.toInt()
        } else {
          null
        }
      }
      is String -> value.trim().toIntOrNull()
      else -> null
    }
  }

  private fun asMapList(value: Any?): List<Map<String, Any?>> {
    val list = value as? Iterable<*> ?: return emptyList()
    return list.mapNotNull { item ->
      @Suppress("UNCHECKED_CAST")
      item as? Map<String, Any?>
    }
  }

  private fun asDoubleList(value: Any?): List<Double> {
    val list = value as? Iterable<*> ?: return emptyList()
    return list.mapNotNull { asDouble(it) }
  }
}

class WatchConnectivityModule : Module() {
  private var messageListener: MessageClient.OnMessageReceivedListener? = null
  private var dataListener: DataClient.OnDataChangedListener? = null
  private var capabilityListener: CapabilityClient.OnCapabilityChangedListener? = null

  fun emitEvent(name: String, body: Map<String, Any?>) {
    try {
      sendEvent(name, body)
    } catch (_: Throwable) {}
  }

  override fun definition() = ModuleDefinition {
    Name("WatchConnectivity")

    Events(
      "onReachabilityChange",
      "onCheckIn",
      "onContextRequest",
      "onWaterIntake",
      "onWaterDelete",
      "onWaterTapCancel",
      "onMedicationTaken",
      "onSetCompleted",
      "onSetUncompleted",
      "onRestChanged",
      "onSetTimerStarted",
      "onSetTimerStopped",
      "onHeartRateBatch",
      "onLiveHeartRate",
      "onWorkoutEffort",
      "onWorkoutStop",
      "onWorkoutDiscard",
      "onWorkoutStartRequested",
      "onWorkoutEdit",
      "onPresetUpdateAnswer",
      "onRecordingControl",
      "onRecordingHeartRate",
      "onFastStartRequested",
      "onFastEndRequested",
      "onRunLive",
      "onRunCue",
      "onRunFinished",
      "onRunEffort",
      "onGarminStatusChange",
      "onGarminResync",
      "onWatchServerSynced"
    )

    // The Garmin link is not started here: JS starts it (`startGarmin`) only
    // where the Garmin feature is on, so other installs never initialise the
    // Connect IQ SDK and its exported broadcast receiver. A later process
    // starts it before JS (WatchConnectivityPackage) until `stopGarmin`.
    OnCreate {
      WatchConnectivityHub.activeModule = this@WatchConnectivityModule
      val ctx = appContext.reactContext ?: return@OnCreate
      WatchConnectivityHub.initialize(ctx)
      registerWearListeners(ctx)
      WatchConnectivityHub.flushQueuedInboundEvents(ctx)
    }

    OnDestroy {
      val ctx = appContext.reactContext
      if (ctx != null) {
        unregisterWearListeners(ctx)
      }
      GarminLink.setResyncListening(this@WatchConnectivityModule, false)
      if (WatchConnectivityHub.activeModule === this@WatchConnectivityModule) {
        WatchConnectivityHub.activeModule = null
      }
    }

    // The module lives as long as the React instance, but JS listens for
    // onGarminResync only while the Garmin feature is on (server reachable or
    // not). An event emitted with no listener is lost, so then the link
    // answers itself: a watch that asked gets the cached snapshot (or
    // accountCleared), and a watch that connects, or the SDK getting ready,
    // gets the cache only once JS has listened in this process.
    OnStartObserving("onGarminResync") {
      GarminLink.setResyncListening(this@WatchConnectivityModule, true)
    }

    OnStopObserving("onGarminResync") {
      GarminLink.setResyncListening(this@WatchConnectivityModule, false)
    }

    Function("isSupported") {
      val ctx = appContext.reactContext
      if (ctx != null && !WatchConnectivityHub.isSupportedFlag.get()) {
        WatchConnectivityHub.initialize(ctx)
      }
      WatchConnectivityHub.isSupportedFlag.get()
    }

    Function("isReachable") {
      val ctx = appContext.reactContext
      if (ctx != null) {
        WatchConnectivityHub.refreshNodes(ctx)
      }
      WatchConnectivityHub.isReachableFlag.get()
    }

    Function("isPaired") {
      val ctx = appContext.reactContext
      if (ctx != null) {
        WatchConnectivityHub.refreshNodes(ctx)
      }
      WatchConnectivityHub.isPairedFlag.get()
    }

    AsyncFunction("updateContext") { context: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      val payload = context.toHashMap()
      val ingressSeq = WatchConnectivityHub.nextContextIngressSeq.incrementAndGet()
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.putApplicationContext(ctx, payload, ingressSeq)
      }
    }

    AsyncFunction("sendComplicationConfig") { config: ReadableMap, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("E_NO_CONTEXT", "React context unavailable", null)
        return@AsyncFunction
      }
      val payload = config.toHashMap()
      WatchConnectivityHub.scope.launch {
        try {
          val ok = WatchConnectivityHub.sendComplicationConfig(ctx, payload)
          if (ok) {
            promise.resolve(null)
          } else {
            promise.reject(
              "E_SEND_COMPLICATION_CONFIG",
              "Failed to send complication configuration to Wear OS",
              null
            )
          }
        } catch (e: Throwable) {
          promise.reject(
            "E_SEND_COMPLICATION_CONFIG",
            e.message ?: "Failed to send complication configuration to Wear OS",
            e
          )
        }
      }
    }

    AsyncFunction("sendAck") { clientId: String, ok: Boolean ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      WatchConnectivityHub.recordForegroundMedicationAck(ctx, clientId, ok)
      val ownersToDrain = WatchConnectivityHub.clearFastStartAndCollectDrainOwners(ctx, clientId, ok)
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(
          ctx,
          mapOf("type" to "ack", "clientId" to clientId, "ok" to ok),
          durable = false
        )
        for (ownerId in ownersToDrain) {
          WatchConnectivityHub.drainQueuedFastEndsForOwnerUnderMutex(ctx, ownerId)
        }
      }
    }

    AsyncFunction("sendFastAck") { clientId: String, ok: Boolean, fastKnown: Boolean, fast: ReadableMap? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      val (expectedOwner, expectedGeneration) = WatchConnectivityHub.snapshotActiveFastAckAuth(ctx)
      val ownersToDrain = WatchConnectivityHub.clearFastStartAndCollectDrainOwners(ctx, clientId, ok)
      val fastJson = fast?.toHashMap()?.let {
        try {
          WatchConnectivityHub.mapToJsonObject(WatchConnectivityHub.withoutNulls(it))
        } catch (e: Throwable) {
          Log.w(TAG, "sendFastAck fast payload serialization failed: ${e.message}")
          null
        }
      }
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendSerializedFastAck(
          ctx,
          expectedOwner,
          expectedGeneration,
          WatchConnectivityHub.buildFastAckPayload(
            clientId = clientId,
            ok = ok,
            fastKnown = fastKnown,
            fast = fastJson
          )
        )
        for (ownerId in ownersToDrain) {
          WatchConnectivityHub.drainQueuedFastEndsForOwnerUnderMutex(ctx, ownerId)
        }
      }
    }

    AsyncFunction("startWorkout") { plan: ReadableMap, promise: Promise ->
      val ctx = appContext.reactContext
      val ingressEpochs = WatchConnectivityHub.snapshotConnectivityEpochsIfPaired()
      if (ctx == null || ingressEpochs == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val payload = plan.toHashMap().toMutableMap()
      payload["type"] = "workoutStart"
      val sessionId = (payload["sessionId"] as? String).orEmpty()
      val mySeq = WatchConnectivityHub.workoutStartOrderSeq.incrementAndGet()
      val sessionSeqCounter = if (sessionId.isNotEmpty()) {
        WatchConnectivityHub.workoutSessionLifecycleSeq.computeIfAbsent(sessionId) { AtomicLong(0L) }
      } else {
        null
      }
      val mySessionSeq = sessionSeqCounter?.incrementAndGet() ?: 0L
      val activeOwner = WatchConnectivityHub.getTelemetryOwner(ctx)
      if (activeOwner.isNotEmpty() && (payload["ownerId"] as? String).isNullOrEmpty()) {
        payload["ownerId"] = activeOwner
      }
      WatchConnectivityHub.recordWatchWorkoutStartAssociation(
        ctx,
        sessionId = payload["sessionId"] as? String,
        ownerId = payload["ownerId"] as? String
      )
      WatchConnectivityHub.enqueueWorkoutLifecycle {
        try {
          if (WatchConnectivityHub.workoutStartOrderSeq.get() != mySeq) {
            promise.resolve(false)
            return@enqueueWorkoutLifecycle
          }
          if (sessionSeqCounter != null && sessionSeqCounter.get() != mySessionSeq) {
            promise.resolve(false)
            return@enqueueWorkoutLifecycle
          }
          if (!WatchConnectivityHub.isPairedAndRemovalEpochCurrent(ingressEpochs)) {
            promise.resolve(false)
            return@enqueueWorkoutLifecycle
          }
          val result = WatchConnectivityHub.sendMessageOrTransfer(
            ctx,
            payload,
            durable = true,
            slotKey = "latest",
            epochsAtStart = ingressEpochs
          )
          val ok = (result.liveSent || result.durableQueued) &&
            WatchConnectivityHub.isPairedAndRemovalEpochCurrent(ingressEpochs)
          if (ok) {
            WatchConnectivityHub.lastWorkoutArmedAtMs.set(System.currentTimeMillis())
            WatchConnectivityHub.launchWatchApp(ctx, "workout", expectedEpochs = ingressEpochs)
          }
          promise.resolve(ok)
        } catch (e: CancellationException) {
          promise.resolve(false)
          throw e
        } catch (e: Throwable) {
          Log.w(TAG, "startWorkout failed: ${e.message}")
          promise.resolve(false)
        }
      }
    }

    AsyncFunction("sendExerciseImage") { image: ReadableMap ->
      val ctx = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      if (!WatchConnectivityHub.isSupportedFlag.get()) {
        throw IllegalStateException("Wearable connectivity unsupported")
      }
      if (!WatchConnectivityHub.isPairedFlag.get()) {
        return@AsyncFunction
      }
      val map = image.toHashMap()
      val key = (map["key"] as? String)?.trim()
      val index = (map["index"] as? Number)?.toInt()
      val uriStr = map["uri"] as? String
      if (key.isNullOrEmpty() || key.length > 80 || index == null || index !in 0..1 || uriStr.isNullOrEmpty()) {
        throw IllegalArgumentException("Invalid exercise image payload")
      }
      val parsed = Uri.parse(uriStr)
      val filePath = if (parsed.scheme == "file") parsed.path else null
      if (filePath.isNullOrEmpty()) {
        throw IllegalArgumentException("Exercise image uri must be a file:// URL")
      }
      val file = File(filePath).canonicalFile
      val cacheRoot = ctx.cacheDir.canonicalFile.path
      val filesRoot = ctx.filesDir.canonicalFile.path
      val insideAppStorage = file.path.startsWith("$cacheRoot${File.separator}") ||
        file.path.startsWith("$filesRoot${File.separator}")
      if (!insideAppStorage || !file.isFile) {
        throw IllegalArgumentException("Exercise image file unreadable")
      }
      val bytes = file.readBytes()
      if (bytes.isEmpty() || bytes.size > 256 * 1024) {
        throw IllegalArgumentException("Exercise image size out of bounds")
      }
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendExerciseImage(ctx, key, index, bytes)
      }
    }

    AsyncFunction("updateWorkoutPlan") { plan: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = plan.toHashMap().toMutableMap()
      payload["type"] = "workoutPlanUpdate"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(ctx, payload, durable = true, slotKey = "latest")
      }
    }

    AsyncFunction("updateRecordingState") { state: ReadableMap, durable: Boolean ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = state.toHashMap().toMutableMap()
      payload["type"] = "recordingState"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(
          ctx,
          payload,
          durable = durable,
          slotKey = "latest"
        )
      }
      if (durable && payload["status"] as? String == "recording") {
        WatchConnectivityHub.launchWatchApp(ctx, "workout")
      }
    }

    AsyncFunction("startRun") { request: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = request.toHashMap().toMutableMap()
      payload["type"] = "runStart"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(ctx, payload, durable = true, slotKey = "latest")
      }
      WatchConnectivityHub.launchWatchApp(ctx, "workout")
    }

    AsyncFunction("sendRunControl") { control: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = control.toHashMap().toMutableMap()
      payload["type"] = "runControl"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(ctx, payload, durable = true, slotKey = "latest")
      }
    }

    AsyncFunction("sendRunCueAck") { id: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(
          ctx,
          mapOf("type" to "runCueAck", "id" to id),
          durable = false
        )
      }
    }

    AsyncFunction("stopWorkout") { sessionId: String, stoppedAt: String, discarded: Boolean?, promise: Promise ->
      if (sessionId.isNotEmpty()) {
        WatchConnectivityHub.workoutSessionLifecycleSeq
          .computeIfAbsent(sessionId) { AtomicLong(0L) }
          .incrementAndGet()
      }
      val ctx = appContext.reactContext
      val ingressEpochs = WatchConnectivityHub.snapshotConnectivityEpochsIfPaired()
      if (ctx == null || ingressEpochs == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val payload = mapOf(
        "type" to "workoutStop",
        "sessionId" to sessionId,
        "stoppedAt" to stoppedAt,
        "discarded" to (discarded ?: false)
      )
      val safeSlotKey = sessionId.replace(Regex("[^a-zA-Z0-9_-]"), "_").ifEmpty { "latest" }
      WatchConnectivityHub.enqueueWorkoutLifecycle {
        try {
          if (!WatchConnectivityHub.isPairedAndRemovalEpochCurrent(ingressEpochs)) {
            promise.resolve(false)
            return@enqueueWorkoutLifecycle
          }
          val result = WatchConnectivityHub.sendMessageOrTransfer(
            ctx,
            payload,
            durable = true,
            slotKey = safeSlotKey,
            epochsAtStart = ingressEpochs
          )
          promise.resolve(result.durableQueued)
        } catch (e: CancellationException) {
          promise.resolve(false)
          throw e
        } catch (e: Throwable) {
          Log.w(TAG, "stopWorkout failed: ${e.message}")
          promise.resolve(false)
        }
      }
    }

    AsyncFunction("updateIntervalTiming") { timing: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = timing.toHashMap().toMutableMap()
      payload["type"] = "intervalTiming"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(ctx, payload, durable = true, slotKey = "latest")
      }
    }

    AsyncFunction("updateSetTargets") { update: ReadableMap ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      if (!WatchConnectivityHub.isPairedFlag.get()) return@AsyncFunction
      val payload = update.toHashMap().toMutableMap()
      payload["type"] = "setTargets"
      WatchConnectivityHub.scope.launch {
        WatchConnectivityHub.sendMessageOrTransfer(ctx, payload, durable = true, slotKey = "latest")
      }
    }

    AsyncFunction("setTelemetryOwner") { ownerId: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      WatchConnectivityHub.setTelemetryOwner(ctx, ownerId)
    }

    AsyncFunction("setServerCredentials") { baseUrl: String, headers: ReadableMap, expectedOwnerId: String? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      val cleanHeaders = headers.toHashMap().entries.mapNotNull { (k, v) ->
        val str = v?.toString()
        if (!str.isNullOrBlank()) k to str else null
      }.toMap()
      WatchConnectivityHub.setServerCredentials(ctx, baseUrl, cleanHeaders, expectedOwnerId)
    }

    AsyncFunction("clearServerCredentials") {
      val ctx = appContext.reactContext
      if (ctx != null) {
        WatchConnectivityHub.clearServerCredentials(ctx)
      }
    }

    AsyncFunction("pendingHeartRateBatches") {
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      WatchConnectivityHub.pendingHeartRateBatches(ctx)
    }

    AsyncFunction("ackHeartRateBatches") { clientIds: List<String> ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      WatchConnectivityHub.ackHeartRateBatches(ctx, clientIds)
    }

    AsyncFunction("pendingWatchRuns") {
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      WatchConnectivityHub.pendingWatchRuns(ctx)
    }

    AsyncFunction("ackWatchRuns") { clientIds: List<String> ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      WatchConnectivityHub.ackWatchRuns(ctx, clientIds)
    }

    AsyncFunction("takeDroppedHeartRateBatchCount") {
      WatchConnectivityHub.takeDroppedHeartRateBatchCount()
    }

    // Garmin Connect is installed, or the development simulator switch is on.
    Function("isGarminAvailable") {
      val ctx = appContext.reactContext ?: return@Function false
      GarminLink.isAvailable(ctx)
    }

    // The development switch: talk to the Connect IQ simulator over ADB
    // instead of watches through Garmin Connect. Always false in a build that
    // is not debuggable.
    Function("isGarminSimulator") {
      val ctx = appContext.reactContext ?: return@Function false
      GarminLink.isSimulatorOn(ctx)
    }

    // Sets that switch and resolves with the status like startGarmin, or
    // rejects when it could not be stored. A link already started through
    // Garmin Connect moves to the simulator only when the app process starts
    // again (the SDK cannot close its ADB connection); one on the simulator
    // stops sending to it at once when the switch goes off and holds its port;
    // one not started yet in this process starts in the new mode.
    AsyncFunction("setGarminSimulator") { on: Boolean, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve(GarminLink.status())
        return@AsyncFunction
      }
      GarminLink.setSimulator(
        ctx,
        on,
        onStatus = { status -> promise.resolve(status) },
        onError = { message -> promise.reject("ERR_GARMIN_SIMULATOR", message, null) }
      )
    }

    // Starts the Garmin link if Garmin Connect is installed (checked again on
    // every call), or the development simulator switch is on, and re-reads
    // the paired watches; idempotent. Resolves with
    // the status. Nothing below does anything for Garmin until the link is
    // started, here or at a process start with the link turned on
    // (WatchConnectivityPackage).
    AsyncFunction("startGarmin") { promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve(GarminLink.status())
        return@AsyncFunction
      }
      GarminLink.startFromJs(ctx) { status -> promise.resolve(status) }
    }

    // Turns the link off and forgets that startGarmin turned it on, so the
    // next process start leaves the SDK alone. JS calls it where the Garmin
    // feature is off, so a flag a development build left behind cannot keep
    // the SDK running in a release install. A binder registration Garmin
    // Connect may hold is unregistered first, so it can resolve only once the
    // SDK has bound (at most the init watchdog). Keeps the snapshot cache.
    AsyncFunction("stopGarmin") { promise: Promise ->
      GarminLink.stop(appContext.reactContext) { promise.resolve() }
    }

    // Unavailable with no watches until the link is started; never starts it.
    AsyncFunction("garminStatus") {
      GarminLink.status()
    }

    // Sends one message to one Garmin watch as JS built it (plus the seq and
    // origin every send carries); JS decides what
    // each watch gets (services/garminSync.ts). Resolves with the
    // GarminSendResult wire string; failed until the link is started.
    AsyncFunction("sendGarminMessage") { deviceId: String, message: ReadableMap, promise: Promise ->
      GarminLink.sendMessage(deviceId, message.toHashMap()) { result -> promise.resolve(result.wire) }
    }

    // The Garmin half of clearServerCredentials, for a sign-out or server
    // switch that keeps the Wear OS credentials: deletes the cached snapshot,
    // answers queued sends failed and sends accountCleared to every connected
    // watch. Rejects when the stored snapshot could not be deleted; the
    // watches are emptied all the same.
    AsyncFunction("clearGarminAccount") { promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve()
        return@AsyncFunction
      }
      GarminLink.clearAccount(ctx) { failure ->
        if (failure == null) {
          promise.resolve()
        } else {
          promise.reject("ERR_GARMIN_CACHE", failure.message, failure)
        }
      }
    }

    // The cached snapshot message as stored, or null when nothing is stored
    // for this account. A copy that cannot be used (unreadable, or from before
    // the current sign-in) rejects instead, so JS never mistakes it for a
    // signed-out phone and empties a watch that should keep its figures.
    AsyncFunction("getGarminSnapshotCache") { promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ERR_GARMIN_CACHE", "React context unavailable", null)
        return@AsyncFunction
      }
      GarminLink.readSnapshotCache(ctx) { message, unusable ->
        if (unusable != null) {
          promise.reject("ERR_GARMIN_CACHE", "The stored Garmin snapshot cannot be used: $unusable", null)
        } else {
          promise.resolve(message)
        }
      }
    }

    // Whether a message fits the Connect IQ cap as the link sends it
    // (GarminWire's estimate, with room for seq and origin). JS asks before it
    // caches a snapshot, so the copy the link replays on its own is one it
    // can send.
    Function("garminMessageFits") { message: ReadableMap ->
      try {
        GarminOutboundMessage.prepare(message.toHashMap()).fits()
      } catch (_: Throwable) {
        false
      }
    }

    // The latest snapshot message, replayed natively only while nothing in JS
    // listens for onGarminResync; null deletes it.
    AsyncFunction("setGarminSnapshotCache") { message: ReadableMap?, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ERR_GARMIN_CACHE", "React context unavailable", null)
        return@AsyncFunction
      }
      GarminLink.setSnapshotCache(ctx, message?.toHashMap()) { failure ->
        if (failure == null) {
          promise.resolve()
        } else {
          promise.reject("ERR_GARMIN_CACHE", failure.message, failure)
        }
      }
    }

    AsyncFunction("openGarminApp") { deviceId: String, promise: Promise ->
      if (appContext.reactContext == null) {
        promise.resolve("failed")
        return@AsyncFunction
      }
      GarminLink.openApp(deviceId) { result -> promise.resolve(result) }
    }

    AsyncFunction("pendingDirectSyncNotices") {
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      WatchConnectivityHub.pendingDirectSyncNotices(ctx)
    }

    AsyncFunction("ackDirectSyncNotice") { noticeKey: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction
      WatchConnectivityHub.ackDirectSyncNotice(ctx, noticeKey)
    }

    AsyncFunction("ackDetachedWorkoutEvent") { type: String, ownerId: String, dedupeId: String ->
      val ctx = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      if (!WatchConnectivityHub.ackDetachedWorkoutEvent(ctx, type, ownerId, dedupeId)) {
        throw IllegalStateException("Failed to acknowledge detached workout event")
      }
    }
  }

  private fun registerWearListeners(context: Context) {
    if (!WatchConnectivityHub.isSupportedFlag.get()) return
    val appCtx = context.applicationContext
    try {
      val capListener = CapabilityClient.OnCapabilityChangedListener {
        WatchConnectivityHub.refreshNodes(appCtx, force = true)
      }
      capabilityListener = capListener
      Wearable.getCapabilityClient(appCtx).addListener(
        capListener,
        Uri.parse("wear://"),
        CapabilityClient.FILTER_PREFIX
      )
    } catch (_: Throwable) {}
  }

  private fun unregisterWearListeners(context: Context) {
    val appCtx = context.applicationContext
    try {
      messageListener?.let { Wearable.getMessageClient(appCtx).removeListener(it) }
      dataListener?.let { Wearable.getDataClient(appCtx).removeListener(it) }
      capabilityListener?.let { Wearable.getCapabilityClient(appCtx).removeListener(it) }
    } catch (_: Throwable) {}
    messageListener = null
    dataListener = null
    capabilityListener = null
  }
}
