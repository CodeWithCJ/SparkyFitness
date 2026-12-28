package com.sparkyapps.sparkyfitness.wear

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.StringRes
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import com.SparkyApps.SparkyFitnessMobile.R
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMap
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.yield
import java.util.concurrent.atomic.AtomicLong
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.util.UUID

class WearSessionManager private constructor(private val appContext: Context) :
  WearSessionTransport {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  val checkInStore = CheckInStore(appContext)
  val workoutStore = WorkoutSessionStore(appContext)
  val recordingStore = RecordingStore(appContext)
  val runStore = WatchRunStore(appContext)
  val demoStore = ExerciseDemoStore(appContext)
  val customComplicationStore = CustomComplicationStore(appContext)
  val sensorsController = WatchSensorsController(appContext, this)

  private val _requestedPage = MutableStateFlow<WatchPage?>(null)
  val requestedPage: StateFlow<WatchPage?> = _requestedPage.asStateFlow()

  private val _showSleepDetail = MutableStateFlow(false)
  val showSleepDetail: StateFlow<Boolean> = _showSleepDetail.asStateFlow()

  private var telemetryOwner: String = "watch"
  private val seenCommandKeys = LinkedHashSet<String>()
  private val lastContextRequestMs = AtomicLong(0L)
  private val lastDirectRefreshMs = AtomicLong(0L)
  private val outboundSeq = AtomicLong(0L)
  private val refreshRequestSeq = AtomicLong(0L)
  private val lastAppliedRefreshSeq = AtomicLong(0L)
  private var revocationPersistRetryJob: Job? = null
  private val waterReconcileLock = Any()
  private var pendingWaterReconcileState = PendingWaterReconcileState()
  private var pendingWaterReconcileJob: Job? = null

  internal data class PendingWaterReconcileState(
    val ownerId: String? = null,
    val accountGen: Long = 0L,
    val retryCount: Int = 0
  ) {
    val isPending: Boolean get() = !ownerId.isNullOrEmpty() && accountGen > 0L
  }

  private sealed interface OutboundOp {
    data class Send(
      val payload: JSONObject,
      val queueType: String,
      val queueKey: String,
      val enqueuedGeneration: Long,
      val opToken: Long,
      val onResult: ((Boolean) -> Unit)? = null,
      val expectedOwnerId: String? = null,
      val onPersisted: CompletableDeferred<Boolean>? = null
    ) : OutboundOp

    data class ClearQueued(val retiredThroughGeneration: Long) : OutboundOp
  }

  internal data class PendingWorkoutRecovery(
    val ownerId: String,
    val presetId: String,
    val sessionId: String,
    val accountGen: Long,
    val deliveredToPhone: Boolean = false
  )

  internal data class PendingDirectTelemetryOp(
    val opId: String,
    val ownerId: String,
    val accountGen: Long,
    val attempts: Int = 0,
    val nextAttemptAtMs: Long = 0L,
    val pendingPhoneHandoff: Boolean = false,
    val batch: HeartRateBatch
  )

  internal data class DirectTelemetrySelection(
    val nextReady: PendingDirectTelemetryOp?,
    val nextRetryAtMs: Long?
  )

  internal data class DirectTelemetryEnqueueResult(
    val committed: Boolean,
    val admittedOps: List<PendingDirectTelemetryOp>,
    val excessAdditions: List<PendingDirectTelemetryOp>
  )

  internal data class DirectTelemetryIntakeResult(
    val allDurablyPersisted: Boolean,
    val acceptedOpIds: Set<String>,
    val admittedPrimaryOps: List<PendingDirectTelemetryOp>,
    val spilledOps: List<PendingDirectTelemetryOp>,
    val uncommittedOps: List<PendingDirectTelemetryOp>,
    val overflowNeededCount: Int
  )

  internal enum class DeferExcessResult {
    ADMITTED_DURABLE,
    SPILLED_DURABLE,
    PERSISTENCE_FAILED
  }

  internal data class AcceptedTelemetryReceipt(
    val accountGen: Long,
    val ownerId: String = ""
  )

  /**
   * Thread-confined (caller holds `directTelemetryLock`) queue state machine for direct watch
   * telemetry uploads. Preserves commit-failure overlays without regressing retry counts, tracks
   * settled-but-uncommitted removals so drain never re-POSTs settled ops, persists bounded
   * account-scoped acceptance receipts so re-submitted ops stay idempotent even after upload and
   * queue removal across restarts, guards pruning against account-switch generation races,
   * coordinates in-flight claims between drain and overflow handoff, and strictly enforces
   * [maxOps] across direct and `pendingPhoneHandoff` entries.
   */
  internal class DirectTelemetryQueueStore(
    private val loadPersisted: () -> List<PendingDirectTelemetryOp>,
    private val savePersisted: (List<PendingDirectTelemetryOp>) -> Boolean,
    private val loadSpill: () -> List<PendingDirectTelemetryOp> = { emptyList() },
    private val saveSpill: (List<PendingDirectTelemetryOp>) -> Boolean = { true },
    private val loadSettledSpillIds: () -> Set<String> = { emptySet() },
    private val saveSettledSpillIds: (Set<String>) -> Boolean = { true },
    private val loadAcceptedReceipts: () -> Map<String, AcceptedTelemetryReceipt> = { emptyMap() },
    private val saveAcceptedReceipts: (Map<String, AcceptedTelemetryReceipt>) -> Boolean = { true },
    private val maxOps: Int = MAX_DIRECT_TELEMETRY_OPS,
    private val maxAcceptedReceipts: Int = MAX_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS,
    private val settledRemovalRetryDelayMs: Long = SETTLED_REMOVAL_RETRY_DELAY_MS,
    private val phoneHandoffRetryDelayMs: Long = PHONE_HANDOFF_RETRY_DELAY_MS
  ) {
    private val unpersistedOps = LinkedHashMap<String, PendingDirectTelemetryOp>()
    private val settledOpIds = LinkedHashSet<String>()
    private var settledRemovalNextAttemptAtMs: Long = 0L
    private val claimedOpIds = HashSet<String>()
    private val overflowClaimedOps = HashMap<String, Pair<Long, String>>()
    private val deferredExcessOps = LinkedHashMap<String, PendingDirectTelemetryOp>()
    private val settledSpillOpIds = LinkedHashSet<String>()
    private var settledSpillMarkersDirty: Boolean = false
    private var spillDirty: Boolean = false
    private var spillRetryNextAttemptAtMs: Long = 0L
    private val acceptedReceipts = LinkedHashMap<String, AcceptedTelemetryReceipt>()
    private val durableAcceptedReceipts = LinkedHashMap<String, AcceptedTelemetryReceipt>()
    private val settledAwaitingReceiptIds = LinkedHashSet<String>()
    private var acceptedReceiptsDirty: Boolean = false
    private var acceptedReceiptsRetryNextAttemptAtMs: Long = 0L

    private data class SpillPersistResult(
      val spillSaved: Boolean,
      val fullyClean: Boolean
    )

    init {
      settledSpillOpIds.addAll(loadSettledSpillIds())
      for (op in loadSpill()) {
        if (op.opId in settledSpillOpIds) continue
        deferredExcessOps[op.opId] = op
      }
      if (settledSpillOpIds.isNotEmpty()) {
        spillDirty = true
      }
      acceptedReceipts.putAll(loadAcceptedReceipts())
      trimAcceptedReceiptsLocked()
      durableAcceptedReceipts.putAll(acceptedReceipts)
    }

    private fun trimAcceptedReceiptsLocked() {
      val limit = maxAcceptedReceipts.coerceAtLeast(1)
      while (acceptedReceipts.size > limit) {
        val oldest = acceptedReceipts.keys.firstOrNull() ?: break
        acceptedReceipts.remove(oldest)
      }
    }

    private fun receiptMatches(receipt: AcceptedTelemetryReceipt?, op: PendingDirectTelemetryOp): Boolean {
      if (receipt == null) return false
      if (receipt.accountGen != op.accountGen) return false
      return receipt.ownerId.isEmpty() || op.ownerId.isEmpty() || receipt.ownerId == op.ownerId
    }

    private fun hasDurableReceiptLocked(op: PendingDirectTelemetryOp): Boolean =
      receiptMatches(durableAcceptedReceipts[op.opId], op)

    private fun recordAcceptedReceiptLocked(op: PendingDirectTelemetryOp): Boolean {
      val desired = AcceptedTelemetryReceipt(accountGen = op.accountGen, ownerId = op.ownerId)
      val existing = acceptedReceipts[op.opId]
      if (existing == desired) return false
      acceptedReceipts.remove(op.opId)
      acceptedReceipts[op.opId] = desired
      trimAcceptedReceiptsLocked()
      return true
    }

    private fun persistAcceptedReceiptsLocked(nowMs: Long): Boolean {
      val snapshot = LinkedHashMap(acceptedReceipts)
      val ok = saveAcceptedReceipts(snapshot)
      if (ok) {
        durableAcceptedReceipts.clear()
        durableAcceptedReceipts.putAll(snapshot)
        acceptedReceiptsDirty = false
        acceptedReceiptsRetryNextAttemptAtMs = 0L
      } else {
        acceptedReceiptsDirty = true
        acceptedReceiptsRetryNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
      }
      return ok
    }

    private fun ensureDurableReceiptLocked(op: PendingDirectTelemetryOp, nowMs: Long): Boolean {
      if (hasDurableReceiptLocked(op)) return true
      if (acceptedReceiptsDirty && nowMs < acceptedReceiptsRetryNextAttemptAtMs) {
        return false
      }
      recordAcceptedReceiptLocked(op)
      return persistAcceptedReceiptsLocked(nowMs)
    }

    private fun persistSpillLocked(
      nowMs: Long,
      newlyRemovedIds: Collection<String> = emptyList()
    ): SpillPersistResult {
      val ok = saveSpill(deferredExcessOps.values.toList())
      if (ok) {
        if (settledSpillOpIds.isNotEmpty() || settledSpillMarkersDirty) {
          if (saveSettledSpillIds(emptySet())) {
            settledSpillOpIds.clear()
            settledSpillMarkersDirty = false
            spillDirty = false
            spillRetryNextAttemptAtMs = 0L
            return SpillPersistResult(spillSaved = true, fullyClean = true)
          }
          spillDirty = true
          spillRetryNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
          return SpillPersistResult(spillSaved = true, fullyClean = false)
        }
        spillDirty = false
        spillRetryNextAttemptAtMs = 0L
        return SpillPersistResult(spillSaved = true, fullyClean = true)
      }
      if (newlyRemovedIds.isNotEmpty()) {
        settledSpillOpIds.addAll(newlyRemovedIds)
        settledSpillMarkersDirty = true
      }
      if (settledSpillMarkersDirty && settledSpillOpIds.isNotEmpty()) {
        if (saveSettledSpillIds(settledSpillOpIds)) {
          settledSpillMarkersDirty = false
        }
      }
      spillDirty = true
      spillRetryNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
      return SpillPersistResult(spillSaved = false, fullyClean = false)
    }

    fun effectiveOps(): List<PendingDirectTelemetryOp> =
      mergePersistedWithOverlay(loadPersisted())

    fun deferredExcessOpsSnapshot(): List<PendingDirectTelemetryOp> =
      deferredExcessOps.values.toList()

    private fun mergePersistedWithOverlay(
      persisted: List<PendingDirectTelemetryOp>
    ): List<PendingDirectTelemetryOp> {
      val merged = LinkedHashMap<String, PendingDirectTelemetryOp>()
      for (op in persisted) {
        if (op.opId in settledOpIds) continue
        merged[op.opId] = op
      }
      for ((opId, op) in unpersistedOps) {
        if (opId in settledOpIds) continue
        merged[opId] = op
      }
      return merged.values.toList()
    }

    fun hasPendingSettledRemovals(): Boolean =
      settledOpIds.isNotEmpty() ||
        spillDirty ||
        acceptedReceiptsDirty ||
        settledAwaitingReceiptIds.isNotEmpty()

    fun isClaimed(opId: String): Boolean = opId in claimedOpIds

    fun claimOps(opIds: Iterable<String>) {
      for (id in opIds) claimedOpIds.add(id)
    }

    fun releaseClaim(opId: String) {
      claimedOpIds.remove(opId)
      overflowClaimedOps.remove(opId)
    }

    fun releaseClaims(opIds: Iterable<String>) {
      for (id in opIds) {
        claimedOpIds.remove(id)
        overflowClaimedOps.remove(id)
      }
    }

    fun removeOp(opId: String, nowMs: Long): Boolean {
      val persisted = loadPersisted()
      val removedPrimary = persisted.firstOrNull { it.opId == opId }
      val existingDeferred = deferredExcessOps[opId]
      val existingUnpersisted = unpersistedOps[opId]
      val removedOp = removedPrimary ?: existingDeferred ?: existingUnpersisted
      if (removedOp != null && !ensureDurableReceiptLocked(removedOp, nowMs)) {
        // Immediately exclude the delivered op from any further delivery attempts while
        // preserving its durable queue row on disk until its acceptance receipt commits.
        settledAwaitingReceiptIds.add(opId)
        overflowClaimedOps.remove(opId)
        return false
      }
      settledAwaitingReceiptIds.remove(opId)
      unpersistedOps.remove(opId)
      overflowClaimedOps.remove(opId)
      val removedDeferred = deferredExcessOps.remove(opId)
      val spillOk = if (removedDeferred != null) {
        persistSpillLocked(nowMs, newlyRemovedIds = listOf(opId)).fullyClean
      } else {
        true
      }
      if (removedPrimary != null) {
        settledOpIds.add(opId)
      } else {
        settledOpIds.remove(opId)
      }
      val hasDirtyDiskRemovals = persisted.any { it.opId in settledOpIds }
      if (!hasDirtyDiskRemovals) {
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        return spillOk
      }
      val desired = mergePersistedWithOverlay(persisted)
      return if (savePersisted(desired)) {
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        unpersistedOps.clear()
        spillOk
      } else {
        settledRemovalNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
        false
      }
    }

    fun updateOp(
      opId: String,
      nowMs: Long = System.currentTimeMillis(),
      transform: (PendingDirectTelemetryOp) -> PendingDirectTelemetryOp
    ): Boolean {
      if (opId in settledOpIds) return true
      val persisted = loadPersisted()
      val effective = mergePersistedWithOverlay(persisted)
      val idx = effective.indexOfFirst { it.opId == opId }
      if (idx < 0) {
        val deferred = deferredExcessOps[opId] ?: return false
        deferredExcessOps[opId] = transform(deferred)
        return persistSpillLocked(nowMs).let { it.spillSaved && opId !in settledSpillOpIds }
      }
      val nextOp = transform(effective[idx])
      val updated = effective.toMutableList()
      updated[idx] = nextOp
      return if (savePersisted(updated)) {
        unpersistedOps.clear()
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        true
      } else {
        unpersistedOps[opId] = nextOp
        false
      }
    }

    /**
     * Ensures [opId] is durably recorded on disk (primary queue or spill store) with
     * `pendingPhoneHandoff = true` BEFORE any phone-bridge chunks are published.
     * Returns `true` only when the durable pin is already persisted or commits now.
     */
    fun ensureDurablePhoneHandoffPin(
      opId: String,
      nowMs: Long = System.currentTimeMillis()
    ): Boolean {
      if (opId in settledOpIds) return false
      val persisted = loadPersisted()
      val effective = mergePersistedWithOverlay(persisted)
      val idx = effective.indexOfFirst { it.opId == opId }
      if (idx >= 0) {
        val current = effective[idx]
        if (
          current.pendingPhoneHandoff &&
          opId !in unpersistedOps &&
          persisted.any { it.opId == opId && it.pendingPhoneHandoff }
        ) {
          return true
        }
        val nextOp = current.copy(pendingPhoneHandoff = true)
        val updated = effective.toMutableList()
        updated[idx] = nextOp
        return if (savePersisted(updated)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
          true
        } else {
          false
        }
      }
      val deferred = deferredExcessOps[opId] ?: return false
      if (deferred.pendingPhoneHandoff && !spillDirty && opId !in settledSpillOpIds) {
        return true
      }
      val prevSpillDirty = spillDirty
      val prevSpillRetryNextAttemptAtMs = spillRetryNextAttemptAtMs
      deferredExcessOps[opId] = deferred.copy(pendingPhoneHandoff = true)
      val spillResult = persistSpillLocked(nowMs)
      val committed = spillResult.spillSaved && opId !in settledSpillOpIds
      if (!committed && !spillResult.spillSaved) {
        deferredExcessOps[opId] = deferred
        spillDirty = prevSpillDirty
        spillRetryNextAttemptAtMs = prevSpillRetryNextAttemptAtMs
      }
      return committed
    }

    /**
     * Retains an excess addition when the persisted primary queue is full: admits it immediately
     * if a queue slot has since freed (preserving [PendingDirectTelemetryOp.pendingPhoneHandoff]),
     * otherwise persists it durably in the separate spill store ([deferredExcessOps]) for
     * periodic phone-handoff or slot promotion without exceeding [maxOps] in the primary queue.
     * Returns [DeferExcessResult.PERSISTENCE_FAILED] if neither primary nor spill committed to disk
     * or if a persisted settled-spill marker still hides [op.opId].
     */
    fun deferExcessOp(op: PendingDirectTelemetryOp, nowMs: Long): DeferExcessResult {
      if (op.opId in settledSpillOpIds) {
        val withoutOp = LinkedHashSet(settledSpillOpIds).apply { remove(op.opId) }
        if (saveSettledSpillIds(withoutOp)) {
          settledSpillOpIds.remove(op.opId)
          if (settledSpillOpIds.isEmpty()) {
            settledSpillMarkersDirty = false
          }
        } else {
          settledSpillMarkersDirty = true
        }
      }
      val persisted = loadPersisted()
      val effective = mergePersistedWithOverlay(persisted)
      val existingIdx = effective.indexOfFirst { it.opId == op.opId }
      if (existingIdx >= 0) {
        val existing = effective[existingIdx]
        val sticky = existing.pendingPhoneHandoff || op.pendingPhoneHandoff
        val alreadyDurable =
          existing.pendingPhoneHandoff == sticky &&
            op.opId !in unpersistedOps &&
            persisted.any { it.opId == op.opId && it.pendingPhoneHandoff == sticky }
        if (alreadyDurable) {
          if (deferredExcessOps.remove(op.opId) != null) {
            persistSpillLocked(nowMs, newlyRemovedIds = listOf(op.opId))
          }
          return DeferExcessResult.ADMITTED_DURABLE
        }
        val updated = effective.toMutableList()
        updated[existingIdx] = existing.copy(pendingPhoneHandoff = sticky)
        return if (savePersisted(updated)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
          if (deferredExcessOps.remove(op.opId) != null) {
            persistSpillLocked(nowMs, newlyRemovedIds = listOf(op.opId))
          }
          DeferExcessResult.ADMITTED_DURABLE
        } else {
          unpersistedOps[op.opId] = updated[existingIdx]
          DeferExcessResult.PERSISTENCE_FAILED
        }
      }
      val existingDeferred = deferredExcessOps[op.opId]
      val stickyPhoneHandoff = op.pendingPhoneHandoff || (existingDeferred?.pendingPhoneHandoff == true)
      if (effective.size < maxOps) {
        val base = existingDeferred ?: op
        val admitted = base.copy(pendingPhoneHandoff = stickyPhoneHandoff, nextAttemptAtMs = 0L)
        val updated = effective + admitted
        if (savePersisted(updated)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
          if (deferredExcessOps.remove(op.opId) != null) {
            persistSpillLocked(nowMs, newlyRemovedIds = listOf(op.opId))
          }
          if (recordAcceptedReceiptLocked(admitted) || acceptedReceiptsDirty) {
            persistAcceptedReceiptsLocked(nowMs)
          }
          return DeferExcessResult.ADMITTED_DURABLE
        }
      }
      val storedDeferred = (existingDeferred ?: op).copy(
        pendingPhoneHandoff = stickyPhoneHandoff,
        nextAttemptAtMs = nowMs + phoneHandoffRetryDelayMs
      )
      deferredExcessOps[op.opId] = storedDeferred
      val spillResult = persistSpillLocked(nowMs)
      return if (spillResult.spillSaved && op.opId !in settledSpillOpIds) {
        if (recordAcceptedReceiptLocked(storedDeferred) || acceptedReceiptsDirty) {
          persistAcceptedReceiptsLocked(nowMs)
        }
        DeferExcessResult.SPILLED_DURABLE
      } else {
        DeferExcessResult.PERSISTENCE_FAILED
      }
    }

    fun retrySettledRemovalsIfDue(nowMs: Long): Boolean {
      var receiptsOk = true
      if (acceptedReceiptsDirty) {
        receiptsOk = if (nowMs >= acceptedReceiptsRetryNextAttemptAtMs) {
          persistAcceptedReceiptsLocked(nowMs)
        } else {
          false
        }
      }
      var awaitingClean = true
      if (receiptsOk && settledAwaitingReceiptIds.isNotEmpty()) {
        val toFinish = settledAwaitingReceiptIds.toList()
        for (id in toFinish) {
          if (!removeOp(id, nowMs)) {
            awaitingClean = false
          }
        }
      } else if (settledAwaitingReceiptIds.isNotEmpty()) {
        awaitingClean = false
      }
      var spillOk = true
      if (spillDirty) {
        spillOk = if (nowMs >= spillRetryNextAttemptAtMs) {
          persistSpillLocked(nowMs).fullyClean
        } else {
          false
        }
      }
      if (settledOpIds.isEmpty()) {
        return spillOk && receiptsOk && awaitingClean
      }
      if (nowMs < settledRemovalNextAttemptAtMs) {
        return false
      }
      val persisted = loadPersisted()
      if (persisted.none { it.opId in settledOpIds }) {
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        return spillOk && receiptsOk && awaitingClean
      }
      val desired = mergePersistedWithOverlay(persisted)
      return if (savePersisted(desired)) {
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        unpersistedOps.clear()
        spillOk && receiptsOk && awaitingClean
      } else {
        settledRemovalNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
        false
      }
    }

    fun pruneRetired(retiredThroughGeneration: Long, nowMs: Long): Pair<Boolean, Boolean> {
      val persisted = loadPersisted()
      val effective = mergePersistedWithOverlay(persisted)
      val kept = pruneRetiredDirectTelemetryOps(effective, retiredThroughGeneration)
      val removedOps = effective.filter { it.accountGen <= retiredThroughGeneration }
      val removedDeferredIds = deferredExcessOps.values
        .filter { it.accountGen <= retiredThroughGeneration }
        .map { it.opId }
      for (id in removedDeferredIds) {
        deferredExcessOps.remove(id)
      }
      if (removedDeferredIds.isNotEmpty()) {
        persistSpillLocked(nowMs, newlyRemovedIds = removedDeferredIds)
      }
      val removedReceipts = acceptedReceipts.entries.removeIf { (_, receipt) ->
        receipt.accountGen <= retiredThroughGeneration
      }
      if (removedReceipts || acceptedReceiptsDirty) {
        persistAcceptedReceiptsLocked(nowMs)
      }
      for (op in removedOps) {
        settledAwaitingReceiptIds.remove(op.opId)
      }
      for (id in removedDeferredIds) {
        settledAwaitingReceiptIds.remove(id)
      }
      val removedAny = removedOps.isNotEmpty() || removedDeferredIds.isNotEmpty() || removedReceipts
      if (removedOps.isNotEmpty()) {
        for (op in removedOps) {
          unpersistedOps.remove(op.opId)
          if (persisted.any { it.opId == op.opId }) {
            settledOpIds.add(op.opId)
          }
        }
        if (savePersisted(kept)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
        } else {
          settledRemovalNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
        }
      }
      return removedAny to (
        kept.isEmpty() &&
          settledOpIds.isEmpty() &&
          deferredExcessOps.isEmpty() &&
          !spillDirty &&
          !acceptedReceiptsDirty &&
          settledAwaitingReceiptIds.isEmpty()
        )
    }

    fun selectNextReadyAndClaim(
      currentGen: Long,
      activeOwner: String?,
      nowMs: Long
    ): DirectTelemetrySelection {
      retrySettledRemovalsIfDue(nowMs)
      val persisted = loadPersisted()
      val current = mergePersistedWithOverlay(persisted)
      val kept = mutableListOf<PendingDirectTelemetryOp>()
      val prunedOps = mutableListOf<PendingDirectTelemetryOp>()
      for (op in current) {
        val isStale = when {
          op.accountGen < currentGen -> true
          op.accountGen > currentGen -> false
          !activeOwner.isNullOrEmpty() && op.ownerId != activeOwner -> true
          else -> false
        }
        if (isStale) {
          prunedOps.add(op)
        } else {
          kept.add(op)
        }
      }
      val prunedDeferredIds = mutableListOf<String>()
      deferredExcessOps.entries.removeIf { (opId, op) ->
        val stale = when {
          op.accountGen < currentGen -> true
          op.accountGen > currentGen -> false
          !activeOwner.isNullOrEmpty() && op.ownerId != activeOwner -> true
          else -> false
        }
        if (stale) prunedDeferredIds.add(opId)
        stale
      }
      val removedSpillIds = mutableListOf<String>()
      removedSpillIds.addAll(prunedDeferredIds)
      var spillChanged = prunedDeferredIds.isNotEmpty()
      val queueChanged = prunedOps.isNotEmpty()
      if (prunedOps.isNotEmpty()) {
        for (op in prunedOps) {
          unpersistedOps.remove(op.opId)
          if (persisted.any { it.opId == op.opId }) {
            settledOpIds.add(op.opId)
          }
        }
      }

      // Promote deferred excess ops into any freed persisted queue slots (strictly <= maxOps),
      // preserving `pendingPhoneHandoff` so any partially published chunked handoff finishes on
      // the phone route instead of switching back to direct HTTP.
      val promotedIds = mutableListOf<String>()
      if (!activeOwner.isNullOrEmpty() && kept.size < maxOps && deferredExcessOps.isNotEmpty()) {
        var freeSlots = maxOps - kept.size
        for ((opId, deferredOp) in deferredExcessOps) {
          if (freeSlots <= 0) break
          if (deferredOp.accountGen != currentGen || deferredOp.ownerId != activeOwner) continue
          if (opId in claimedOpIds) continue
          if (kept.none { it.opId == opId }) {
            kept.add(deferredOp)
            promotedIds.add(opId)
            freeSlots -= 1
          } else {
            promotedIds.add(opId)
          }
        }
      }

      if (queueChanged || promotedIds.isNotEmpty()) {
        if (savePersisted(kept)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
          for (id in promotedIds) {
            if (deferredExcessOps.remove(id) != null) {
              removedSpillIds.add(id)
              spillChanged = true
            }
          }
        } else {
          // Keep unpromoted items in deferredExcessOps if disk write failed so none are lost.
          if (promotedIds.isNotEmpty()) {
            val promotedSet = promotedIds.toSet()
            kept.removeAll { it.opId in promotedSet }
          }
          if (prunedOps.isNotEmpty()) {
            settledRemovalNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
          }
        }
      }
      if (spillChanged) {
        persistSpillLocked(nowMs, newlyRemovedIds = removedSpillIds)
      }
      val prunedReceipts = acceptedReceipts.entries.removeIf { (_, receipt) ->
        when {
          receipt.accountGen < currentGen -> true
          receipt.accountGen > currentGen -> false
          !activeOwner.isNullOrEmpty() && receipt.ownerId.isNotEmpty() && receipt.ownerId != activeOwner -> true
          else -> false
        }
      }
      if (prunedReceipts) {
        persistAcceptedReceiptsLocked(nowMs)
      }

      var nextReady: PendingDirectTelemetryOp? = null
      var nextRetryAtMs: Long? = null
      fun considerRetryDeadline(candidate: Long) {
        val earliest = nextRetryAtMs
        if (earliest == null || candidate < earliest) {
          nextRetryAtMs = candidate
        }
      }
      if (settledOpIds.isNotEmpty()) {
        considerRetryDeadline(settledRemovalNextAttemptAtMs)
      }
      if (spillDirty) {
        considerRetryDeadline(spillRetryNextAttemptAtMs)
      }
      if (acceptedReceiptsDirty) {
        considerRetryDeadline(acceptedReceiptsRetryNextAttemptAtMs)
      }
      if (!activeOwner.isNullOrEmpty()) {
        for (op in kept) {
          if (op.accountGen != currentGen || op.ownerId != activeOwner) continue
          if (op.opId in claimedOpIds || op.opId in settledAwaitingReceiptIds) continue
          if (op.nextAttemptAtMs <= nowMs) {
            if (!ensureDurableReceiptLocked(op, nowMs)) {
              considerRetryDeadline(acceptedReceiptsRetryNextAttemptAtMs)
              continue
            }
            nextReady = op
            claimedOpIds.add(op.opId)
            break
          }
          considerRetryDeadline(op.nextAttemptAtMs)
        }
        if (nextReady == null) {
          for (op in deferredExcessOps.values) {
            if (op.accountGen != currentGen || op.ownerId != activeOwner) continue
            if (op.opId in claimedOpIds || op.opId in settledAwaitingReceiptIds) continue
            if (op.nextAttemptAtMs <= nowMs) {
              if (!ensureDurableReceiptLocked(op, nowMs)) {
                considerRetryDeadline(acceptedReceiptsRetryNextAttemptAtMs)
                continue
              }
              nextReady = op
              claimedOpIds.add(op.opId)
              break
            }
            considerRetryDeadline(op.nextAttemptAtMs)
          }
        }
      }
      return DirectTelemetrySelection(nextReady = nextReady, nextRetryAtMs = nextRetryAtMs)
    }

    fun claimUnclaimedOverflow(additions: List<PendingDirectTelemetryOp>): List<PendingDirectTelemetryOp> {
      if (additions.isEmpty()) return emptyList()
      val additionIds = additions.map { it.opId }.toSet()
      val existing = effectiveOps()
      val unreplacedExisting = existing.filterNot { it.opId in additionIds }
      val needed = (unreplacedExisting.size + additionIds.size - maxOps).coerceAtLeast(0)
      if (needed == 0) return emptyList()
      val candidates = unreplacedExisting
        .filterNot { it.opId in claimedOpIds }
        .take(needed)
      for (op in candidates) {
        claimedOpIds.add(op.opId)
      }
      return candidates
    }

    /**
     * Durably persists every new telemetry batch into available primary queue slots
     * (strictly <= [maxOps]) and spills any excess directly into the durable spill store BEFORE
     * any async overflow handoff runs. Recognizes already-present durable ops and already-settled
     * (`settledOpIds` / `settledSpillOpIds`) ops as idempotent successes without re-enqueuing,
     * and returns exact [DirectTelemetryIntakeResult.acceptedOpIds] so callers can retire only
     * durably accepted items and retry any unaccepted ones with their original `clientId`.
     */
    fun intakeAdditions(
      additions: List<PendingDirectTelemetryOp>,
      nowMs: Long
    ): DirectTelemetryIntakeResult {
      if (additions.isEmpty()) {
        return DirectTelemetryIntakeResult(
          allDurablyPersisted = true,
          acceptedOpIds = emptySet(),
          admittedPrimaryOps = emptyList(),
          spilledOps = emptyList(),
          uncommittedOps = emptyList(),
          overflowNeededCount = 0
        )
      }

      val persisted = loadPersisted()
      val persistedPrimaryIds = persisted.mapTo(HashSet()) { it.opId }
      val acceptedOpIds = LinkedHashSet<String>()
      val pendingWork = LinkedHashMap<String, PendingDirectTelemetryOp>()
      var receiptsChanged = false

      for (op in additions) {
        if (op.opId in acceptedOpIds || op.opId in pendingWork) continue
        // Already uploaded/handed off and only awaiting disk removal cleanup -> idempotent success.
        if (op.opId in settledOpIds || op.opId in settledSpillOpIds || op.opId in settledAwaitingReceiptIds) {
          if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
          acceptedOpIds.add(op.opId)
          continue
        }
        // Already durably committed in primary queue -> idempotent success.
        if (op.opId in persistedPrimaryIds && op.opId !in unpersistedOps) {
          if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
          acceptedOpIds.add(op.opId)
          continue
        }
        // Already durably committed in spill store -> idempotent success.
        if (deferredExcessOps.containsKey(op.opId) && !spillDirty) {
          if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
          acceptedOpIds.add(op.opId)
          continue
        }
        // Already durably accepted previously (even if since uploaded and removed from primary and
        // spill), as long as no dirty overlay update for this op is awaiting persistence.
        if (
          receiptMatches(acceptedReceipts[op.opId], op) &&
          op.opId !in unpersistedOps &&
          !(deferredExcessOps.containsKey(op.opId) && spillDirty)
        ) {
          acceptedOpIds.add(op.opId)
          continue
        }
        val prevDeferred = deferredExcessOps[op.opId]
        val stickyPhoneHandoff = op.pendingPhoneHandoff || (prevDeferred?.pendingPhoneHandoff == true)
        pendingWork[op.opId] = if (prevDeferred != null) {
          if (stickyPhoneHandoff != prevDeferred.pendingPhoneHandoff) {
            prevDeferred.copy(pendingPhoneHandoff = stickyPhoneHandoff)
          } else {
            prevDeferred
          }
        } else if (stickyPhoneHandoff != op.pendingPhoneHandoff) {
          op.copy(pendingPhoneHandoff = stickyPhoneHandoff)
        } else {
          op
        }
      }

      if (pendingWork.isEmpty()) {
        if (receiptsChanged) {
          persistAcceptedReceiptsLocked(nowMs)
        }
        return DirectTelemetryIntakeResult(
          allDurablyPersisted = true,
          acceptedOpIds = acceptedOpIds,
          admittedPrimaryOps = emptyList(),
          spilledOps = emptyList(),
          uncommittedOps = emptyList(),
          overflowNeededCount = 0
        )
      }

      val baseExisting = mergePersistedWithOverlay(persisted).toMutableList()
      val primaryAttemptOps = mutableListOf<PendingDirectTelemetryOp>()
      val newAdditions = mutableListOf<PendingDirectTelemetryOp>()
      for (op in pendingWork.values) {
        val existingIdx = baseExisting.indexOfFirst { it.opId == op.opId }
        if (existingIdx >= 0) {
          // Preserve existing retry/backoff state (`attempts`, `nextAttemptAtMs`) while
          // honoring sticky `pendingPhoneHandoff`.
          val existing = baseExisting[existingIdx]
          val sticky = existing.pendingPhoneHandoff || op.pendingPhoneHandoff
          val next = if (sticky != existing.pendingPhoneHandoff) {
            existing.copy(pendingPhoneHandoff = sticky)
          } else {
            existing
          }
          baseExisting[existingIdx] = next
          primaryAttemptOps.add(next)
        } else {
          newAdditions.add(op)
        }
      }

      val availableSlots = (maxOps - baseExisting.size).coerceAtLeast(0)
      val admittedNew = newAdditions.take(availableSlots)
      val excessAdditions = newAdditions.drop(availableSlots)
      primaryAttemptOps.addAll(admittedNew)
      val toPersistPrimary = baseExisting + admittedNew

      val admittedPrimaryOps = mutableListOf<PendingDirectTelemetryOp>()
      val uncommittedOps = mutableListOf<PendingDirectTelemetryOp>()
      val removedFromSpill = mutableListOf<String>()
      if (primaryAttemptOps.isNotEmpty()) {
        if (savePersisted(toPersistPrimary)) {
          unpersistedOps.clear()
          settledOpIds.clear()
          settledRemovalNextAttemptAtMs = 0L
          for (op in primaryAttemptOps) {
            admittedPrimaryOps.add(op)
            acceptedOpIds.add(op.opId)
            if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
            if (deferredExcessOps.remove(op.opId) != null) {
              removedFromSpill.add(op.opId)
            }
          }
        } else {
          // Do NOT insert failed additions into `unpersistedOps`; leave them exclusively with
          // the producer (`PendingFinishTelemetryStore` / `DeferredWatchTelemetryStore`) so
          // background drain never removes/duplicates unaccepted ops.
          uncommittedOps.addAll(primaryAttemptOps)
        }
      }

      val spilledOps = mutableListOf<PendingDirectTelemetryOp>()
      if (excessAdditions.isNotEmpty()) {
        val wasSpillDirty = spillDirty
        val prevSpillRetryNextAttemptAtMs = spillRetryNextAttemptAtMs
        val spillAttemptOps = mutableListOf<PendingDirectTelemetryOp>()
        val previousDeferred = LinkedHashMap<String, PendingDirectTelemetryOp?>()
        for (op in excessAdditions) {
          val existingDeferred = deferredExcessOps[op.opId]
          previousDeferred[op.opId] = existingDeferred
          val sticky = op.pendingPhoneHandoff || (existingDeferred?.pendingPhoneHandoff == true)
          val stored = if (existingDeferred != null) {
            if (sticky != existingDeferred.pendingPhoneHandoff) {
              existingDeferred.copy(pendingPhoneHandoff = sticky)
            } else {
              existingDeferred
            }
          } else {
            op.copy(pendingPhoneHandoff = sticky, nextAttemptAtMs = 0L)
          }
          deferredExcessOps[op.opId] = stored
          spillAttemptOps.add(stored)
        }
        val spillResult = persistSpillLocked(nowMs, newlyRemovedIds = removedFromSpill)
        if (spillResult.spillSaved) {
          for (op in spillAttemptOps) {
            if (op.opId in settledSpillOpIds) {
              uncommittedOps.add(op)
            } else {
              spilledOps.add(op)
              acceptedOpIds.add(op.opId)
              if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
            }
          }
        } else {
          // Roll back newly staged spill entries so failed additions remain exclusively with
          // the producer until a retry confirms durable persistence.
          for ((opId, prev) in previousDeferred) {
            if (prev == null) deferredExcessOps.remove(opId) else deferredExcessOps[opId] = prev
          }
          if (!wasSpillDirty && removedFromSpill.isEmpty()) {
            spillDirty = false
            spillRetryNextAttemptAtMs = prevSpillRetryNextAttemptAtMs
          }
          uncommittedOps.addAll(spillAttemptOps)
        }
      } else if (removedFromSpill.isNotEmpty()) {
        persistSpillLocked(nowMs, newlyRemovedIds = removedFromSpill)
      }

      if (receiptsChanged || (acceptedReceiptsDirty && acceptedOpIds.isNotEmpty())) {
        persistAcceptedReceiptsLocked(nowMs)
      }

      return DirectTelemetryIntakeResult(
        allDurablyPersisted = uncommittedOps.isEmpty(),
        acceptedOpIds = acceptedOpIds,
        admittedPrimaryOps = admittedPrimaryOps,
        spilledOps = spilledOps,
        uncommittedOps = uncommittedOps,
        overflowNeededCount = spilledOps.size
      )
    }

    /**
     * Computes how many primary slots must be freed right now under lock so currently unpromoted
     * spill entries for ([currentGen], [activeOwner]) can promote into primary slots, accounting
     * for any free primary slots already available or spill entries already promoted by drain.
     */
    fun claimCurrentOverflowForSpill(
      currentGen: Long,
      activeOwner: String,
      excludeIds: Set<String>,
      nowMs: Long = System.currentTimeMillis()
    ): List<PendingDirectTelemetryOp> {
      val unpromotedSpillCount = deferredExcessOps.values.count { op ->
        op.accountGen == currentGen && op.ownerId == activeOwner && op.opId !in claimedOpIds
      }
      if (unpromotedSpillCount <= 0) return emptyList()
      val primary = effectiveOps()
      val freePrimarySlots = (maxOps - primary.size).coerceAtLeast(0)
      val activeOverflowReservations = overflowClaimedOps.values.count { (gen, owner) ->
        gen == currentGen && owner == activeOwner
      }
      val needed = (unpromotedSpillCount - freePrimarySlots - activeOverflowReservations).coerceAtLeast(0)
      if (needed <= 0) return emptyList()
      val candidates = primary
        .filter { op ->
          op.accountGen == currentGen &&
            op.ownerId == activeOwner &&
            op.opId !in excludeIds &&
            op.opId !in claimedOpIds &&
            op.opId !in settledAwaitingReceiptIds &&
            op.nextAttemptAtMs <= nowMs
        }
        .take(needed)
      val claimed = ArrayList<PendingDirectTelemetryOp>(candidates.size)
      for (op in candidates) {
        if (!ensureDurableReceiptLocked(op, nowMs)) break
        claimedOpIds.add(op.opId)
        overflowClaimedOps[op.opId] = currentGen to activeOwner
        claimed.add(op)
      }
      return claimed
    }

    fun claimOldestUnclaimedPrimaryForOverflow(
      count: Int,
      excludeIds: Set<String>,
      nowMs: Long = System.currentTimeMillis()
    ): List<PendingDirectTelemetryOp> {
      if (count <= 0) return emptyList()
      val candidates = effectiveOps()
        .filterNot { it.opId in excludeIds || it.opId in claimedOpIds || it.opId in settledAwaitingReceiptIds }
        .take(count)
      val claimed = ArrayList<PendingDirectTelemetryOp>(candidates.size)
      for (op in candidates) {
        if (!ensureDurableReceiptLocked(op, nowMs)) break
        claimedOpIds.add(op.opId)
        overflowClaimedOps[op.opId] = op.accountGen to op.ownerId
        claimed.add(op)
      }
      return claimed
    }

    fun commitAdditionsAfterOverflow(
      additions: List<PendingDirectTelemetryOp>,
      succeededEvictionIds: Set<String>,
      failedEvictionIds: Set<String>,
      nowMs: Long
    ): DirectTelemetryEnqueueResult {
      val persisted = loadPersisted()
      for (id in succeededEvictionIds) {
        unpersistedOps.remove(id)
        if (persisted.any { it.opId == id }) {
          settledOpIds.add(id)
        }
      }

      val dedupedAdditions = LinkedHashMap<String, PendingDirectTelemetryOp>()
      for (op in additions) {
        val prevDeferred = deferredExcessOps[op.opId]
        val stickyPhoneHandoff = op.pendingPhoneHandoff || (prevDeferred?.pendingPhoneHandoff == true)
        dedupedAdditions[op.opId] = if (prevDeferred != null) {
          if (stickyPhoneHandoff != prevDeferred.pendingPhoneHandoff) {
            prevDeferred.copy(pendingPhoneHandoff = stickyPhoneHandoff)
          } else {
            prevDeferred
          }
        } else if (stickyPhoneHandoff != op.pendingPhoneHandoff) {
          op.copy(pendingPhoneHandoff = stickyPhoneHandoff)
        } else {
          op
        }
        settledOpIds.remove(op.opId)
      }

      val baseExisting = mergePersistedWithOverlay(persisted)
        .filterNot { it.opId in succeededEvictionIds }
        .map { op ->
          if (op.opId in failedEvictionIds) {
            op.copy(
              pendingPhoneHandoff = true,
              nextAttemptAtMs = nowMs + phoneHandoffRetryDelayMs
            )
          } else {
            op
          }
        }
        .toMutableList()

      val admittedOps = mutableListOf<PendingDirectTelemetryOp>()
      val newAdditions = mutableListOf<PendingDirectTelemetryOp>()
      for (op in dedupedAdditions.values) {
        val existingIdx = baseExisting.indexOfFirst { it.opId == op.opId }
        if (existingIdx >= 0) {
          val existing = baseExisting[existingIdx]
          val sticky = existing.pendingPhoneHandoff || op.pendingPhoneHandoff
          val next = if (sticky != existing.pendingPhoneHandoff) {
            existing.copy(pendingPhoneHandoff = sticky)
          } else {
            existing
          }
          baseExisting[existingIdx] = next
          admittedOps.add(next)
        } else {
          newAdditions.add(op)
        }
      }

      val availableSlots = (maxOps - baseExisting.size).coerceAtLeast(0)
      val admittedNew = newAdditions.take(availableSlots)
      val excessAdditions = newAdditions.drop(availableSlots)
      admittedOps.addAll(admittedNew)

      val toPersist = baseExisting + admittedNew
      val committed = savePersisted(toPersist)
      if (committed) {
        unpersistedOps.clear()
        settledOpIds.clear()
        settledRemovalNextAttemptAtMs = 0L
        val removedFromSpill = mutableListOf<String>()
        var receiptsChanged = false
        for (op in admittedOps) {
          if (recordAcceptedReceiptLocked(op)) receiptsChanged = true
          if (deferredExcessOps.remove(op.opId) != null) {
            removedFromSpill.add(op.opId)
          }
        }
        if (removedFromSpill.isNotEmpty()) {
          persistSpillLocked(nowMs, newlyRemovedIds = removedFromSpill)
        }
        if (receiptsChanged) {
          persistAcceptedReceiptsLocked(nowMs)
        }
      } else {
        for (op in baseExisting) {
          if (op.opId in failedEvictionIds) {
            unpersistedOps[op.opId] = op
          }
        }
        for (op in admittedOps) {
          unpersistedOps[op.opId] = op
        }
        if (settledOpIds.isNotEmpty()) {
          settledRemovalNextAttemptAtMs = nowMs + settledRemovalRetryDelayMs
        }
      }
      return DirectTelemetryEnqueueResult(
        committed = committed,
        admittedOps = admittedOps,
        excessAdditions = excessAdditions
      )
    }
  }

  internal enum class CancelledWaterTapAction {
    APPLY_NORMALLY,
    COMPENSATE_DELETE,
    RECONCILE_VIA_REFRESH
  }

  internal enum class WorkoutRecoveryUpdateResult {
    UPDATED,
    NOT_FOUND,
    COMMIT_FAILED
  }

  internal data class MainDirectOutcomeDecision(
    val shouldApplyOnMain: Boolean,
    val postAction: CancelledWaterTapAction
  )

  private val directOutboundChannel = Channel<OutboundOp.Send>(Channel.UNLIMITED)
  private val workoutDirectOutboundChannel = Channel<OutboundOp.Send>(Channel.UNLIMITED)
  private val bridgeOutboundChannel = Channel<OutboundOp>(Channel.UNLIMITED)
  // Ordered, durable watch-side retry queue for watch-started workout HTTP ops
  // so a temporary Wi-Fi/LTE failure retries per-session in FIFO order directly
  // over HTTP without becoming phone-dependent or letting later undos overtake
  // earlier completions, and without letting one blocked session stall others.
  private val directWorkoutRetryLock = Any()
  private val directWorkoutDrainMutex = Mutex()
  private val pendingDirectWorkoutOps = ArrayDeque<PendingDirectWorkoutOp>()
  private val pendingDirectWorkoutConflicts = ArrayDeque<DirectWorkoutConflict>()
  private val acceptedDirectStopIds = LinkedHashSet<String>()
  private val _directWorkoutConflicts = MutableStateFlow<List<DirectWorkoutConflict>>(emptyList())
  override val directWorkoutConflicts: StateFlow<List<DirectWorkoutConflict>> = _directWorkoutConflicts.asStateFlow()
  private var directWorkoutRetryJob: Job? = null
  private var directWorkoutRetryAttempt = 0
  private var directWorkoutQueuePersistDirty = false
  private var directWorkoutRestorePending = true
  private val directWorkoutDrainSignal = Channel<Long>(Channel.CONFLATED)
  private val directWorkoutRestoreDone = CompletableDeferred<Unit>()
  // Persisted set of sessions whose delivery has been handed off to the phone
  // via durable Wear DataItems, so subsequent mutations for that session stay
  // on the ordered phone route even across watch restarts.
  private val phoneHandoffWorkoutSessions = LinkedHashSet<String>()

  private data class DirectWorkoutOpCallback(
    val clientId: String,
    val opToken: Long,
    val onResult: ((Boolean) -> Unit)?
  )
  // Guarded by directWorkoutRetryLock so queue visibility and callback
  // registration/deduplication happen atomically.
  private val pendingDirectOpCallbacks =
    HashMap<String, MutableList<DirectWorkoutOpCallback>>()

  internal data class PendingDirectWorkoutOp(
    val opId: String,
    val sessionId: String,
    val ownerId: String,
    val queueType: String,
    val queueKey: String,
    val payloadJson: String,
    val enqueuedGeneration: Long
  )

  data class DirectWorkoutConflict(
    val opId: String,
    val sessionId: String,
    val ownerId: String,
    val opType: String,
    val setId: String,
    val queueType: String,
    val queueKey: String,
    val retryPayloadJson: String,
    val statusCode: Int,
    val createdAtMs: Long
  )

  internal enum class DirectWorkoutConflictKind {
    FINISH_WORKOUT,
    COMPLETE_SET,
    UNDO_SET,
    UPDATE_RPE,
    GENERIC
  }

  private val directTelemetrySignal = Channel<Unit>(Channel.CONFLATED)
  private val dataLayerQueueMutex = Mutex()
  private val inFlightTracker = InFlightClientTracker()
  private val workoutRecoveryPrefs by lazy {
    appContext.getSharedPreferences(WORKOUT_RECOVERY_PREFS, Context.MODE_PRIVATE)
  }
  private val workoutRecoveryLock = Any()
  private val directTelemetryPrefs by lazy {
    appContext.getSharedPreferences(DIRECT_TELEMETRY_PREFS, Context.MODE_PRIVATE)
  }
  private val directTelemetryLock = Any()
  private val directTelemetryStore by lazy {
    DirectTelemetryQueueStore(
      loadPersisted = { loadPendingDirectTelemetryOpsLocked() },
      savePersisted = { savePendingDirectTelemetryOpsLocked(it) },
      loadSpill = { loadPendingDirectTelemetrySpillLocked() },
      saveSpill = { savePendingDirectTelemetrySpillLocked(it) },
      loadSettledSpillIds = { loadSettledDirectTelemetrySpillIdsLocked() },
      saveSettledSpillIds = { saveSettledDirectTelemetrySpillIdsLocked(it) },
      loadAcceptedReceipts = { loadAcceptedDirectTelemetryReceiptsLocked() },
      saveAcceptedReceipts = { saveAcceptedDirectTelemetryReceiptsLocked(it) }
    )
  }
  private var directTelemetryRetryJob: Job? = null

  override fun isClientIdInFlight(clientId: String): Boolean =
    inFlightTracker.isInFlight(clientId)

  private fun enqueueOutboundSend(
    payload: JSONObject,
    queueType: String,
    queueKey: String,
    onResult: ((Boolean) -> Unit)? = null
  ) {
    val clientId = payload.optString("clientId", "")
    val enqueuedGen = checkInStore.currentAccountGeneration()
    val opToken = outboundSeq.incrementAndGet()
    inFlightTracker.register(clientId, opToken, enqueuedGen)
    val op = OutboundOp.Send(
      payload = payload,
      queueType = queueType,
      queueKey = queueKey,
      enqueuedGeneration = enqueuedGen,
      opToken = opToken,
      onResult = onResult
    )
    val type = payload.optString("type", "")
    val isDirectWorkoutOp = WORKOUT_DIRECT_HTTP_TYPES.contains(type) &&
      payload.optBoolean("allowDetachedSync", false)
    if (
      (DIRECT_HTTP_TYPES.contains(type) || isDirectWorkoutOp) &&
      payload.optString("ownerId", "").isEmpty()
    ) {
      checkInStore.activeOwnerId()?.takeIf { it.isNotEmpty() }?.let {
        payload.put("ownerId", it)
      }
    }
    val sent = when {
      isDirectWorkoutOp -> workoutDirectOutboundChannel.trySend(op).isSuccess
      DIRECT_HTTP_TYPES.contains(type) -> directOutboundChannel.trySend(op).isSuccess
      else -> bridgeOutboundChannel.trySend(op).isSuccess
    }
    if (!sent) {
      inFlightTracker.release(clientId, opToken)
    }
  }

  private fun firstTime(key: String?): Boolean {
    if (key.isNullOrEmpty()) return true
    if (!seenCommandKeys.add(key)) return false
    if (seenCommandKeys.size > 200) {
      seenCommandKeys.remove(seenCommandKeys.first())
    }
    return true
  }

  init {
    Haptics.init(appContext)
    Haptics.hapticsEnabledProvider = { checkInStore.watchContext.value.effectiveHapticsEnabled }
    Haptics.restBuzzEnabledProvider = { checkInStore.watchContext.value.effectiveRestBuzzEnabled }
    checkInStore.session = this
    workoutStore.session = this
    workoutStore.sensors = sensorsController
    workoutStore.checkInStore = checkInStore
    workoutStore.demoStore = demoStore
    MotionRepRecorder(appContext, workoutStore) { setId, reps ->
      val sessionId = workoutStore.plan.value?.sessionId ?: return@MotionRepRecorder
      sendLiveOnly(
        JSONObject()
          .put("type", "liveReps")
          .put("sessionId", sessionId)
          .put("setId", setId)
          .put("reps", reps)
      )
    }.start()
    recordingStore.session = this
    recordingStore.sensors = sensorsController
    recordingStore.checkInStore = checkInStore
    runStore.session = this
    runStore.sensors = sensorsController
    runStore.checkInStore = checkInStore

    sensorsController.startPassiveStepCounter { stepsToday ->
      checkInStore.updateLiveSteps(stepsToday)
    }
    WearDirectApiClient.onDirectWorkoutRevisionsChanged = {
      persistDirectWorkoutRevisions()
    }
    startOutboundWorker()
    pullInitialDataItems()
  }

  private fun startOutboundWorker() {
    // Direct Watch -> Server HTTP worker for supported health/diary writes only.
    scope.launch(Dispatchers.IO) {
      for (op in directOutboundChannel) {
        val clientId = op.payload.optString("clientId", "")
        val payloadOwner = op.payload.optString("ownerId", "")
        val opGen = op.enqueuedGeneration
        try {
          if (checkInStore.currentAccountGeneration() != opGen) {
            op.onResult?.invoke(false)
            continue
          }
          val activeTimeFormat = checkInStore.watchContext.value.timeFormat
          val payloadType = op.payload.optString("type", "")
          if (payloadType == "waterIntake") {
            if (isWaterIntakePayloadExpired(op.payload.optString("entryDate", ""), CheckInDate.today())) {
              if (clientId.isNotEmpty()) {
                checkInStore.consumeWaterTapCancelled(clientId)
              }
              op.onResult?.invoke(false)
              continue
            }
            if (clientId.isNotEmpty() && checkInStore.consumeWaterTapCancelled(clientId)) {
              op.onResult?.invoke(false)
              continue
            }
          }
          val isFastOp = payloadType == "fastStart" || payloadType == "fastEnd"
          val holdDependentFastOp = shouldHoldDependentFastOp(
            payloadType = payloadType,
            hasEarlierUnsettledOp = isFastOp &&
              checkInStore.hasEarlierUnsettledFastOp(ownerId = payloadOwner, clientId = clientId)
          )
          if (holdDependentFastOp) {
            op.onResult?.invoke(false)
            continue
          }
          val direct = WearDirectApiClient.executeOutbound(
            context = appContext,
            payload = op.payload,
            timeFormat = activeTimeFormat,
            isAccountActive = { checkInStore.currentAccountGeneration() == opGen },
            currentSessionArmedAtMs = { sid -> workoutStore.currentArmedAtMs(sid) }
          )
          when (direct) {
            is DirectWriteOutcome.Applied -> {
              if (checkInStore.currentAccountGeneration() != opGen || payloadOwner.isEmpty()) {
                op.onResult?.invoke(false)
              } else {
                val mainDecision = withContext(Dispatchers.Main.immediate) {
                  val accountMatches = checkInStore.currentAccountGeneration() == opGen &&
                    checkInStore.activeOwnerId() == payloadOwner
                  val cancelledOnMain = accountMatches &&
                    payloadType == "waterIntake" &&
                    clientId.isNotEmpty() &&
                    checkInStore.consumeWaterTapCancelled(clientId)
                  val decision = decideMainDirectOutcome(
                    accountMatchesOnMain = accountMatches,
                    isWaterIntake = payloadType == "waterIntake",
                    wasCancelledOnMain = cancelledOnMain,
                    createdEntryId = direct.createdWaterEntryId
                  )
                  if (decision?.shouldApplyOnMain == true) {
                    checkInStore.applyDirectWriteOutcome(clientId, direct)
                  }
                  decision
                }
                when (mainDecision?.postAction) {
                  null -> {
                    op.onResult?.invoke(false)
                  }
                  CancelledWaterTapAction.COMPENSATE_DELETE -> {
                    val createdId = direct.createdWaterEntryId!!
                    val undoClientId = UUID.randomUUID().toString()
                    val undoPayload = OutboundPayloads.waterDelete(
                      clientId = undoClientId,
                      entryId = createdId,
                      ownerId = payloadOwner
                    )
                    val undoOutcome = WearDirectApiClient.executeOutbound(
                      context = appContext,
                      payload = undoPayload,
                      timeFormat = activeTimeFormat,
                      isAccountActive = { checkInStore.currentAccountGeneration() == opGen }
                    )
                    when (undoOutcome) {
                      is DirectWriteOutcome.Applied -> {
                        var undoApplied = false
                        withContext(Dispatchers.Main.immediate) {
                          if (
                            checkInStore.currentAccountGeneration() == opGen &&
                            checkInStore.activeOwnerId() == payloadOwner
                          ) {
                            checkInStore.applyDirectWriteOutcome(undoClientId, undoOutcome)
                            undoApplied = true
                          }
                        }
                        if (undoApplied) {
                          val syncNotice = buildDirectSyncNotice(
                            domain = undoOutcome.syncedDomain,
                            ownerId = payloadOwner,
                            entryDate = null,
                            clientId = undoClientId
                          )
                          val sentLive = sendLiveMessage(syncNotice)
                          if (!sentLive && checkInStore.currentAccountGeneration() == opGen) {
                            enqueueDataItem(
                              type = "watchDirectSynced",
                              key = buildDirectSyncNoticeDataItemKey(opGen, undoOutcome.syncedDomain, undoClientId),
                              payload = syncNotice,
                              accountGen = opGen
                            )
                          }
                        }
                      }
                      DirectWriteOutcome.FallbackToPhone,
                      is DirectWriteOutcome.FallbackToPhoneUncertainWrite -> {
                        if (checkInStore.currentAccountGeneration() == opGen) {
                          val live = sendLiveMessage(undoPayload)
                          if (!live && checkInStore.currentAccountGeneration() == opGen) {
                            enqueueDataItem("waterDelete", undoClientId, undoPayload, opGen)
                          }
                        }
                        refreshLiveFromServerThrottled(force = true)
                      }
                      is DirectWriteOutcome.Rejected -> {
                        refreshLiveFromServerThrottled(force = true)
                      }
                    }
                    op.onResult?.invoke(false)
                  }
                  CancelledWaterTapAction.RECONCILE_VIA_REFRESH -> {
                    val syncEntryDate = direct.entryDate?.takeIf {
                      it.isNotEmpty() && direct.deletedWaterEntryId == null
                    }
                    val syncNotice = buildDirectSyncNotice(
                      domain = direct.syncedDomain,
                      ownerId = payloadOwner,
                      entryDate = syncEntryDate,
                      clientId = clientId,
                      fastStartOutcome = direct.fastStartOutcome,
                      fastId = if (direct.fastStartOutcome == "confirmed") direct.fast?.id else null
                    )
                    val sentLive = sendLiveMessage(syncNotice)
                    if (!sentLive && checkInStore.currentAccountGeneration() == opGen) {
                      val keySuffix = clientId.ifEmpty { syncEntryDate ?: "latest" }
                      enqueueDataItem(
                        type = "watchDirectSynced",
                        key = buildDirectSyncNoticeDataItemKey(opGen, direct.syncedDomain, keySuffix),
                        payload = syncNotice,
                        accountGen = opGen
                      )
                    }
                    refreshLiveFromServerThrottled(force = true)
                    op.onResult?.invoke(false)
                  }
                  CancelledWaterTapAction.APPLY_NORMALLY -> {
                    op.onResult?.invoke(true)
                    val syncEntryDate = direct.entryDate?.takeIf {
                      it.isNotEmpty() && direct.deletedWaterEntryId == null
                    }
                    val syncNotice = buildDirectSyncNotice(
                      domain = direct.syncedDomain,
                      ownerId = payloadOwner,
                      entryDate = syncEntryDate,
                      clientId = clientId,
                      fastStartOutcome = direct.fastStartOutcome,
                      fastId = if (direct.fastStartOutcome == "confirmed") direct.fast?.id else null
                    )
                    val sentLive = sendLiveMessage(syncNotice)
                    if (!sentLive && checkInStore.currentAccountGeneration() == opGen) {
                      val keySuffix = clientId.ifEmpty { syncEntryDate ?: "latest" }
                      enqueueDataItem(
                        type = "watchDirectSynced",
                        key = buildDirectSyncNoticeDataItemKey(opGen, direct.syncedDomain, keySuffix),
                        payload = syncNotice,
                        accountGen = opGen
                      )
                    }
                  }
                }
              }
            }
            is DirectWriteOutcome.Rejected -> {
              if (payloadType == "waterIntake" && clientId.isNotEmpty()) {
                checkInStore.consumeWaterTapCancelled(clientId)
              }
              if (clientId.isNotEmpty() && payloadOwner.isNotEmpty()) {
                withContext(Dispatchers.Main.immediate) {
                  if (
                    checkInStore.currentAccountGeneration() == opGen &&
                    checkInStore.activeOwnerId() == payloadOwner
                  ) {
                    checkInStore.revertDirectRejection(clientId)
                  }
                }
              }
              op.onResult?.invoke(false)
            }
            DirectWriteOutcome.FallbackToPhone,
            is DirectWriteOutcome.FallbackToPhoneUncertainWrite -> {
              val waterExpired = payloadType == "waterIntake" &&
                isWaterIntakePayloadExpired(op.payload.optString("entryDate", ""), CheckInDate.today())
              if (waterExpired) {
                if (clientId.isNotEmpty()) {
                  checkInStore.consumeWaterTapCancelled(clientId)
                }
                op.onResult?.invoke(false)
              } else {
                val cancelledOnMain = if (payloadType == "waterIntake" && clientId.isNotEmpty()) {
                  withContext(Dispatchers.Main.immediate) {
                    checkInStore.consumeWaterTapCancelled(clientId)
                  }
                } else {
                  false
                }
                if (cancelledOnMain) {
                  refreshLiveFromServerThrottled(force = true)
                  op.onResult?.invoke(false)
                } else if (checkInStore.currentAccountGeneration() != opGen) {
                  op.onResult?.invoke(false)
                } else {
                  val live = sendLiveMessage(op.payload)
                  if (!live && checkInStore.currentAccountGeneration() == opGen) {
                    enqueueDataItem(op.queueType, op.queueKey, op.payload, opGen)
                  }
                  op.onResult?.invoke(live)
                }
              }
            }
          }
        } finally {
          inFlightTracker.release(clientId, op.opToken)
        }
      }
    }

    // Dedicated durable intake worker for watch-started workout mutations:
    // persists each incoming mutation immediately on disk without waiting on
    // any in-flight HTTP call, then wakes the serial delivery drainer.
    scope.launch(Dispatchers.IO) {
      restorePendingDirectWorkoutOps()
      directWorkoutRestoreDone.complete(Unit)
      if (hasPendingDirectWorkoutOps() || hasDirtyDirectWorkoutQueue()) {
        val currentGen = checkInStore.currentAccountGeneration()
        if (isDirectWorkoutRestorePending()) {
          scheduleDirectWorkoutRetry(currentGen)
        } else {
          directWorkoutDrainSignal.trySend(currentGen)
        }
      }
      for (op in workoutDirectOutboundChannel) {
        val clientId = op.payload.optString("clientId", "")
        val payloadOwner = op.payload.optString("ownerId", "")
        val opGen = op.enqueuedGeneration
        val requiredOwner = op.expectedOwnerId?.trim().orEmpty()
        if (
          checkInStore.currentAccountGeneration() != opGen ||
          (requiredOwner.isNotEmpty() && checkInStore.activeOwnerId()?.trim() != requiredOwner)
        ) {
          op.onResult?.invoke(false)
          op.onPersisted?.complete(false)
          inFlightTracker.release(clientId, op.opToken)
          continue
        }
        val sessionId = op.payload.optString("sessionId", "").trim()
        val opType = op.payload.optString("type", "")
        if (
          (opType == "workoutDiscard" || opType == "workoutStop") &&
          sessionId.isNotEmpty() &&
          !op.payload.has("expectedRevision")
        ) {
          WearDirectApiClient.getDirectWorkoutRevision(sessionId)?.let { rev ->
            op.payload.put("expectedRevision", rev)
          }
        }
        val opId = clientId.ifEmpty {
          "${opType}_${sessionId}_${op.opToken}"
        }
        val callback = DirectWorkoutOpCallback(
          clientId = clientId,
          opToken = op.opToken,
          onResult = op.onResult
        )
        var rejectedByAccount = false
        var alreadyAcceptedStop = false
        val persisted = synchronized(directWorkoutRetryLock) {
          if (
            checkInStore.currentAccountGeneration() != opGen ||
            (requiredOwner.isNotEmpty() && checkInStore.activeOwnerId()?.trim() != requiredOwner)
          ) {
            rejectedByAccount = true
            false
          } else if (
            opType == "workoutStop" &&
            (opId in acceptedDirectStopIds || pendingDirectWorkoutConflicts.any { it.opId == opId })
          ) {
            alreadyAcceptedStop = true
            !directWorkoutQueuePersistDirty
          } else {
            enqueuePendingDirectWorkoutOp(
              PendingDirectWorkoutOp(
                opId = opId,
                sessionId = sessionId,
                ownerId = payloadOwner,
                queueType = op.queueType,
                queueKey = op.queueKey,
                payloadJson = op.payload.toString(),
                enqueuedGeneration = opGen
              ),
              callback
            )
          }
        }
        if (rejectedByAccount) {
          op.onResult?.invoke(false)
          op.onPersisted?.complete(false)
          inFlightTracker.release(clientId, op.opToken)
          continue
        }
        if (alreadyAcceptedStop) {
          op.onResult?.invoke(true)
          inFlightTracker.release(clientId, op.opToken)
          op.onPersisted?.complete(persisted)
          if (!persisted) {
            scheduleDirectWorkoutRetry(opGen)
          }
          continue
        }
        op.onPersisted?.complete(persisted)
        if (persisted) {
          directWorkoutDrainSignal.trySend(opGen)
        } else {
          // Local atomic file write failed: the op remains retained in FIFO
          // order in memory with `directWorkoutQueuePersistDirty = true`, so
          // no earlier op for this session (e.g. a set completion) can dispatch
          // ahead of a later undo, and the retry loop will re-attempt atomic
          // persistence before draining.
          scheduleDirectWorkoutRetry(opGen)
        }
      }
    }

    // Serial Watch -> Server HTTP delivery drainer for persisted watch-started
    // workout mutations, isolated per session so one blocked workout never
    // stalls unrelated workouts.
    scope.launch(Dispatchers.IO) {
      directWorkoutRestoreDone.await()
      for (signalGen in directWorkoutDrainSignal) {
        val currentGen = checkInStore.currentAccountGeneration()
        if (currentGen == signalGen || hasPendingDirectWorkoutOps() || hasDirtyDirectWorkoutQueue()) {
          drainPendingDirectWorkoutOps(currentGen)
        }
      }
    }

    // Non-blocking phone-bridge worker for workout telemetry, set logs, runs, and queue clears.
    scope.launch(Dispatchers.IO) {
      for (op in bridgeOutboundChannel) {
        when (op) {
          is OutboundOp.Send -> {
            val clientId = op.payload.optString("clientId", "")
            val opGen = op.enqueuedGeneration
            try {
              if (checkInStore.currentAccountGeneration() != opGen) {
                op.onResult?.invoke(false)
              } else {
                val payloadType = op.payload.optString("type", "")
                val sid = op.payload.optString("sessionId", "").trim()
                val forceDataItem = WORKOUT_DIRECT_HTTP_TYPES.contains(payloadType) &&
                  sid.isNotEmpty() &&
                  isPhoneHandoffSession(sid)
                val live = if (forceDataItem) false else sendLiveMessage(op.payload)
                if (!live && checkInStore.currentAccountGeneration() == opGen) {
                  if (WORKOUT_DIRECT_HTTP_TYPES.contains(payloadType) && sid.isNotEmpty()) {
                    recordPhoneHandoffSession(sid)
                  }
                  enqueueDataItem(op.queueType, op.queueKey, op.payload, opGen)
                }
                op.onResult?.invoke(live)
              }
            } finally {
              inFlightTracker.release(clientId, op.opToken)
            }
          }
          is OutboundOp.ClearQueued -> {
            inFlightTracker.clearRetired(op.retiredThroughGeneration)
            dataLayerQueueMutex.withLock {
              try {
                val dataClient = Wearable.getDataClient(appContext)
                val items = dataClient.getDataItems(
                  android.net.Uri.parse("wear://*$PREFIX_WATCH_TO_PHONE"),
                  DataClient.FILTER_PREFIX
                ).await()
                val urisToDelete = mutableListOf<android.net.Uri>()
                try {
                  for (item in items) {
                    val itemGen = DataMapItem.fromDataItem(item).dataMap.getLong("watchAccountGen", 0L)
                    if (itemGen <= op.retiredThroughGeneration) {
                      urisToDelete.add(item.uri)
                    }
                  }
                } finally {
                  items.release()
                }
                for (uri in urisToDelete) {
                  try {
                    dataClient.deleteDataItems(uri, DataClient.FILTER_LITERAL).await()
                  } catch (_: Throwable) {}
                }
              } catch (_: Throwable) {}
            }
          }
        }
      }
    }

    // Dedicated non-blocking direct Watch -> Server telemetry worker for watch-started workouts.
    scope.launch(Dispatchers.IO) {
      while (isActive) {
        directTelemetrySignal.receive()
        drainPendingDirectTelemetryOps()
      }
    }
  }

  private val inFlightLiveRefreshLock = Any()
  private var inFlightLiveRefresh: CompletableDeferred<Unit>? = null

  /**
   * Coalesces midnight/stale complication wakes so multiple simultaneous callers
   * share one direct Wear → Server refresh batch and await up to [timeoutMs].
   */
  suspend fun refreshLiveFromServerIfStale(timeoutMs: Long = 3_500L) {
    val ownerId = checkInStore.activeOwnerId()?.takeIf { it.isNotEmpty() } ?: return
    val nutritionToday = checkInStore.nutrition.value?.isToday == true
    val waterToday = checkInStore.water.value?.isToday == true
    if (nutritionToday && waterToday) return
    refreshLiveFromServerThrottled(force = false)
    val pending = synchronized(inFlightLiveRefreshLock) { inFlightLiveRefresh } ?: return
    withTimeoutOrNull(timeoutMs) {
      pending.await()
    }
  }

  /**
   * Refreshes today's water, nutrition, medications, weight/body-fat history, and active
   * fast directly from the SparkyFitness server when credentials are available. Medications
   * and the fast are not requested while their feature is off in the phone app.
   */
  override fun refreshLiveFromServerThrottled(force: Boolean) {
    val now = SystemClock.elapsedRealtime().coerceAtLeast(1L)
    val prev = lastDirectRefreshMs.get()
    if (!force && prev != 0L && now - prev < 8_000L) return
    if (!force && !lastDirectRefreshMs.compareAndSet(prev, now)) return
    if (force) lastDirectRefreshMs.set(now)

    val reqSeq = refreshRequestSeq.incrementAndGet()
    val startGen = checkInStore.currentAccountGeneration()
    val startRev = checkInStore.currentMutationRevision()
    val refreshDone = CompletableDeferred<Unit>()
    synchronized(inFlightLiveRefreshLock) {
      inFlightLiveRefresh = refreshDone
    }
    scope.launch(Dispatchers.IO) {
      try {
        val ownerId = checkInStore.activeOwnerId()?.takeIf { it.isNotEmpty() } ?: run {
          refreshDone.complete(Unit)
          return@launch
        }
        val today = CheckInDate.today()
        val waterUnit = checkInStore.waterDisplayUnit.value
        val timeFormat = checkInStore.watchContext.value.timeFormat
        val medicationsOff = checkInStore.watchContext.value.isFeatureOff("medications")
        val fastingOff = checkInStore.watchContext.value.isFeatureOff("fasting")
        val existingMeds = if (medicationsOff) null else checkInStore.currentBaseMedications()
        val existingNutrition = checkInStore.currentBaseNutrition()
        val existingWater = checkInStore.currentBaseWater()
        val snapshot = WearDirectApiClient.fetchLiveRefresh(
          context = appContext,
          ownerId = ownerId,
          today = today,
          waterDisplayUnit = waterUnit,
          existingMedications = existingMeds,
          includeMedications = !medicationsOff,
          includeFasting = !fastingOff,
          timeFormat = timeFormat,
          existingNutrition = existingNutrition,
          existingWater = existingWater,
          isAccountActive = {
            checkInStore.currentAccountGeneration() == startGen &&
              checkInStore.activeOwnerId() == ownerId
          }
        )
        if (snapshot == null) {
          scope.launch {
            try {
              val currentGen = checkInStore.currentAccountGeneration()
              val activeOwner = checkInStore.activeOwnerId()
              val sameAccountAndOwner = startGen == currentGen && activeOwner == ownerId
              val wasRequiredReconcile = force || isPendingWaterReconcileFor(ownerId, startGen)
              if (
                shouldRetryPendingWaterReconcileOnNullOrPartial(
                  wasRequiredReconcile = wasRequiredReconcile,
                  sameAccountAndOwner = sameAccountAndOwner,
                  isCredSessionCurrent = true,
                  snapshotIsNull = true,
                  snapshotSuppliedWater = false
                )
              ) {
                scheduleCoalescedWaterReconcile(ownerId, startGen, useBackoff = true)
              }
            } finally {
              refreshDone.complete(Unit)
            }
          }
          return@launch
        }
        scope.launch {
          try {
            val currentGen = checkInStore.currentAccountGeneration()
            val currentRev = checkInStore.currentMutationRevision()
            val activeOwner = checkInStore.activeOwnerId()
            val currentCredWriteId = WearServerCredentialsStore.currentWriteId(appContext)
            val credCurrent = snapshot.credentialWriteId <= 0L ||
              WearServerCredentialsStore.isWriteIdCurrent(appContext, ownerId, snapshot.credentialWriteId)
            val canApply = shouldApplyLiveRefresh(
              startGen = startGen,
              currentGen = currentGen,
              startRev = startRev,
              currentRev = currentRev,
              expectedOwnerId = ownerId,
              activeOwnerId = activeOwner,
              snapshotOwnerId = snapshot.ownerId,
              snapshotCredWriteId = snapshot.credentialWriteId,
              currentCredWriteId = currentCredWriteId,
              isCredSessionCurrent = credCurrent
            )
            val sameAccountAndOwner = startGen == currentGen &&
              activeOwner == ownerId &&
              snapshot.ownerId == ownerId
            val wasRequiredReconcile = force || isPendingWaterReconcileFor(ownerId, startGen)
            val snapshotSuppliedWater = snapshot.waterConsumedMl != null && snapshot.waterLog != null
            if (canApply && tryAdvanceRefreshSeq(lastAppliedRefreshSeq, reqSeq)) {
              checkInStore.applyDirectServerRefresh(snapshot)
              if (snapshotSuppliedWater) {
                clearPendingWaterReconcileIfMatches(ownerId, startGen)
              } else if (
                shouldRetryPendingWaterReconcileOnNullOrPartial(
                  wasRequiredReconcile = wasRequiredReconcile,
                  sameAccountAndOwner = sameAccountAndOwner,
                  isCredSessionCurrent = credCurrent,
                  snapshotIsNull = false,
                  snapshotSuppliedWater = false
                )
              ) {
                scheduleCoalescedWaterReconcile(ownerId, startGen, useBackoff = true)
              }
            } else {
              val discardedByMutationRevision = sameAccountAndOwner && credCurrent && startRev != currentRev
              if (
                shouldScheduleReplacementWaterReconcile(
                  wasRequiredReconcile = wasRequiredReconcile,
                  sameAccountAndOwner = sameAccountAndOwner,
                  isCredSessionCurrent = credCurrent,
                  discardedByMutationRevision = discardedByMutationRevision
                )
              ) {
                scheduleCoalescedWaterReconcile(ownerId, startGen, useBackoff = false)
              }
            }
          } finally {
            refreshDone.complete(Unit)
          }
        }
      } catch (t: Throwable) {
        refreshDone.complete(Unit)
        throw t
      }
    }
  }

  private fun isPendingWaterReconcileFor(ownerId: String, accountGen: Long): Boolean = synchronized(waterReconcileLock) {
    pendingWaterReconcileState.ownerId == ownerId && pendingWaterReconcileState.accountGen == accountGen
  }

  private fun clearPendingWaterReconcileIfMatches(ownerId: String, accountGen: Long) {
    val jobToCancel = synchronized(waterReconcileLock) {
      val next = clearPendingWaterReconcileOnComplete(pendingWaterReconcileState, ownerId, accountGen)
      if (next == pendingWaterReconcileState) {
        null
      } else {
        pendingWaterReconcileState = next
        val j = pendingWaterReconcileJob
        pendingWaterReconcileJob = null
        j
      }
    }
    jobToCancel?.cancel()
  }

  private fun clearRetiredPendingWaterReconcile(retiredThroughGeneration: Long) {
    val jobToCancel = synchronized(waterReconcileLock) {
      val next = clearPendingWaterReconcileOnAccountRetirement(pendingWaterReconcileState, retiredThroughGeneration)
      if (next == pendingWaterReconcileState) {
        null
      } else {
        pendingWaterReconcileState = next
        val j = pendingWaterReconcileJob
        pendingWaterReconcileJob = null
        j
      }
    }
    jobToCancel?.cancel()
  }

  private fun scheduleCoalescedWaterReconcile(
    ownerId: String,
    accountGen: Long,
    useBackoff: Boolean = false
  ) {
    val (shouldLaunch, delayMs) = synchronized(waterReconcileLock) {
      val maxRetries = if (useBackoff) MAX_WATER_RECONCILE_BACKOFF_RETRIES else MAX_WATER_RECONCILE_RETRIES
      val (nextState, scheduled) = recordPendingWaterReconcile(
        current = pendingWaterReconcileState,
        ownerId = ownerId,
        accountGen = accountGen,
        maxRetries = maxRetries
      )
      pendingWaterReconcileState = nextState
      val waitMs = if (useBackoff) {
        waterReconcileBackoffDelayMs(nextState.retryCount)
      } else {
        WATER_RECONCILE_RETRY_DELAY_MS
      }
      (scheduled && pendingWaterReconcileJob?.isActive != true) to waitMs
    }
    if (!shouldLaunch) return
    val job = scope.launch {
      delay(delayMs)
      val activeForTarget = synchronized(waterReconcileLock) {
        pendingWaterReconcileJob = null
        pendingWaterReconcileState.ownerId == ownerId &&
          pendingWaterReconcileState.accountGen == accountGen
      }
      if (
        activeForTarget &&
        checkInStore.currentAccountGeneration() == accountGen &&
        checkInStore.activeOwnerId() == ownerId
      ) {
        refreshLiveFromServerThrottled(force = true)
      }
    }
    synchronized(waterReconcileLock) {
      if (pendingWaterReconcileState.ownerId == ownerId && pendingWaterReconcileState.accountGen == accountGen) {
        pendingWaterReconcileJob = job
      } else {
        job.cancel()
      }
    }
  }

  /**
   * Transitions to the target [WatchPage] and dismisses any active sleep detail overlay.
   */
  fun requestNavigateTo(page: WatchPage) {
    _showSleepDetail.value = false
    _requestedPage.value = page
  }

  /**
   * Clears the pending page navigation request once the pager has scrolled to it.
   */
  fun consumeRequestedPage() {
    _requestedPage.value = null
  }

  /**
   * Opens the sleep health detail overlay and clears any pending page navigation.
   */
  fun requestSleepDetail() {
    _requestedPage.value = null
    _showSleepDetail.value = true
  }

  /**
   * Closes the sleep health detail overlay.
   */
  fun dismissSleepDetail() {
    _showSleepDetail.value = false
  }

  /**
   * Requests a fresh context push from the phone, throttled to at most once every 15 seconds.
   */
  fun requestContextFromPhoneThrottled() {
    val now = SystemClock.elapsedRealtime().coerceAtLeast(1L)
    val prev = lastContextRequestMs.get()
    if (prev != 0L && now - prev < 15_000L) return
    if (!lastContextRequestMs.compareAndSet(prev, now)) return
    pullInitialDataItems()
  }

  /**
   * Reads persisted DataClient context and queued transfers and requests a live context refresh from the phone.
   */
  fun pullInitialDataItems() {
    val requestStartedAt = SystemClock.elapsedRealtime().coerceAtLeast(1L)
    lastContextRequestMs.set(requestStartedAt)
    scope.launch {
      checkInStore.pruneStaleDayData()
    }
    scope.launch(Dispatchers.IO) {
      try {
        val dataItems = Wearable.getDataClient(appContext).dataItems.await()
        for (item in dataItems) {
          val path = item.uri.path ?: continue
          if (
            path == PATH_CONTEXT ||
            path == PATH_COMPLICATION_CONFIG ||
            path == PATH_CREDENTIALS ||
            path == PATH_REVOCATION
          ) {
            val dataMap = DataMapItem.fromDataItem(item).dataMap
            val raw = dataMap.getString("json") ?: continue
            handleIncomingPayloadString(raw)
          } else if (path.startsWith(PREFIX_PHONE_TO_WATCH_EXERCISE_IMAGE)) {
            val dataMap = DataMapItem.fromDataItem(item).dataMap
            val key = dataMap.getString("key")
            val index = dataMap.getInt("index", -1)
            val validTarget = !key.isNullOrEmpty() && index in 0..ExerciseDemoFiles.MAX_INDEX
            val gen = demoStore.currentGeneration()
            val asset = dataMap.getAsset("asset")
            val bytes = if (validTarget) readExerciseImageBytes(dataMap) else null
            if (validTarget && bytes == null && asset != null) continue
            if (validTarget && bytes != null) {
              demoStore.receive(key!!, index, bytes, workoutStore.activeDemoKeys(), expectedGeneration = gen)
            }
            Wearable.getDataClient(appContext).deleteDataItems(item.uri).await()
          } else if (path.startsWith(PREFIX_PHONE_TO_WATCH)) {
            val dataMap = DataMapItem.fromDataItem(item).dataMap
            val raw = dataMap.getString("json")
            if (raw != null) handleIncomingPayloadString(raw)
            Wearable.getDataClient(appContext).deleteDataItems(item.uri).await()
          }
        }
        dataItems.release()
      } catch (_: Throwable) {}
      withContext(Dispatchers.Main.immediate) {
        if (shouldResendQueuedOnStartup(checkInStore.activeOwnerId())) {
          checkInStore.resendQueued()
        }
      }
      replayPendingWorkoutRecoveries()
      workoutStore.retryPendingDirectTelemetry()
      triggerDirectTelemetryDrain()
      refreshLiveFromServerThrottled()
      try {
        val needsCredentials = WearServerCredentialsStore.load(appContext, checkInStore.activeOwnerId()) == null
        if (!sendLiveMessage(OutboundPayloads.contextRequest(needsCredentials = needsCredentials))) {
          lastContextRequestMs.compareAndSet(requestStartedAt, 0L)
        }
      } catch (_: Throwable) {
        lastContextRequestMs.compareAndSet(requestStartedAt, 0L)
      }
    }
  }

  private suspend fun readExerciseImageBytes(dataMap: DataMap): ByteArray? {
    dataMap.getByteArray("data")?.let { return it }
    val asset = dataMap.getAsset("asset") ?: return null
    return readAssetBytes(asset)
  }

  private suspend fun readAssetBytes(asset: Asset): ByteArray? {
    return try {
      val response = Wearable.getDataClient(appContext).getFdForAsset(asset).await()
      try {
        response.inputStream?.use { it.readBytes() }
      } finally {
        response.release()
      }
    } catch (_: Throwable) {
      null
    }
  }

  fun onMessageReceived(event: MessageEvent) {
    val raw = String(event.data, StandardCharsets.UTF_8)
    handleIncomingPayloadString(raw)
  }

  private enum class DataItemExistence {
    PRESENT,
    ABSENT,
    LOOKUP_FAILED
  }

  fun onDataChanged(events: DataEventBuffer) {
    for (event in events) {
      val item = event.dataItem
      val path = item.uri.path ?: continue
      if (event.type == DataEvent.TYPE_DELETED && shouldHandleDeletedDataPath(path)) {
        val uri = item.uri
        val isContextDelete = path == PATH_CONTEXT
        val deletedItemCtxGen = runCatching {
          DataMapItem.fromDataItem(item).dataMap.getString("json")?.let { raw ->
            JSONObject(raw).optLong("generation", 0L).takeIf { it > 0L }
          }
        }.getOrNull() ?: 0L
        val genAtEvent = checkInStore.currentAccountGeneration()
        val ctxGenAtEvent = checkInStore.currentAcceptedContextGeneration()
        val deletedContextGen = deletedItemCtxGen
        val ctxSeqAtEvent = checkInStore.currentAcceptedContextSeq()
        val credGenAtEvent = WearServerCredentialsStore.lastGeneration(appContext)
        val credWriteIdAtEvent = WearServerCredentialsStore.currentWriteId(appContext)
        scope.launch(Dispatchers.IO) {
          val existence = try {
            val existing = Wearable.getDataClient(appContext).getDataItems(uri, DataClient.FILTER_LITERAL).await()
            try {
              if (existing.count > 0) DataItemExistence.PRESENT else DataItemExistence.ABSENT
            } finally {
              existing.release()
            }
          } catch (_: Throwable) {
            DataItemExistence.LOOKUP_FAILED
          }
          if (existence != DataItemExistence.ABSENT) return@launch
          if (
            isStaleDeleteEvent(
              genAtEvent = genAtEvent,
              currentGen = checkInStore.currentAccountGeneration(),
              ctxGenAtEvent = ctxGenAtEvent,
              currentCtxGen = checkInStore.currentAcceptedContextGeneration(),
              ctxSeqAtEvent = ctxSeqAtEvent,
              currentCtxSeq = checkInStore.currentAcceptedContextSeq(),
              credGenAtEvent = credGenAtEvent,
              currentCredGen = WearServerCredentialsStore.lastGeneration(appContext),
              credWriteIdAtEvent = credWriteIdAtEvent,
              currentCredWriteId = WearServerCredentialsStore.currentWriteId(appContext),
              isContextDelete = isContextDelete
            )
          ) {
            return@launch
          }
          if (isContextDelete) {
            val (shouldRevoke, revGen) = resolveContextDeleteRevocationGeneration(
              deletedContextGen = deletedContextGen,
              currentCredGen = WearServerCredentialsStore.lastGeneration(appContext)
            )
            if (!shouldRevoke) return@launch
            val result = WearServerCredentialsStore.tryClearForRevocation(
              context = appContext,
              generation = revGen,
              activeContextGeneration = checkInStore.currentAcceptedContextGeneration(),
              expectedWriteId = credWriteIdAtEvent
            )
            if (result.accepted) {
              if (!result.persisted) scheduleRevocationPersistRetry(result)
              scope.launch {
                if (
                  checkInStore.currentAccountGeneration() != genAtEvent ||
                  checkInStore.currentAcceptedContextGeneration() > ctxGenAtEvent ||
                  checkInStore.currentAcceptedContextSeq() != ctxSeqAtEvent
                ) {
                  return@launch
                }
                val retiredGen = checkInStore.clearAccountState(
                  newOwnerId = null,
                  expectedCredentialWriteId = result.targetWriteId
                )
                demoStore.clear()
                clearQueuedWatchTransfers(retiredThroughGeneration = retiredGen)
              }
            }
          }
        }
        continue
      }
      if (event.type != DataEvent.TYPE_CHANGED) continue
      if (
        path == PATH_CONTEXT ||
        path == PATH_COMPLICATION_CONFIG ||
        path == PATH_CREDENTIALS ||
        path == PATH_REVOCATION
      ) {
        val raw = DataMapItem.fromDataItem(item).dataMap.getString("json") ?: continue
        handleIncomingPayloadString(raw)
      } else if (path.startsWith(PREFIX_PHONE_TO_WATCH_EXERCISE_IMAGE)) {
        val dataMap = DataMapItem.fromDataItem(item).dataMap
        val key = dataMap.getString("key")
        val index = dataMap.getInt("index", -1)
        val validTarget = !key.isNullOrEmpty() && index in 0..ExerciseDemoFiles.MAX_INDEX
        val inlineBytes = dataMap.getByteArray("data")
        val asset = dataMap.getAsset("asset")
        val gen = demoStore.currentGeneration()
        val uri = item.uri
        scope.launch(Dispatchers.IO) {
          val bytes = if (validTarget) inlineBytes ?: asset?.let { readAssetBytes(it) } else null
          if (validTarget && bytes == null && asset != null) return@launch
          if (validTarget && bytes != null) {
            demoStore.receive(key!!, index, bytes, workoutStore.activeDemoKeys(), expectedGeneration = gen)
          }
          try {
            Wearable.getDataClient(appContext).deleteDataItems(uri).await()
          } catch (_: Throwable) {}
        }
      } else if (path.startsWith(PREFIX_PHONE_TO_WATCH)) {
        val raw = DataMapItem.fromDataItem(item).dataMap.getString("json")
        if (raw != null) handleIncomingPayloadString(raw)
        val uri = item.uri
        scope.launch(Dispatchers.IO) {
          try {
            Wearable.getDataClient(appContext).deleteDataItems(uri).await()
          } catch (_: Throwable) {}
        }
      }
    }
  }

  fun handleIncomingPayloadString(raw: String) {
    val json = try {
      JSONObject(raw)
    } catch (_: Throwable) {
      return
    }
    scope.launch {
      dispatchIncoming(json, raw)
    }
  }

  private fun scheduleRevocationPersistRetry(result: WearServerCredentialsStore.RevocationResult) {
    if (!result.accepted || result.persisted) return
    revocationPersistRetryJob?.cancel()
    revocationPersistRetryJob = scope.launch(Dispatchers.IO) {
      val delaysMs = longArrayOf(2_000L, 5_000L, 12_000L, 30_000L)
      for (waitMs in delaysMs) {
        delay(waitMs)
        if (
          WearServerCredentialsStore.persistPendingRevocationBarrier(
            context = appContext,
            minRevokedGeneration = result.revokedGeneration,
            expectedWriteId = result.targetWriteId
          )
        ) {
          return@launch
        }
      }
    }
  }

  private fun dispatchIncoming(json: JSONObject, raw: String) {
    val type = json.optString("type")
    when {
      type == "accountCleared" -> {
        val gen = json.optLong("generation", 0L).takeIf { it > 0L }
        val genBefore = checkInStore.currentAccountGeneration()
        val activeCtxGen = checkInStore.currentAcceptedContextGeneration()
        scope.launch(Dispatchers.IO) {
          val result = WearServerCredentialsStore.tryClearForRevocation(
            context = appContext,
            generation = gen,
            activeContextGeneration = activeCtxGen
          )
          if (result.accepted) {
            if (!result.persisted) scheduleRevocationPersistRetry(result)
            scope.launch {
              if (
                checkInStore.currentAccountGeneration() != genBefore ||
                checkInStore.currentAcceptedContextGeneration() > activeCtxGen
              ) {
                return@launch
              }
              val retiredGen = checkInStore.clearAccountState(
                newOwnerId = null,
                expectedCredentialWriteId = result.targetWriteId
              )
              demoStore.clear()
              clearQueuedWatchTransfers(retiredThroughGeneration = retiredGen)
            }
          }
        }
      }
      type == "serverCredentials" -> {
        val incomingOwner = json.optString("ownerId", "").trim()
        val isMtlsNotice = json.optBoolean("requiresClientCertificate", false)
        if (incomingOwner.isEmpty() && !isMtlsNotice) {
          val gen = json.optLong("generation", 0L).takeIf { it > 0L }
          val activeCtxGen = checkInStore.currentAcceptedContextGeneration()
          scope.launch(Dispatchers.IO) {
            val result = WearServerCredentialsStore.tryClearForRevocation(
              context = appContext,
              generation = gen,
              activeContextGeneration = activeCtxGen
            )
            if (result.accepted && !result.persisted) {
              scheduleRevocationPersistRetry(result)
            }
          }
          return
        }
        val genBefore = checkInStore.currentAccountGeneration()
        val currentActive = checkInStore.activeOwnerId()
        if (!currentActive.isNullOrEmpty() && incomingOwner.isNotEmpty() && currentActive != incomingOwner) return
        scope.launch(Dispatchers.IO) {
          if (checkInStore.currentAccountGeneration() != genBefore) return@launch
          val activeNow = checkInStore.activeOwnerId()
          if (!activeNow.isNullOrEmpty() && incomingOwner.isNotEmpty() && activeNow != incomingOwner) return@launch
          val outcome = WearServerCredentialsStore.saveWithWatermark(
            context = appContext,
            json = json,
            activeOwnerId = activeNow
          )
          if (checkInStore.currentAccountGeneration() != genBefore) {
            if (outcome is WearServerCredentialsStore.SaveResult.Saved) {
              WearServerCredentialsStore.clearIfWriteIdMatches(appContext, outcome.writeId)
            }
            return@launch
          }
          val incomingGen = json.optLong("generation", 0L)
          val incomingTransportRev = json.optLong("transportRevision", 0L)
          if (outcome is WearServerCredentialsStore.SaveResult.Duplicate && !isMtlsNotice && incomingOwner.isNotEmpty()) {
            scope.launch {
              sendLiveMessage(
                OutboundPayloads.credentialsAck(
                  generation = incomingGen,
                  transportRevision = incomingTransportRev,
                  ownerId = incomingOwner
                )
              )
            }
          }
          if (outcome is WearServerCredentialsStore.SaveResult.Saved) {
            scope.launch {
              if (checkInStore.currentAccountGeneration() != genBefore) {
                scope.launch(Dispatchers.IO) {
                  WearServerCredentialsStore.clearIfWriteIdMatches(appContext, outcome.writeId)
                }
                return@launch
              }
              val activeAfter = checkInStore.activeOwnerId()
              when {
                activeAfter == outcome.ownerId -> {
                  if (!isMtlsNotice) {
                    sendLiveMessage(
                      OutboundPayloads.credentialsAck(
                        generation = incomingGen,
                        transportRevision = incomingTransportRev,
                        ownerId = outcome.ownerId
                      )
                    )
                  }
                  checkInStore.resendQueued()
                  replayPendingWorkoutRecoveries()
                  workoutStore.retryPendingDirectTelemetry()
                  triggerDirectTelemetryDrain()
                  refreshLiveFromServerThrottled(force = true)
                }
                !activeAfter.isNullOrEmpty() && activeAfter != outcome.ownerId -> {
                  scope.launch(Dispatchers.IO) {
                    WearServerCredentialsStore.clearIfWriteIdMatches(appContext, outcome.writeId)
                  }
                }
                else -> {
                  // Newly paired watch before first context arrives: retain credentials until owner is confirmed.
                  if (!isMtlsNotice) {
                    sendLiveMessage(
                      OutboundPayloads.credentialsAck(
                        generation = incomingGen,
                        transportRevision = incomingTransportRev,
                        ownerId = outcome.ownerId
                      )
                    )
                  }
                }
              }
            }
          }
        }
      }
      type == "exerciseImage" -> {
        val key = json.optString("key")
        val index = json.optInt("index", -1)
        val dataBase64 = json.optString("dataBase64")
        if (key.isNotEmpty() && index in 0..ExerciseDemoFiles.MAX_INDEX && dataBase64.isNotEmpty()) {
          val keepKeys = workoutStore.activeDemoKeys()
          val gen = demoStore.currentGeneration()
          scope.launch(Dispatchers.IO) {
            demoStore.receiveBase64(key, index, dataBase64, keepKeys, expectedGeneration = gen)
          }
        }
      }
      type == "context" || json.has("today") || json.has("caloriesConsumed") || json.has("waterConsumedMl") -> {
        checkInStore.applyRemoteContextJson(json, rawJson = raw)
      }
      type == "ack" -> {
        val clientId = json.optString("clientId")
        val ok = if (json.has("ok")) json.optBoolean("ok", true) else json.optString("status") != "failed"
        val fastKnown = json.optBoolean("fastKnown", false)
        val settledFast = if (fastKnown) ContextPayloadMapper.parseFast(json.optJSONObject("fast")) else null
        if (clientId.isNotEmpty()) {
          checkInStore.acknowledge(
            clientId = clientId,
            ok = ok,
            fastKnown = fastKnown,
            settledFast = settledFast
          )
        } else {
          checkInStore.handleAck(if (ok) "saved" else "failed")
        }
      }
      type == "workoutStart" || type == "workoutPlanUpdate" -> {
        if (
          type == "workoutStart" &&
          !shouldAcceptIncomingWorkoutStart(
            payloadOwnerId = json.optStringOrNull("ownerId"),
            payloadAccountGen = json.optLong("accountGen", 0L),
            activeOwnerId = checkInStore.activeOwnerId(),
            currentAccountGen = checkInStore.currentAccountGeneration()
          )
        ) {
          val staleSessionId = json.optString("sessionId", "")
          if (staleSessionId.isNotEmpty()) {
            clearPendingWorkoutRecoveryBySession(staleSessionId)
          }
          return
        }
        val identity = if (type == "workoutStart") {
          listOf(json.optString("sessionId"), json.optString("armedAt"))
        } else {
          listOf(json.optString("sessionId"), json.optString("revision"))
        }
        if (identity.all { it.isNotEmpty() } &&
          !firstTime("$type:${identity.joinToString("|")}")) return
        val plan = ContextPayloadMapper.parseWorkoutPlan(json, allowEmpty = true) ?: return
        clearPendingWorkoutRecoveryBySession(plan.sessionId)
        workoutStore.startOrUpdatePlan(plan)
        requestNavigateTo(WatchPage.WORKOUT)
        bringAppToForeground()
      }
      type == "workoutStop" -> {
        val sessionId = json.optString("sessionId")
        val identity = listOf(sessionId, json.optString("stoppedAt"))
        if (identity.all { it.isNotEmpty() } &&
          !firstTime("workoutStop:${identity.joinToString("|")}")) return
        clearPendingWorkoutRecoveryBySession(sessionId)
        val discarded = json.optBoolean("discarded", false)
        workoutStore.handleRemoteWorkoutStop(sessionId = sessionId, discarded = discarded)
      }
      type == "setTargetsUpdate" || type == "setTargets" -> {
        val update = ContextPayloadMapper.parseSetTargets(json) ?: return
        workoutStore.applySetTargetsUpdate(update)
      }
      type == "intervalTiming" -> {
        val timing = ContextPayloadMapper.parseIntervalTiming(json) ?: return
        workoutStore.applyIntervalTiming(timing)
      }
      type == "telemetryOwnership" || type == "telemetryOwner" -> {
        val owner = json.optString("owner", "watch")
        telemetryOwner = owner
      }
      type == "recordingState" -> {
        val state = ContextPayloadMapper.parseRecordingState(json) ?: return
        recordingStore.applyRemoteState(state)
        if (recordingStore.isActive) {
          requestNavigateTo(WatchPage.WORKOUT)
        }
      }
      type == "watchRunStart" || type == "runStart" -> {
        val requestId = json.optString("requestId")
        if (requestId.isNotEmpty() && !firstTime("runStart:$requestId")) return
        val req = ContextPayloadMapper.parseRunStartRequest(json) ?: return
        runStore.startRun(req)
        requestNavigateTo(WatchPage.WORKOUT)
        bringAppToForeground()
      }
      type == "watchRunControl" || type == "runControl" -> {
        val action = json.optString("action").ifEmpty { json.optString("control") }
        val controlId = json.optString("controlId").takeIf { it.isNotEmpty() }
        if (controlId != null && !firstTime("runControl:$controlId")) return
        if (action.isNotEmpty()) {
          runStore.handleRemoteControl(action, json)
        }
      }
      type == "runCueAck" -> {
        val id = json.optString("id")
        if (id.isNotEmpty()) {
          runStore.acknowledgeCue(id)
        }
      }
      type == "complicationConfig" -> {
        customComplicationStore.applyConfigJson(json)
      }
    }
  }

  private fun bringAppToForeground() {
    try {
      val intent = Intent(appContext, MainActivity::class.java).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      }
      appContext.startActivity(intent)
    } catch (_: Throwable) {}
  }

  override fun sendWeightCheckIn(payload: JSONObject, onResult: (Boolean) -> Unit) {
    val key = payload.optString("clientId").ifEmpty { UUID.randomUUID().toString() }
    enqueueOutboundSend(payload, "checkIn", key, onResult)
  }

  private fun loadPendingWorkoutRecoveries(): List<PendingWorkoutRecovery> = synchronized(workoutRecoveryLock) {
    deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
  }

  private fun persistWorkoutRecoveryIfGenCurrent(recovery: PendingWorkoutRecovery): Boolean = synchronized(workoutRecoveryLock) {
    if (checkInStore.currentAccountGeneration() != recovery.accountGen) return false
    val current = deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
    val updated = recordWorkoutRecovery(current, recovery)
    val serialized = serializeWorkoutRecoveries(updated)
    val committed = workoutRecoveryPrefs.edit()
      .putString(KEY_PENDING_WORKOUT_RECOVERIES, serialized)
      .commit() || workoutRecoveryPrefs.edit()
      .putString(KEY_PENDING_WORKOUT_RECOVERIES, serialized)
      .commit()
    if (!committed) {
      // Restore prior persisted state in memory if disk commit failed.
      val rollbackEd = workoutRecoveryPrefs.edit()
      if (current.isEmpty()) rollbackEd.remove(KEY_PENDING_WORKOUT_RECOVERIES)
      else rollbackEd.putString(KEY_PENDING_WORKOUT_RECOVERIES, serializeWorkoutRecoveries(current))
      rollbackEd.apply()
    }
    committed
  }

  private fun updateWorkoutRecoveryIfPresent(
    sessionId: String,
    accountGen: Long,
    transform: (PendingWorkoutRecovery) -> PendingWorkoutRecovery
  ): WorkoutRecoveryUpdateResult = synchronized(workoutRecoveryLock) {
    if (checkInStore.currentAccountGeneration() != accountGen) {
      return@synchronized WorkoutRecoveryUpdateResult.NOT_FOUND
    }
    val current = deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
    val updated = updateExistingWorkoutRecovery(current, sessionId, accountGen, transform)
      ?: return@synchronized WorkoutRecoveryUpdateResult.NOT_FOUND
    val committed = workoutRecoveryPrefs.edit()
      .putString(KEY_PENDING_WORKOUT_RECOVERIES, serializeWorkoutRecoveries(updated))
      .commit()
    if (committed) {
      WorkoutRecoveryUpdateResult.UPDATED
    } else {
      val rollbackEd = workoutRecoveryPrefs.edit()
      if (current.isEmpty()) rollbackEd.remove(KEY_PENDING_WORKOUT_RECOVERIES)
      else rollbackEd.putString(KEY_PENDING_WORKOUT_RECOVERIES, serializeWorkoutRecoveries(current))
      rollbackEd.apply()
      WorkoutRecoveryUpdateResult.COMMIT_FAILED
    }
  }

  private fun pruneRetiredWorkoutRecoveriesLocked(retiredThroughGeneration: Long) = synchronized(workoutRecoveryLock) {
    val current = deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
    val pruned = pruneRetiredWorkoutRecoveries(current, retiredThroughGeneration)
    if (pruned.size != current.size) {
      val ed = workoutRecoveryPrefs.edit()
      if (pruned.isEmpty()) {
        ed.remove(KEY_PENDING_WORKOUT_RECOVERIES)
      } else {
        ed.putString(KEY_PENDING_WORKOUT_RECOVERIES, serializeWorkoutRecoveries(pruned))
      }
      ed.commit()
    }
  }

  private fun clearPendingWorkoutRecoveryBySession(sessionId: String) {
    if (sessionId.isBlank()) return
    val removed = synchronized(workoutRecoveryLock) {
      val current = deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
      val matching = current.filter { it.sessionId == sessionId }
      val updated = removeWorkoutRecoveryBySession(current, sessionId)
      if (updated.size != current.size) {
        val ed = workoutRecoveryPrefs.edit()
        if (updated.isEmpty()) ed.remove(KEY_PENDING_WORKOUT_RECOVERIES)
        else ed.putString(KEY_PENDING_WORKOUT_RECOVERIES, serializeWorkoutRecoveries(updated))
        ed.commit()
      }
      matching
    }
    if (removed.isNotEmpty()) {
      scope.launch(Dispatchers.IO) {
        for (rec in removed) {
          deleteQueuedDataItem("workoutStartRequested", "${rec.accountGen}_${rec.sessionId}")
        }
      }
    }
  }

  private fun isWorkoutRecoveryPresentLocked(sessionId: String, accountGen: Long): Boolean =
    synchronized(workoutRecoveryLock) {
      if (checkInStore.currentAccountGeneration() != accountGen) return@synchronized false
      val current = deserializeWorkoutRecoveries(workoutRecoveryPrefs.getString(KEY_PENDING_WORKOUT_RECOVERIES, null))
      isWorkoutRecoveryPresent(current, sessionId, accountGen)
    }

  private suspend fun enqueueWorkoutRecoveryDataItemIfPresent(
    sessionId: String,
    accountGen: Long,
    payload: JSONObject
  ): Boolean {
    val key = "${accountGen}_${sessionId}"
    val stillPresent = isWorkoutRecoveryPresentLocked(sessionId, accountGen)
    if (!shouldEnqueueWorkoutRecoveryFallback(stillPresent, checkInStore.currentAccountGeneration() == accountGen)) {
      return false
    }
    val queued = enqueueDataItem("workoutStartRequested", key, payload, accountGen)
    if (!queued) return false
    val updateResult = updateWorkoutRecoveryIfPresent(sessionId, accountGen) { it.copy(deliveredToPhone = true) }
    if (shouldCleanupWorkoutRecoveryDataItem(queued = true, updateResult = updateResult)) {
      deleteQueuedDataItem("workoutStartRequested", key)
      return false
    }
    return true
  }

  private fun replayPendingWorkoutRecoveries() {
    val currentGen = checkInStore.currentAccountGeneration()
    val ownerId = checkInStore.activeOwnerId()?.takeIf { it.isNotEmpty() } ?: return
    val replayable = replayableWorkoutRecoveries(loadPendingWorkoutRecoveries(), ownerId, currentGen)
    if (replayable.isEmpty()) return
    scope.launch(Dispatchers.IO) {
      for (rec in replayable) {
        if (!isWorkoutRecoveryPresentLocked(rec.sessionId, rec.accountGen) || checkInStore.activeOwnerId() != rec.ownerId) {
          continue
        }
        val recoveryPayload = buildUnconfirmedWorkoutRecoveryPayload(
          OutboundPayloads.workoutStartRequest(rec.presetId, rec.ownerId),
          rec.sessionId,
          rec.accountGen
        )
        val live = sendLiveMessage(recoveryPayload)
        if (!live && !rec.deliveredToPhone) {
          enqueueWorkoutRecoveryDataItemIfPresent(rec.sessionId, rec.accountGen, recoveryPayload)
        }
      }
    }
  }

  override fun sendWorkoutStartRequest(payload: JSONObject, onResult: (Boolean) -> Unit) {
    val startGen = checkInStore.currentAccountGeneration()
    val serverId = payload.optString("serverId", "").ifEmpty { checkInStore.activeOwnerId() ?: "" }
    scope.launch(Dispatchers.IO) {
      if (checkInStore.currentAccountGeneration() != startGen) {
        onResult(false)
        return@launch
      }
      val presetId = payload.optString("presetId", "")
      val existingRecovery = matchingWorkoutRecovery(
        existing = loadPendingWorkoutRecoveries(),
        ownerId = serverId,
        presetId = presetId,
        currentGen = startGen
      )
      val hadExistingRecovery = existingRecovery != null
      val isStartStillActive: () -> Boolean = {
        checkInStore.currentAccountGeneration() == startGen &&
          checkInStore.activeOwnerId() == serverId
      }
      val canAttemptDirect = presetId.isNotEmpty() && serverId.isNotEmpty() && isStartStillActive()
      val candidateSessionId = resolveWorkoutStartSessionId(existingRecovery) { UUID.randomUUID().toString() }
      var prePersistedNewRecovery = false
      if (canAttemptDirect && !hadExistingRecovery) {
        val preRecord = PendingWorkoutRecovery(
          ownerId = serverId,
          presetId = presetId,
          sessionId = candidateSessionId,
          accountGen = startGen,
          deliveredToPhone = false
        )
        if (!persistWorkoutRecoveryIfGenCurrent(preRecord)) {
          onResult(false)
          return@launch
        }
        prePersistedNewRecovery = true
      }

      var directOutcome: PresetWorkoutDirectResult = if (canAttemptDirect) {
        WearDirectApiClient.startPresetWorkoutDirect(
          context = appContext,
          ownerId = serverId,
          presetIdStr = presetId,
          preMintedSessionId = candidateSessionId,
          isAccountActive = isStartStillActive
        )
      } else {
        PresetWorkoutDirectResult.FailedBeforeCreate
      }

      if (
        directOutcome is PresetWorkoutDirectResult.UnconfirmedCreate &&
        isStartStillActive()
      ) {
        val retryOutcome = WearDirectApiClient.startPresetWorkoutDirect(
          context = appContext,
          ownerId = serverId,
          presetIdStr = presetId,
          preMintedSessionId = directOutcome.sessionId,
          isAccountActive = isStartStillActive
        )
        directOutcome = resolvePresetWorkoutRetryOutcome(
          initial = directOutcome,
          retry = retryOutcome
        )
      }

      when (val resolved = directOutcome) {
        is PresetWorkoutDirectResult.Started -> {
          if (
            checkInStore.currentAccountGeneration() != startGen ||
            checkInStore.activeOwnerId() != serverId
          ) {
            onResult(false)
            return@launch
          }
          scope.launch {
            if (
              shouldClearWorkoutRecoveryAfterPlanStore(
                startGen = startGen,
                currentGen = checkInStore.currentAccountGeneration(),
                expectedOwnerId = serverId,
                activeOwnerId = checkInStore.activeOwnerId()
              )
            ) {
              workoutStore.startOrUpdatePlan(resolved.plan)
              clearPendingWorkoutRecoveryBySession(candidateSessionId)
              if (resolved.plan.sessionId != candidateSessionId) {
                clearPendingWorkoutRecoveryBySession(resolved.plan.sessionId)
              }
              requestNavigateTo(WatchPage.WORKOUT)
              bringAppToForeground()
              onResult(true)
            } else {
              onResult(false)
            }
          }
          val syncNotice = buildDirectSyncNotice(
            domain = "workout",
            ownerId = serverId,
            entryDate = CheckInDate.today(),
            clientId = "",
            sessionId = resolved.plan.sessionId
          )
          val sentLive = sendLiveMessage(syncNotice)
          if (!sentLive && checkInStore.currentAccountGeneration() == startGen) {
            enqueueDataItem(
              type = "watchDirectSynced",
              key = buildDirectSyncNoticeDataItemKey(startGen, "workout", resolved.plan.sessionId),
              payload = syncNotice,
              accountGen = startGen
            )
          }
        }
        is PresetWorkoutDirectResult.UnconfirmedCreate -> {
          if (checkInStore.currentAccountGeneration() != startGen) {
            onResult(false)
            return@launch
          }
          if (resolved.sessionId != candidateSessionId || !prePersistedNewRecovery && !hadExistingRecovery) {
            val recoveryRecord = PendingWorkoutRecovery(
              ownerId = serverId,
              presetId = presetId,
              sessionId = resolved.sessionId,
              accountGen = startGen,
              deliveredToPhone = false
            )
            if (!persistWorkoutRecoveryIfGenCurrent(recoveryRecord)) {
              onResult(false)
              return@launch
            }
          }
          val fallbackPayload = buildUnconfirmedWorkoutRecoveryPayload(payload, resolved.sessionId, startGen)
          val live = sendLiveMessage(fallbackPayload)
          if (!live) {
            enqueueWorkoutRecoveryDataItemIfPresent(resolved.sessionId, startGen, fallbackPayload)
          }
          onResult(live)
        }
        PresetWorkoutDirectResult.FailedBeforeCreate -> {
          if (prePersistedNewRecovery && shouldClearRecoveryAfterFailedBeforeCreate(hadExistingRecovery = hadExistingRecovery)) {
            clearPendingWorkoutRecoveryBySession(candidateSessionId)
          }
          if (checkInStore.currentAccountGeneration() != startGen) {
            onResult(false)
            return@launch
          }
          val fallbackPayload = if (existingRecovery != null) {
            buildUnconfirmedWorkoutRecoveryPayload(payload, existingRecovery.sessionId, startGen)
          } else {
            JSONObject(payload.toString()).put("accountGen", startGen)
          }
          val live = sendLiveMessage(fallbackPayload)
          if (!live && existingRecovery != null) {
            enqueueWorkoutRecoveryDataItemIfPresent(existingRecovery.sessionId, startGen, fallbackPayload)
          }
          onResult(live)
        }
      }
    }
  }

  override fun sendMessageOrQueue(payload: JSONObject, queueType: String) {
    val key = payload.optString("clientId").ifEmpty { UUID.randomUUID().toString() }
    enqueueOutboundSend(payload, queueType, key)
  }

  override fun sendLiveOnly(payload: JSONObject) {
    scope.launch(Dispatchers.IO) {
      sendLiveMessage(payload)
    }
  }

  override fun sendWatchRunFinished(result: WatchRunResult) {
    val payload = OutboundPayloads.runFinished(result)
    enqueueOutboundSend(payload, "runFinished", result.clientId)
  }

  override fun sendHeartRateBatch(batch: HeartRateBatch) {
    if (telemetryOwner == "phone") return
    val payload = OutboundPayloads.heartRateBatch(batch)
    enqueueOutboundSend(payload, "heartRateBatch", batch.clientId)
  }

  private fun loadPendingDirectTelemetryKeyLocked(key: String): List<PendingDirectTelemetryOp> =
    deserializeDirectTelemetryOps(directTelemetryPrefs.getString(key, null))

  private fun savePendingDirectTelemetryKeyLocked(
    key: String,
    ops: List<PendingDirectTelemetryOp>
  ): Boolean {
    val previousRaw = directTelemetryPrefs.getString(key, null)
    val serialized = if (ops.isEmpty()) null else serializeDirectTelemetryOps(ops)
    val commitOnce: () -> Boolean = {
      val ed = directTelemetryPrefs.edit()
      if (serialized == null) ed.remove(key)
      else ed.putString(key, serialized)
      ed.commit()
    }
    val committed = commitOnce() || commitOnce()
    if (!committed) {
      val rollbackEd = directTelemetryPrefs.edit()
      if (previousRaw == null) rollbackEd.remove(key)
      else rollbackEd.putString(key, previousRaw)
      rollbackEd.apply()
    }
    return committed
  }

  private fun loadPendingDirectTelemetryOpsLocked(): List<PendingDirectTelemetryOp> =
    loadPendingDirectTelemetryKeyLocked(KEY_PENDING_DIRECT_TELEMETRY)

  private fun savePendingDirectTelemetryOpsLocked(ops: List<PendingDirectTelemetryOp>): Boolean =
    savePendingDirectTelemetryKeyLocked(KEY_PENDING_DIRECT_TELEMETRY, ops)

  private fun loadPendingDirectTelemetrySpillLocked(): List<PendingDirectTelemetryOp> =
    loadPendingDirectTelemetryKeyLocked(KEY_PENDING_DIRECT_TELEMETRY_SPILL)

  private fun savePendingDirectTelemetrySpillLocked(ops: List<PendingDirectTelemetryOp>): Boolean =
    savePendingDirectTelemetryKeyLocked(KEY_PENDING_DIRECT_TELEMETRY_SPILL, ops)

  private fun loadSettledDirectTelemetrySpillIdsLocked(): Set<String> {
    val raw = directTelemetryPrefs.getString(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS, null)
      ?: return emptySet()
    return try {
      val arr = JSONArray(raw)
      val out = LinkedHashSet<String>(arr.length())
      for (i in 0 until arr.length()) {
        val id = arr.optString(i, "").trim()
        if (id.isNotEmpty()) out.add(id)
      }
      out
    } catch (_: Throwable) {
      emptySet()
    }
  }

  private fun saveSettledDirectTelemetrySpillIdsLocked(ids: Set<String>): Boolean {
    val previousRaw = directTelemetryPrefs.getString(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS, null)
    val serialized = if (ids.isEmpty()) {
      null
    } else {
      JSONArray().apply { for (id in ids) put(id) }.toString()
    }
    val commitOnce: () -> Boolean = {
      val ed = directTelemetryPrefs.edit()
      if (serialized == null) ed.remove(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS)
      else ed.putString(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS, serialized)
      ed.commit()
    }
    val committed = commitOnce() || commitOnce()
    if (!committed) {
      val rollbackEd = directTelemetryPrefs.edit()
      if (previousRaw == null) rollbackEd.remove(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS)
      else rollbackEd.putString(KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS, previousRaw)
      rollbackEd.apply()
    }
    return committed
  }

  private fun loadAcceptedDirectTelemetryReceiptsLocked(): Map<String, AcceptedTelemetryReceipt> {
    val raw = directTelemetryPrefs.getString(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS, null)
      ?: return emptyMap()
    return try {
      val arr = JSONArray(raw)
      val out = LinkedHashMap<String, AcceptedTelemetryReceipt>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val opId = obj.optString("opId", "").trim()
        if (opId.isEmpty()) continue
        val gen = obj.optLong("accountGen", 0L)
        val ownerId = obj.optString("ownerId", "").trim()
        out[opId] = AcceptedTelemetryReceipt(accountGen = gen, ownerId = ownerId)
      }
      out
    } catch (_: Throwable) {
      emptyMap()
    }
  }

  private fun saveAcceptedDirectTelemetryReceiptsLocked(
    receipts: Map<String, AcceptedTelemetryReceipt>
  ): Boolean {
    val previousRaw = directTelemetryPrefs.getString(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS, null)
    val serialized = if (receipts.isEmpty()) {
      null
    } else {
      JSONArray().apply {
        for ((opId, receipt) in receipts) {
          put(
            JSONObject()
              .put("opId", opId)
              .put("accountGen", receipt.accountGen)
              .put("ownerId", receipt.ownerId)
          )
        }
      }.toString()
    }
    val commitOnce: () -> Boolean = {
      val ed = directTelemetryPrefs.edit()
      if (serialized == null) ed.remove(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS)
      else ed.putString(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS, serialized)
      ed.commit()
    }
    val committed = commitOnce() || commitOnce()
    if (!committed) {
      val rollbackEd = directTelemetryPrefs.edit()
      if (previousRaw == null) rollbackEd.remove(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS)
      else rollbackEd.putString(KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS, previousRaw)
      rollbackEd.apply()
    }
    return committed
  }

  private fun pruneRetiredDirectTelemetryOpsLocked(retiredThroughGeneration: Long) {
    var shouldTriggerDrain = false
    synchronized(directTelemetryLock) {
      val (removedAny, queueEmptyAfter) = directTelemetryStore.pruneRetired(
        retiredThroughGeneration = retiredThroughGeneration,
        nowMs = System.currentTimeMillis()
      )
      if (queueEmptyAfter) {
        directTelemetryRetryJob?.cancel()
        directTelemetryRetryJob = null
      } else if (removedAny || directTelemetryStore.hasPendingSettledRemovals()) {
        shouldTriggerDrain = true
      }
    }
    if (shouldTriggerDrain) {
      triggerDirectTelemetryDrain()
    }
  }

  private fun triggerDirectTelemetryDrain() {
    directTelemetrySignal.trySend(Unit)
  }

  private fun scheduleDirectTelemetryRetryAt(targetEpochMs: Long) {
    val waitMs = (targetEpochMs - System.currentTimeMillis()).coerceAtLeast(1_000L)
    synchronized(directTelemetryLock) {
      directTelemetryRetryJob?.cancel()
      directTelemetryRetryJob = scope.launch(Dispatchers.IO) {
        delay(waitMs)
        triggerDirectTelemetryDrain()
      }
    }
  }

  /**
   * Durably writes every chunk of [op] into Wear DataClient before returning `true`,
   * reusing deterministic URI-safe chunk IDs (`${op.opId}_chunk_0`, ...) and preserving
   * [op.ownerId] and chunk metadata so partial failures can safely retry without
   * dropping or duplicating calories.
   */
  private suspend fun handoffDirectTelemetryOpToPhoneBridge(op: PendingDirectTelemetryOp): Boolean {
    if (
      checkInStore.currentAccountGeneration() != op.accountGen ||
      checkInStore.activeOwnerId() != op.ownerId
    ) {
      return true
    }
    val chunks = chunkBatchForPhoneBridge(
      op.batch.copy(
        clientId = op.opId,
        allowDetachedSync = true,
        ownerId = op.ownerId
      )
    )
    for (chunk in chunks) {
      if (
        checkInStore.currentAccountGeneration() != op.accountGen ||
        checkInStore.activeOwnerId() != op.ownerId
      ) {
        return true
      }
      val payload = OutboundPayloads.heartRateBatch(chunk)
      val durable = enqueueDataItem(
        type = "heartRateBatch",
        key = chunk.clientId,
        payload = payload,
        accountGen = op.accountGen
      )
      if (!durable) {
        return false
      }
      // Best-effort live push after durable DataItem write for instant delivery when connected.
      sendLiveMessage(payload)
    }
    return true
  }

  private suspend fun drainPendingDirectTelemetryOps() {
    var anyApplied = false
    while (true) {
      val nowMs = System.currentTimeMillis()
      var selection = DirectTelemetrySelection(nextReady = null, nextRetryAtMs = null)
      var snapshotChanged = false
      synchronized(directTelemetryLock) {
        val genBefore = checkInStore.currentAccountGeneration()
        val activeOwner = checkInStore.activeOwnerId()?.trim()
        val genAfter = checkInStore.currentAccountGeneration()
        if (genBefore != genAfter) {
          snapshotChanged = true
          return@synchronized
        }
        selection = directTelemetryStore.selectNextReadyAndClaim(
          currentGen = genBefore,
          activeOwner = activeOwner,
          nowMs = nowMs
        )
      }
      if (snapshotChanged) {
        yield()
        continue
      }

      val op = selection.nextReady
      if (op == null) {
        if (selection.nextRetryAtMs != null) {
          scheduleDirectTelemetryRetryAt(selection.nextRetryAtMs)
        }
        break
      }

      var shouldBreak = false
      try {
        if (op.pendingPhoneHandoff) {
          val pinnedDurably = synchronized(directTelemetryLock) {
            directTelemetryStore.ensureDurablePhoneHandoffPin(op.opId, System.currentTimeMillis())
          }
          if (!pinnedDurably) {
            val retryAt = System.currentTimeMillis() + PHONE_HANDOFF_RETRY_DELAY_MS
            synchronized(directTelemetryLock) {
              directTelemetryStore.updateOp(op.opId) { existing ->
                existing.copy(pendingPhoneHandoff = true, nextAttemptAtMs = retryAt)
              }
            }
            continue
          }
          val handedOff = handoffDirectTelemetryOpToPhoneBridge(op)
          if (handedOff) {
            synchronized(directTelemetryLock) {
              directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
            }
          } else {
            val retryAt = System.currentTimeMillis() + PHONE_HANDOFF_RETRY_DELAY_MS
            synchronized(directTelemetryLock) {
              directTelemetryStore.updateOp(op.opId) { existing ->
                existing.copy(pendingPhoneHandoff = true, nextAttemptAtMs = retryAt)
              }
            }
          }
          continue
        }

        val outcome = WearDirectApiClient.executeWatchTelemetry(
          context = appContext,
          batch = op.batch,
          ownerId = op.ownerId,
          isAccountActive = {
            checkInStore.currentAccountGeneration() == op.accountGen &&
              checkInStore.activeOwnerId() == op.ownerId
          }
        )

        when (outcome) {
          DirectWatchTelemetryOutcome.Applied -> {
            synchronized(directTelemetryLock) {
              directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
            }
            anyApplied = true
            if (
              checkInStore.currentAccountGeneration() == op.accountGen &&
              checkInStore.activeOwnerId() == op.ownerId
            ) {
              val syncNotice = buildDirectSyncNotice(
                domain = "workout",
                ownerId = op.ownerId,
                entryDate = null,
                clientId = op.opId
              )
              val sentLive = sendLiveMessage(syncNotice)
              if (!sentLive && checkInStore.currentAccountGeneration() == op.accountGen) {
                enqueueDataItem(
                  type = "watchDirectSynced",
                  key = "${op.accountGen}_workout_${op.opId}",
                  payload = syncNotice,
                  accountGen = op.accountGen
                )
              }
            }
          }
          is DirectWatchTelemetryOutcome.Rejected -> {
            synchronized(directTelemetryLock) {
              directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
            }
          }
          DirectWatchTelemetryOutcome.FallbackToPhone -> {
            val fallbackAction = resolveDirectTelemetryFallbackAction(
              attempts = op.attempts,
              hasConnectedPhoneNode = hasConnectedPhoneNode(),
              alreadyPinnedToPhone = op.pendingPhoneHandoff
            )
            when (fallbackAction) {
              is DirectTelemetryRetryAction.RetryDirectHttp -> {
                val retryAt = System.currentTimeMillis() + fallbackAction.delayMs
                synchronized(directTelemetryLock) {
                  directTelemetryStore.updateOp(op.opId) { existing ->
                    existing.copy(attempts = existing.attempts + 1, nextAttemptAtMs = retryAt)
                  }
                }
              }
              DirectTelemetryRetryAction.HandoffToPhone -> {
                // Confirm durable `pendingPhoneHandoff = true` BEFORE publishing chunk 0 so any
                // partial chunk handoff or crash mid-publish finishes on the phone route rather
                // than switching back to direct HTTP and stranding earlier chunks on the phone.
                val pinnedOp = op.copy(pendingPhoneHandoff = true)
                val pinnedDurably = synchronized(directTelemetryLock) {
                  directTelemetryStore.ensureDurablePhoneHandoffPin(op.opId, System.currentTimeMillis())
                }
                val handedOff = if (pinnedDurably) {
                  handoffDirectTelemetryOpToPhoneBridge(pinnedOp)
                } else {
                  false
                }
                if (handedOff) {
                  synchronized(directTelemetryLock) {
                    directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
                  }
                } else {
                  val retryAt = System.currentTimeMillis() + PHONE_HANDOFF_RETRY_DELAY_MS
                  synchronized(directTelemetryLock) {
                    directTelemetryStore.updateOp(op.opId) { existing ->
                      existing.copy(
                        pendingPhoneHandoff = pinnedDurably || op.pendingPhoneHandoff,
                        nextAttemptAtMs = retryAt
                      )
                    }
                  }
                }
              }
            }
          }
          DirectWatchTelemetryOutcome.TransientRetry -> {
            val steppedBackoffMs = directTelemetryBackoffDelayMs(op.attempts)
            val retryAction = if (steppedBackoffMs != null) {
              DirectTelemetryRetryAction.RetryDirectHttp(steppedBackoffMs)
            } else {
              resolveDirectTelemetryTransientRetry(
                attempts = op.attempts,
                hasConnectedPhoneNode = hasConnectedPhoneNode(),
                alreadyPinnedToPhone = op.pendingPhoneHandoff
              )
            }
            when (retryAction) {
              is DirectTelemetryRetryAction.RetryDirectHttp -> {
                val retryAt = System.currentTimeMillis() + retryAction.delayMs
                synchronized(directTelemetryLock) {
                  directTelemetryStore.updateOp(op.opId) { existing ->
                    existing.copy(attempts = existing.attempts + 1, nextAttemptAtMs = retryAt)
                  }
                }
              }
              DirectTelemetryRetryAction.HandoffToPhone -> {
                val pinnedOp = op.copy(pendingPhoneHandoff = true)
                val pinnedDurably = synchronized(directTelemetryLock) {
                  directTelemetryStore.ensureDurablePhoneHandoffPin(op.opId, System.currentTimeMillis())
                }
                val handedOff = if (pinnedDurably) {
                  handoffDirectTelemetryOpToPhoneBridge(pinnedOp)
                } else {
                  false
                }
                if (handedOff) {
                  synchronized(directTelemetryLock) {
                    directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
                  }
                } else {
                  val retryAt = System.currentTimeMillis() + PHONE_HANDOFF_RETRY_DELAY_MS
                  synchronized(directTelemetryLock) {
                    directTelemetryStore.updateOp(op.opId) { existing ->
                      existing.copy(
                        pendingPhoneHandoff = pinnedDurably || op.pendingPhoneHandoff,
                        nextAttemptAtMs = retryAt
                      )
                    }
                  }
                }
              }
            }
          }
          DirectWatchTelemetryOutcome.Aborted -> {
            synchronized(directTelemetryLock) {
              directTelemetryStore.removeOp(op.opId, System.currentTimeMillis())
            }
            shouldBreak = true
          }
        }
      } finally {
        synchronized(directTelemetryLock) {
          directTelemetryStore.releaseClaim(op.opId)
        }
      }
      if (shouldBreak) break
    }
    if (anyApplied) {
      refreshLiveFromServerThrottled(force = true)
    }
  }

  override fun sendDirectWatchTelemetry(batches: List<HeartRateBatch>) {
    if (batches.isEmpty()) return
    val capturedGen = checkInStore.currentAccountGeneration()
    val capturedOwner = checkInStore.activeOwnerId()?.trim().orEmpty()
    if (capturedOwner.isEmpty()) return
    scope.launch(Dispatchers.IO) {
      submitDirectWatchTelemetry(
        batches = batches,
        expectedOwnerId = capturedOwner,
        expectedAccountGen = capturedGen
      )
    }
  }

  override suspend fun submitDirectWatchTelemetry(
    batches: List<HeartRateBatch>,
    expectedOwnerId: String?,
    expectedAccountGen: Long?
  ): Set<String> =
    withContext(Dispatchers.IO) {
      if (batches.isEmpty()) return@withContext emptySet()
      val currentGen = expectedAccountGen ?: checkInStore.currentAccountGeneration()
      val targetOwnerId = (expectedOwnerId ?: checkInStore.activeOwnerId())?.trim().orEmpty()
      if (targetOwnerId.isEmpty()) return@withContext emptySet()
      val permanentlyInvalidIds = LinkedHashSet<String>()
      val additions = batches.mapNotNull { batch ->
        // Never overwrite a batch's captured owner with a different active account.
        val batchOwner = batch.ownerId?.trim().orEmpty()
        if (batchOwner.isNotEmpty() && batchOwner != targetOwnerId) {
          return@mapNotNull null
        }
        val opId = batch.clientId.ifBlank { UUID.randomUUID().toString() }
        val sessionId = batch.sessionId.trim()
        if (sessionId.isEmpty()) {
          if (batch.clientId.isNotBlank()) permanentlyInvalidIds.add(batch.clientId)
          return@mapNotNull null
        }
        val entryId = batch.exerciseEntryId.trim()
        if (!WatchTelemetryPayloadBuilder.isValidUuid(entryId)) {
          if (batch.clientId.isNotBlank()) permanentlyInvalidIds.add(batch.clientId)
          return@mapNotNull null
        }
        val validBody = WatchTelemetryPayloadBuilder.buildRequestBody(
          samples = batch.samples,
          activeEnergyKcal = batch.activeEnergyKcal,
          durationMinutes = batch.durationMinutes
        )
        if (validBody == null || validBody.length() == 0) {
          if (batch.clientId.isNotBlank()) permanentlyInvalidIds.add(batch.clientId)
          return@mapNotNull null
        }
        PendingDirectTelemetryOp(
          opId = opId,
          ownerId = targetOwnerId,
          accountGen = currentGen,
          attempts = 0,
          nextAttemptAtMs = 0L,
          pendingPhoneHandoff = false,
          batch = batch.copy(
            clientId = opId,
            sessionId = sessionId,
            exerciseEntryId = entryId,
            allowDetachedSync = true,
            ownerId = targetOwnerId
          )
        )
      }
      if (additions.isNotEmpty() && permanentlyInvalidIds.isNotEmpty()) {
        permanentlyInvalidIds.removeAll(additions.mapTo(HashSet()) { it.opId })
      }

      // Phase 0 (IO thread): verify captured `(currentGen, targetOwnerId)` under lock before
      // persisting or acknowledging any batch (including `permanentlyInvalidIds`), and durably
      // persist every accepted batch into primary slots and/or the spill store BEFORE async
      // overflow handoff runs. Failed additions remain solely with the producer for retry.
      val intakeResult: DirectTelemetryIntakeResult = synchronized(directTelemetryLock) {
        if (
          checkInStore.currentAccountGeneration() != currentGen ||
          checkInStore.activeOwnerId()?.trim() != targetOwnerId
        ) {
          return@withContext emptySet()
        }
        if (additions.isEmpty()) {
          return@withContext permanentlyInvalidIds
        }
        directTelemetryStore.intakeAdditions(additions, System.currentTimeMillis())
      }

      if (intakeResult.acceptedOpIds.isNotEmpty()) {
        scope.launch(Dispatchers.IO) {
          // Phase 1: Only evict primary overflow to the phone bridge when a connected phone node
          // can actually take over. On standalone watches with no phone route, keep primary ops
          // eligible for direct HTTP retries; new batches are already durable in the spill store
          // and auto-promote as direct HTTP uploads succeed.
          if (hasConnectedPhoneNode()) {
            val excludeIds = additions.map { it.opId }.toSet()
            val claimedOverflow: List<PendingDirectTelemetryOp> = synchronized(directTelemetryLock) {
              if (
                checkInStore.currentAccountGeneration() != currentGen ||
                checkInStore.activeOwnerId()?.trim() != targetOwnerId
              ) {
                return@launch
              }
              directTelemetryStore.claimCurrentOverflowForSpill(
                currentGen = currentGen,
                activeOwner = targetOwnerId,
                excludeIds = excludeIds,
                nowMs = System.currentTimeMillis()
              )
            }
            if (claimedOverflow.isNotEmpty()) {
              val claimedOverflowIds = claimedOverflow.map { it.opId }
              try {
                for (evictedOp in claimedOverflow) {
                  val pinnedEvicted = evictedOp.copy(pendingPhoneHandoff = true)
                  val pinnedDurably = synchronized(directTelemetryLock) {
                    directTelemetryStore.ensureDurablePhoneHandoffPin(
                      evictedOp.opId,
                      System.currentTimeMillis()
                    )
                  }
                  if (pinnedDurably && handoffDirectTelemetryOpToPhoneBridge(pinnedEvicted)) {
                    synchronized(directTelemetryLock) {
                      directTelemetryStore.removeOp(evictedOp.opId, System.currentTimeMillis())
                    }
                  } else {
                    val retryAt = System.currentTimeMillis() + PHONE_HANDOFF_RETRY_DELAY_MS
                    synchronized(directTelemetryLock) {
                      directTelemetryStore.updateOp(evictedOp.opId) { existing ->
                        existing.copy(
                          pendingPhoneHandoff = pinnedDurably || evictedOp.pendingPhoneHandoff,
                          nextAttemptAtMs = retryAt
                        )
                      }
                    }
                  }
                }
              } finally {
                synchronized(directTelemetryLock) {
                  directTelemetryStore.releaseClaims(claimedOverflowIds)
                }
              }
            }
          }
          triggerDirectTelemetryDrain()
        }
      }
      intakeResult.acceptedOpIds + permanentlyInvalidIds
    }

  override suspend fun submitDirectWorkoutStop(
    payload: JSONObject,
    expectedOwnerId: String,
    expectedAccountGen: Long
  ): Boolean = withContext(Dispatchers.IO) {
    directWorkoutRestoreDone.await()
    val targetOwner = expectedOwnerId.trim()
    val sessionId = payload.optString("sessionId", "").trim()
    val clientId = payload.optString("clientId", "").trim()
    if (targetOwner.isEmpty() || sessionId.isEmpty() || clientId.isEmpty()) {
      return@withContext false
    }
    if (
      checkInStore.currentAccountGeneration() != expectedAccountGen ||
      checkInStore.activeOwnerId()?.trim() != targetOwner
    ) {
      return@withContext false
    }
    val stopPayload = JSONObject(payload.toString()).apply {
      put("clientId", clientId)
      put("ownerId", targetOwner)
      put("allowDetachedSync", true)
    }
    val opToken = outboundSeq.incrementAndGet()
    inFlightTracker.register(clientId, opToken, expectedAccountGen)
    val persistedDeferred = CompletableDeferred<Boolean>()
    val sendResult = workoutDirectOutboundChannel.trySend(
      OutboundOp.Send(
        payload = stopPayload,
        queueType = "workoutStop",
        queueKey = clientId,
        enqueuedGeneration = expectedAccountGen,
        opToken = opToken,
        onResult = null,
        expectedOwnerId = targetOwner,
        onPersisted = persistedDeferred
      )
    )
    if (!sendResult.isSuccess) {
      inFlightTracker.release(clientId, opToken)
      return@withContext false
    }
    try {
      persistedDeferred.await()
    } catch (ce: CancellationException) {
      throw ce
    } catch (_: Throwable) {
      false
    }
  }

  override fun cancelWaterTap(clientId: String, ownerId: String) {
    if (clientId.isBlank()) return
    val cancelGen = checkInStore.currentAccountGeneration()
    val payload = OutboundPayloads.waterTapCancel(clientId = clientId, ownerId = ownerId)
    scope.launch(Dispatchers.IO) {
      deleteQueuedDataItem("waterIntake", clientId)
      if (checkInStore.currentAccountGeneration() != cancelGen) return@launch
      val live = sendLiveMessage(payload)
      if (shouldEnqueueDurableWaterTapCancel(checkInStore.currentAccountGeneration() == cancelGen, live)) {
        enqueueDataItem(
          type = "waterTapCancel",
          key = waterTapCancelDataItemKey(ownerId, clientId, cancelGen),
          payload = payload,
          accountGen = cancelGen
        )
      }
    }
  }

  override fun clearQueuedWatchTransfers(retiredThroughGeneration: Long) {
    val cutoff = if (retiredThroughGeneration > 0L) {
      retiredThroughGeneration
    } else {
      checkInStore.currentAccountGeneration()
    }
    WorkoutSensorForegroundService.stop(appContext)
    scope.launch {
      runAccountRetirementWorkoutCleanup(
        resetWorkoutStore = { workoutStore.resetForAccountClear(retiredThroughGeneration = cutoff) },
        resetRecordingStore = { recordingStore.resetForAccountClear() },
        resetRunStore = { runStore.resetForAccountClear() },
        stopWorkoutSensors = { sensorsController.stopWorkoutSensors() },
        stopOngoingService = { WorkoutSensorForegroundService.stop(appContext) }
      )
    }
    clearRetiredPendingWaterReconcile(cutoff)
    inFlightTracker.clearRetired(cutoff)
    clearPendingDirectWorkoutOps()
    pruneRetiredWorkoutRecoveriesLocked(cutoff)
    pruneRetiredDirectTelemetryOpsLocked(cutoff)
    bridgeOutboundChannel.trySend(OutboundOp.ClearQueued(cutoff))
  }

  override fun onOwnerConfirmed() {
    val confirmedGen = checkInStore.currentAccountGeneration()
    val confirmedOwner = checkInStore.activeOwnerId()
    checkInStore.resendQueued()
    replayPendingWorkoutRecoveries()
    workoutStore.retryPendingDirectTelemetry()
    triggerDirectTelemetryDrain()
    refreshLiveFromServerThrottled(force = true)
    if (confirmedOwner.isNullOrEmpty()) return
    scope.launch(Dispatchers.IO) {
      if (
        checkInStore.currentAccountGeneration() != confirmedGen ||
        checkInStore.activeOwnerId() != confirmedOwner
      ) {
        return@launch
      }
      try {
        val items = Wearable.getDataClient(appContext).getDataItems(
          android.net.Uri.parse("wear://*$PATH_CREDENTIALS"),
          DataClient.FILTER_LITERAL
        ).await()
        val payloads = mutableListOf<String>()
        try {
          for (item in items) {
            val raw = DataMapItem.fromDataItem(item).dataMap.getString("json")
            if (!raw.isNullOrEmpty()) {
              payloads.add(raw)
            }
          }
        } finally {
          items.release()
        }
        if (
          checkInStore.currentAccountGeneration() == confirmedGen &&
          checkInStore.activeOwnerId() == confirmedOwner
        ) {
          for (raw in payloads) {
            handleIncomingPayloadString(raw)
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun directWorkoutStorageFile(name: String): File =
    File(appContext.filesDir, name)

  private fun writeAtomicJsonFile(file: File, content: String?): Boolean {
    return try {
      if (content == null) {
        return !file.exists() || file.delete()
      }
      val parent = file.parentFile ?: return false
      if (!parent.exists()) parent.mkdirs()
      val tmp = File(parent, "${file.name}.tmp.${UUID.randomUUID()}")
      try {
        FileOutputStream(tmp).use { fos ->
          fos.write(content.toByteArray(StandardCharsets.UTF_8))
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
    } catch (_: Throwable) {
      false
    }
  }

  private sealed interface AtomicFileReadResult {
    data object Missing : AtomicFileReadResult
    data class Content(val text: String) : AtomicFileReadResult
    data object ReadError : AtomicFileReadResult
  }

  private fun readAtomicJsonFile(file: File): String? {
    return try {
      if (!file.exists()) null else file.readText(StandardCharsets.UTF_8)
    } catch (_: Throwable) {
      null
    }
  }

  private fun readAtomicJsonFileStrict(file: File): AtomicFileReadResult {
    return try {
      if (!file.exists()) {
        AtomicFileReadResult.Missing
      } else {
        AtomicFileReadResult.Content(file.readText(StandardCharsets.UTF_8))
      }
    } catch (_: Throwable) {
      AtomicFileReadResult.ReadError
    }
  }

  private fun persistPendingDirectWorkoutStateLocked(): Boolean {
    if (directWorkoutRestorePending) {
      return false
    }
    val content = serializeDirectWorkoutState(
      ops = pendingDirectWorkoutOps,
      conflicts = pendingDirectWorkoutConflicts,
      revisions = WearDirectApiClient.exportDirectWorkoutRevisions(),
      ownerId = checkInStore.activeOwnerId().orEmpty(),
      acceptedStopIds = acceptedDirectStopIds
    )
    val ok = writeAtomicJsonFile(directWorkoutStorageFile(FILE_PENDING_DIRECT_WORKOUT_OPS), content)
    if (!ok) {
      return false
    }
    // Remove any legacy standalone revisions file once the unified snapshot
    // (or empty deletion) has committed so old revisions cannot be resurrected.
    val legacyRevsFile = directWorkoutStorageFile(FILE_DIRECT_WORKOUT_REVISIONS)
    if (legacyRevsFile.exists() && !legacyRevsFile.delete() && content == null) {
      return false
    }
    directWorkoutQueuePersistDirty = false
    return true
  }

  private fun persistPhoneHandoffWorkoutSessionsLocked(): Boolean {
    val arr = JSONArray()
    for (sid in phoneHandoffWorkoutSessions) {
      arr.put(sid)
    }
    val content = if (arr.length() == 0) null else arr.toString()
    return writeAtomicJsonFile(directWorkoutStorageFile(FILE_PHONE_HANDOFF_WORKOUT_SESSIONS), content)
  }

  private fun persistDirectWorkoutRevisions(): Boolean {
    val persisted = synchronized(directWorkoutRetryLock) {
      val ok = persistPendingDirectWorkoutStateLocked()
      if (!ok) {
        directWorkoutQueuePersistDirty = true
      }
      ok
    }
    if (!persisted) {
      scheduleDirectWorkoutRetry(checkInStore.currentAccountGeneration())
    }
    return persisted
  }

  private fun restorePendingDirectWorkoutStateLocked(
    activeOwner: String,
    gen: Long
  ): Boolean {
    val state = when (
      val stateRead = readAtomicJsonFileStrict(directWorkoutStorageFile(FILE_PENDING_DIRECT_WORKOUT_OPS))
    ) {
      AtomicFileReadResult.ReadError -> {
        directWorkoutRestorePending = true
        return false
      }
      AtomicFileReadResult.Missing -> DirectWorkoutPersistedState(emptyList(), emptyList())
      is AtomicFileReadResult.Content -> deserializeDirectWorkoutState(
        raw = stateRead.text,
        activeOwner = activeOwner,
        enqueuedGeneration = gen
      )
    }
    var legacyMigrated = false
    val restoredRevisions = LinkedHashMap<String, Int>()
    if (state.hasRevisionsSection) {
      restoredRevisions.putAll(state.revisions)
    } else {
      when (val legacyRead = readAtomicJsonFileStrict(directWorkoutStorageFile(FILE_DIRECT_WORKOUT_REVISIONS))) {
        AtomicFileReadResult.ReadError -> {
          directWorkoutRestorePending = true
          return false
        }
        AtomicFileReadResult.Missing -> Unit
        is AtomicFileReadResult.Content -> {
          try {
            val obj = JSONObject(legacyRead.text)
            val keys = obj.keys()
            while (keys.hasNext()) {
              val k = keys.next().trim()
              val rev = obj.optInt(k, 0)
              if (k.isNotEmpty() && rev > 0) {
                restoredRevisions[k] = rev
              }
            }
          } catch (_: Throwable) {}
          legacyMigrated = true
        }
      }
    }
    val existingRevisions = WearDirectApiClient.exportDirectWorkoutRevisions()
    if (restoredRevisions.isNotEmpty()) {
      WearDirectApiClient.restoreDirectWorkoutRevisions(restoredRevisions)
    }
    val existingOps = ArrayList(pendingDirectWorkoutOps)
    val existingConflicts = ArrayList(pendingDirectWorkoutConflicts)
    val existingAcceptedStops = ArrayList(acceptedDirectStopIds)
    acceptedDirectStopIds.clear()
    for (stopId in state.acceptedStopIds) {
      if (stopId.isNotBlank()) acceptedDirectStopIds.add(stopId)
    }
    for (stopId in existingAcceptedStops) {
      if (stopId.isNotBlank()) acceptedDirectStopIds.add(stopId)
    }
    while (acceptedDirectStopIds.size > MAX_ACCEPTED_DIRECT_STOP_IDS) {
      val oldest = acceptedDirectStopIds.firstOrNull() ?: break
      acceptedDirectStopIds.remove(oldest)
    }
    pendingDirectWorkoutConflicts.clear()
    for (conflict in state.conflicts) {
      if (pendingDirectWorkoutConflicts.none { it.opId == conflict.opId }) {
        pendingDirectWorkoutConflicts.addLast(conflict)
      }
    }
    for (conflict in existingConflicts) {
      if (pendingDirectWorkoutConflicts.none { it.opId == conflict.opId }) {
        pendingDirectWorkoutConflicts.addLast(conflict)
      }
    }
    val activeConflictIds = pendingDirectWorkoutConflicts.mapTo(HashSet()) { it.opId }
    pendingDirectWorkoutOps.clear()
    for (op in state.ops) {
      if (
        op.opId !in activeConflictIds &&
        !(op.queueType == "workoutStop" && op.opId in acceptedDirectStopIds) &&
        pendingDirectWorkoutOps.none { it.opId == op.opId }
      ) {
        pendingDirectWorkoutOps.addLast(op)
      }
    }
    for (op in existingOps) {
      if (
        op.opId !in activeConflictIds &&
        !(op.queueType == "workoutStop" && op.opId in acceptedDirectStopIds) &&
        pendingDirectWorkoutOps.none { it.opId == op.opId }
      ) {
        pendingDirectWorkoutOps.addLast(op)
      }
    }
    _directWorkoutConflicts.value = pendingDirectWorkoutConflicts.toList()
    directWorkoutRestorePending = false
    if (
      state.hadDuplicates ||
      legacyMigrated ||
      existingOps.isNotEmpty() ||
      existingConflicts.isNotEmpty() ||
      existingRevisions.isNotEmpty() ||
      existingAcceptedStops.isNotEmpty()
    ) {
      directWorkoutQueuePersistDirty = true
    }
    return true
  }

  private fun restorePendingDirectWorkoutOps() {
    val activeOwner = checkInStore.activeOwnerId().orEmpty()
    val gen = checkInStore.currentAccountGeneration()
    synchronized(directWorkoutRetryLock) {
      val rawHandoff = readAtomicJsonFile(directWorkoutStorageFile(FILE_PHONE_HANDOFF_WORKOUT_SESSIONS))
      if (!rawHandoff.isNullOrEmpty()) {
        try {
          val arr = JSONArray(rawHandoff)
          for (i in 0 until arr.length()) {
            val sid = arr.optString(i, "").trim()
            if (sid.isNotEmpty()) {
              phoneHandoffWorkoutSessions.add(sid)
            }
          }
        } catch (_: Throwable) {}
      }
      restorePendingDirectWorkoutStateLocked(activeOwner = activeOwner, gen = gen)
    }
  }

  private fun hasPendingDirectWorkoutOps(): Boolean =
    synchronized(directWorkoutRetryLock) { pendingDirectWorkoutOps.isNotEmpty() }

  private fun hasDirtyDirectWorkoutQueue(): Boolean =
    synchronized(directWorkoutRetryLock) {
      directWorkoutQueuePersistDirty || directWorkoutRestorePending
    }

  private fun isDirectWorkoutRestorePending(): Boolean =
    synchronized(directWorkoutRetryLock) { directWorkoutRestorePending }

  private fun isPhoneHandoffSession(sessionId: String): Boolean =
    synchronized(directWorkoutRetryLock) { phoneHandoffWorkoutSessions.contains(sessionId) }

  private fun recordPhoneHandoffSession(sessionId: String): Boolean {
    if (sessionId.isEmpty()) return true
    return synchronized(directWorkoutRetryLock) {
      if (phoneHandoffWorkoutSessions.contains(sessionId)) return@synchronized true
      val snapshot = ArrayList(phoneHandoffWorkoutSessions)
      while (phoneHandoffWorkoutSessions.size >= 32) {
        val oldest = phoneHandoffWorkoutSessions.firstOrNull() ?: break
        phoneHandoffWorkoutSessions.remove(oldest)
      }
      phoneHandoffWorkoutSessions.add(sessionId)
      if (!persistPhoneHandoffWorkoutSessionsLocked()) {
        phoneHandoffWorkoutSessions.clear()
        phoneHandoffWorkoutSessions.addAll(snapshot)
        false
      } else {
        true
      }
    }
  }

  private fun unrecordPhoneHandoffSession(sessionId: String) {
    if (sessionId.isEmpty()) return
    synchronized(directWorkoutRetryLock) {
      if (phoneHandoffWorkoutSessions.remove(sessionId)) {
        persistPhoneHandoffWorkoutSessionsLocked()
      }
    }
  }

  private fun enqueuePendingDirectWorkoutOp(
    op: PendingDirectWorkoutOp,
    callback: DirectWorkoutOpCallback
  ): Boolean {
    return synchronized(directWorkoutRetryLock) {
      if (pendingDirectWorkoutOps.any { it.opId == op.opId }) {
        // Attach the duplicate token/callback to the retained entry so every
        // registered in-flight token is settled when the operation finishes.
        pendingDirectOpCallbacks.getOrPut(op.opId) { mutableListOf() }.add(callback)
        return@synchronized !directWorkoutQueuePersistDirty
      }
      pendingDirectWorkoutOps.addLast(op)
      pendingDirectOpCallbacks.getOrPut(op.opId) { mutableListOf() }.add(callback)
      val committed = persistPendingDirectWorkoutStateLocked()
      if (!committed) {
        // Keep the entry in FIFO order in memory while marking persistence
        // dirty: the atomic file helper left the last committed snapshot intact
        // on disk, and the drainer refuses to dispatch until persistence commits.
        directWorkoutQueuePersistDirty = true
      }
      committed
    }
  }

  private fun updatePendingDirectWorkoutOpPayload(
    opId: String,
    updatedPayloadJson: String,
    rollbackOnFailure: Boolean = true
  ): Boolean {
    return synchronized(directWorkoutRetryLock) {
      val result = applyPendingDirectWorkoutOpPayloadUpdate(
        ops = pendingDirectWorkoutOps,
        opId = opId,
        updatedPayloadJson = updatedPayloadJson,
        currentlyDirty = directWorkoutQueuePersistDirty,
        rollbackOnFailure = rollbackOnFailure,
        persist = { persistPendingDirectWorkoutStateLocked() }
      )
      directWorkoutQueuePersistDirty = result.dirty
      result.committed
    }
  }

  private fun removePendingDirectWorkoutOp(
    opId: String,
    recordAcceptedStop: Boolean = false
  ): Boolean {
    return synchronized(directWorkoutRetryLock) {
      val idx = pendingDirectWorkoutOps.indexOfFirst { it.opId == opId }
      var changed = false
      if (idx >= 0) {
        pendingDirectWorkoutOps.removeAt(idx)
        changed = true
      }
      if (recordAcceptedStop && opId.isNotBlank()) {
        recordAcceptedDirectStopIdLocked(opId)
        changed = true
      }
      if (!changed) return@synchronized true
      val committed = persistPendingDirectWorkoutStateLocked()
      if (!committed) {
        directWorkoutQueuePersistDirty = true
      }
      committed
    }
  }

  private fun settleDirectWorkoutOpCallback(opId: String, success: Boolean) {
    val callbacks = synchronized(directWorkoutRetryLock) {
      pendingDirectOpCallbacks.remove(opId)
    } ?: return
    for (cb in callbacks) {
      cb.onResult?.invoke(success)
      inFlightTracker.release(cb.clientId, cb.opToken)
    }
  }

  private enum class MoveToConflictOutcome {
    COMMITTED,
    CAPACITY_FULL,
    PERSIST_FAILED,
    ACCOUNT_CHANGED
  }

  private fun movePendingDirectOpToConflict(
    conflict: DirectWorkoutConflict,
    expectedGen: Long
  ): MoveToConflictOutcome {
    return synchronized(directWorkoutRetryLock) {
      if (checkInStore.currentAccountGeneration() != expectedGen) {
        return@synchronized MoveToConflictOutcome.ACCOUNT_CHANGED
      }
      val opIdx = pendingDirectWorkoutOps.indexOfFirst { it.opId == conflict.opId }
      if (opIdx < 0) {
        return@synchronized MoveToConflictOutcome.ACCOUNT_CHANGED
      }
      val conflictsSnapshot = ArrayList(pendingDirectWorkoutConflicts)
      if (!recordDirectWorkoutConflictInList(pendingDirectWorkoutConflicts, conflict)) {
        return@synchronized MoveToConflictOutcome.CAPACITY_FULL
      }
      val removedOp = pendingDirectWorkoutOps.removeAt(opIdx)
      val committed = persistPendingDirectWorkoutStateLocked()
      if (!committed) {
        pendingDirectWorkoutConflicts.clear()
        pendingDirectWorkoutConflicts.addAll(conflictsSnapshot)
        pendingDirectWorkoutOps.add(opIdx, removedOp)
        MoveToConflictOutcome.PERSIST_FAILED
      } else {
        _directWorkoutConflicts.value = pendingDirectWorkoutConflicts.toList()
        MoveToConflictOutcome.COMMITTED
      }
    }
  }

  override suspend fun inspectDirectWorkoutConflictServerState(
    conflict: DirectWorkoutConflict
  ): WearDirectApiClient.WorkoutConflictServerInspection {
    val startGen = checkInStore.currentAccountGeneration()
    val activeOwner = checkInStore.activeOwnerId().orEmpty()
    if (activeOwner.isEmpty()) {
      return WearDirectApiClient.WorkoutConflictServerInspection.Unavailable
    }
    if (conflict.ownerId.isNotEmpty() && conflict.ownerId != activeOwner) {
      return WearDirectApiClient.WorkoutConflictServerInspection.Unavailable
    }
    return withContext(Dispatchers.IO) {
      WearDirectApiClient.fetchWorkoutConflictServerState(
        context = appContext,
        ownerId = conflict.ownerId.ifEmpty { activeOwner },
        sessionId = conflict.sessionId,
        targetSetId = conflict.setId.takeIf { it.isNotEmpty() },
        isAccountActive = {
          checkInStore.currentAccountGeneration() == startGen &&
            checkInStore.activeOwnerId() == activeOwner
        }
      )
    }
  }

  override fun retryDirectWorkoutConflict(opId: String, reviewedRevision: Int?): Boolean {
    val activeOwner = checkInStore.activeOwnerId().orEmpty()
    val currentGen = checkInStore.currentAccountGeneration()
    if (activeOwner.isEmpty()) return false
    val enqueued = synchronized(directWorkoutRetryLock) {
      if (
        checkInStore.currentAccountGeneration() != currentGen ||
        checkInStore.activeOwnerId() != activeOwner
      ) {
        return@synchronized false
      }
      val idx = pendingDirectWorkoutConflicts.indexOfFirst { it.opId == opId }
      if (idx < 0) return@synchronized false
      val conflict = pendingDirectWorkoutConflicts[idx]
      if (conflict.ownerId.isNotEmpty() && conflict.ownerId != activeOwner) {
        return@synchronized false
      }
      val freshOpId = UUID.randomUUID().toString()
      val freshPayloadJson = buildRecoverableConflictPayloadJson(
        rawPayloadJson = conflict.retryPayloadJson,
        freshClientId = freshOpId,
        reviewedRevision = reviewedRevision
      )
      val retryOp = PendingDirectWorkoutOp(
        opId = freshOpId,
        sessionId = conflict.sessionId,
        ownerId = conflict.ownerId.ifEmpty { activeOwner },
        queueType = conflict.queueType,
        queueKey = freshOpId,
        payloadJson = freshPayloadJson,
        enqueuedGeneration = currentGen
      )
      pendingDirectWorkoutConflicts.removeAt(idx)
      pendingDirectWorkoutOps.addLast(retryOp)
      val prevAcceptedStopIds = if (
        conflict.opType == "workoutStop" || conflict.queueType == "workoutStop"
      ) {
        ArrayList(acceptedDirectStopIds)
      } else {
        null
      }
      if (prevAcceptedStopIds != null) {
        recordAcceptedDirectStopIdLocked(conflict.opId)
      }
      if (!persistPendingDirectWorkoutStateLocked()) {
        pendingDirectWorkoutOps.removeLast()
        pendingDirectWorkoutConflicts.add(idx, conflict)
        if (prevAcceptedStopIds != null) {
          acceptedDirectStopIds.clear()
          acceptedDirectStopIds.addAll(prevAcceptedStopIds)
        }
        return@synchronized false
      }
      _directWorkoutConflicts.value = pendingDirectWorkoutConflicts.toList()
      true
    }
    if (enqueued) {
      directWorkoutDrainSignal.trySend(currentGen)
    }
    return enqueued
  }

  override fun dismissDirectWorkoutConflict(opId: String): Boolean {
    return synchronized(directWorkoutRetryLock) {
      val idx = pendingDirectWorkoutConflicts.indexOfFirst { it.opId == opId }
      if (idx < 0) return@synchronized false
      val removed = pendingDirectWorkoutConflicts.removeAt(idx)
      val prevAcceptedStopIds = if (
        removed.opType == "workoutStop" || removed.queueType == "workoutStop"
      ) {
        ArrayList(acceptedDirectStopIds)
      } else {
        null
      }
      if (prevAcceptedStopIds != null) {
        recordAcceptedDirectStopIdLocked(removed.opId)
      }
      if (!persistPendingDirectWorkoutStateLocked()) {
        pendingDirectWorkoutConflicts.add(idx, removed)
        if (prevAcceptedStopIds != null) {
          acceptedDirectStopIds.clear()
          acceptedDirectStopIds.addAll(prevAcceptedStopIds)
        }
        false
      } else {
        _directWorkoutConflicts.value = pendingDirectWorkoutConflicts.toList()
        true
      }
    }
  }

  private fun recordAcceptedDirectStopIdLocked(stopOpId: String) {
    val cleanId = stopOpId.trim()
    if (cleanId.isEmpty()) return
    acceptedDirectStopIds.remove(cleanId)
    acceptedDirectStopIds.add(cleanId)
    while (acceptedDirectStopIds.size > MAX_ACCEPTED_DIRECT_STOP_IDS) {
      val oldest = acceptedDirectStopIds.firstOrNull() ?: break
      acceptedDirectStopIds.remove(oldest)
    }
  }

  private fun clearPendingDirectWorkoutOps() {
    val callbacksToFail = ArrayList<DirectWorkoutOpCallback>()
    synchronized(directWorkoutRetryLock) {
      directWorkoutRestorePending = false
      pendingDirectWorkoutOps.clear()
      pendingDirectWorkoutConflicts.clear()
      acceptedDirectStopIds.clear()
      _directWorkoutConflicts.value = emptyList()
      phoneHandoffWorkoutSessions.clear()
      WearDirectApiClient.clearDirectWorkoutRevisions(notify = false)
      directWorkoutRetryAttempt = 0
      directWorkoutRetryJob?.cancel()
      directWorkoutRetryJob = null
      if (!persistPendingDirectWorkoutStateLocked()) {
        directWorkoutQueuePersistDirty = true
        scheduleDirectWorkoutRetry(checkInStore.currentAccountGeneration())
      }
      persistPhoneHandoffWorkoutSessionsLocked()
      for (list in pendingDirectOpCallbacks.values) {
        callbacksToFail.addAll(list)
      }
      pendingDirectOpCallbacks.clear()
    }
    for (cb in callbacksToFail) {
      cb.onResult?.invoke(false)
      inFlightTracker.release(cb.clientId, cb.opToken)
    }
  }

  private fun scheduleDirectWorkoutRetry(opGen: Long) {
    synchronized(directWorkoutRetryLock) {
      if (
        pendingDirectWorkoutOps.isEmpty() &&
        !directWorkoutQueuePersistDirty &&
        !directWorkoutRestorePending
      ) return
      if (directWorkoutRetryJob?.isActive == true) return
      val delayMs = DIRECT_WORKOUT_RETRY_DELAYS_MS[
        directWorkoutRetryAttempt.coerceAtMost(DIRECT_WORKOUT_RETRY_DELAYS_MS.lastIndex)
      ]
      directWorkoutRetryAttempt += 1
      directWorkoutRetryJob = scope.launch(Dispatchers.IO) {
        delay(delayMs)
        synchronized(directWorkoutRetryLock) {
          directWorkoutRetryJob = null
        }
        if (
          checkInStore.currentAccountGeneration() == opGen &&
          (hasPendingDirectWorkoutOps() || hasDirtyDirectWorkoutQueue())
        ) {
          drainPendingDirectWorkoutOps(opGen)
        }
      }
    }
  }

  private suspend fun hasConnectedPhoneNode(): Boolean = try {
    Wearable.getNodeClient(appContext).connectedNodes.await().isNotEmpty()
  } catch (_: Throwable) {
    false
  }

  private suspend fun drainPendingDirectWorkoutOps(opGen: Long): Boolean {
    return directWorkoutDrainMutex.withLock {
      val blockedSessions = HashSet<String>()
      var anyCommittedProgress = false
      while (true) {
        if (checkInStore.currentAccountGeneration() != opGen) return@withLock false
        val stateReady = synchronized(directWorkoutRetryLock) {
          val restoreOk = if (directWorkoutRestorePending) {
            restorePendingDirectWorkoutStateLocked(
              activeOwner = checkInStore.activeOwnerId().orEmpty(),
              gen = opGen
            )
          } else {
            true
          }
          if (!restoreOk) {
            false
          } else if (directWorkoutQueuePersistDirty) {
            persistPendingDirectWorkoutStateLocked()
          } else {
            true
          }
        }
        if (!stateReady) {
          break
        }
        val next = synchronized(directWorkoutRetryLock) {
          pendingDirectWorkoutOps.firstOrNull { candidate ->
            val key = candidate.sessionId.ifEmpty { candidate.opId }
            !blockedSessions.contains(key)
          }
        } ?: break
        val sessionKey = next.sessionId.ifEmpty { next.opId }
        if (next.enqueuedGeneration != opGen) {
          removePendingDirectWorkoutOp(next.opId)
          settleDirectWorkoutOpCallback(next.opId, false)
          continue
        }
        val payload = try {
          JSONObject(next.payloadJson)
        } catch (_: Throwable) {
          removePendingDirectWorkoutOp(next.opId)
          settleDirectWorkoutOpCallback(next.opId, false)
          continue
        }
        val clientId = payload.optString("clientId", "")
        val payloadOwner = next.ownerId.ifEmpty { payload.optString("ownerId", "") }
        val activeTimeFormat = checkInStore.watchContext.value.timeFormat
        val hasWatchCreds = WearServerCredentialsStore.load(
          appContext,
          expectedOwnerId = payloadOwner.takeIf { it.isNotEmpty() }
        ) != null
        val usePhoneRoute = next.sessionId.isNotEmpty() &&
          isPhoneHandoffSession(next.sessionId)

        val wasInFlightBeforeCall = payload.optBoolean("inFlight", false)
        val initialType = payload.optString("type", "")
        val isConflictConfirmedRetry =
          payload.optBoolean("requireAlreadyCompleted", false) ||
            payload.optBoolean("conflictRetryConfirmed", false)
        if (
          (initialType == "setUncompleted" || initialType == "setCompleted") &&
          payload.optString("clientId", "").isBlank()
        ) {
          payload.put("clientId", next.opId)
        }
        var prePutPersistFailed = false
        var prePutWrittenThisCall = false
        val direct = if (!shouldAttemptDirectWorkoutHttp(hasWatchCreds, usePhoneRoute)) {
          DirectWriteOutcome.FallbackToPhone
        } else {
          WearDirectApiClient.executeOutbound(
            context = appContext,
            payload = payload,
            timeFormat = activeTimeFormat,
            isAccountActive = { checkInStore.currentAccountGeneration() == opGen },
            currentSessionArmedAtMs = { sid -> workoutStore.currentArmedAtMs(sid) },
            onBeforePut = { attemptedRev ->
              val opType = payload.optString("type", "")
              if (opType == "setUncompleted" || opType == "setCompleted" || opType == "workoutStop") {
                if (opType != "workoutStop" && payload.optString("clientId", "").isBlank()) {
                  payload.put("clientId", next.opId)
                }
                payload.put("inFlight", true)
                if (attemptedRev != null && attemptedRev > 0) {
                  payload.put("putBaseRevision", attemptedRev)
                }
                if (
                  next.sessionId.isNotEmpty() &&
                  !payload.has("expectedRevision") &&
                  !payload.optBoolean("conflictRetryConfirmed", false)
                ) {
                  WearDirectApiClient.getDirectWorkoutRevision(next.sessionId)?.let { rev ->
                    payload.put("expectedRevision", rev)
                  }
                }
                val saved = updatePendingDirectWorkoutOpPayload(
                  opId = next.opId,
                  updatedPayloadJson = payload.toString(),
                  rollbackOnFailure = true
                )
                if (!saved) {
                  prePutPersistFailed = true
                  false
                } else {
                  prePutWrittenThisCall = true
                  true
                }
              } else {
                true
              }
            }
          )
        }

        when (direct) {
          is DirectWriteOutcome.Applied -> {
            if (checkInStore.currentAccountGeneration() != opGen || payloadOwner.isEmpty()) {
              return@withLock false
            }
            val accountMatches = withContext(Dispatchers.Main.immediate) {
              val matches = checkInStore.currentAccountGeneration() == opGen &&
                checkInStore.activeOwnerId() == payloadOwner
              if (matches && direct.confirmedSetId != null && direct.workoutSessionId != null) {
                workoutStore.confirmDirectSetSynced(
                  sessionId = direct.workoutSessionId,
                  setId = direct.confirmedSetId,
                  clientId = direct.confirmedSetClientId ?: clientId
                )
              }
              matches
            }
            if (!accountMatches) return@withLock false
            val retired = removePendingDirectWorkoutOp(
              opId = next.opId,
              recordAcceptedStop = (initialType == "workoutStop")
            )
            if (retired) {
              anyCommittedProgress = true
            }
            settleDirectWorkoutOpCallback(next.opId, true)
            val syncEntryDate = direct.entryDate?.takeIf { it.isNotEmpty() }
            val syncNotice = buildDirectSyncNotice(
              domain = direct.syncedDomain,
              ownerId = payloadOwner,
              entryDate = syncEntryDate,
              clientId = clientId,
              sessionId = direct.workoutSessionId
            )
            val sentLive = sendLiveMessage(syncNotice)
            if (!sentLive && checkInStore.currentAccountGeneration() == opGen) {
              val keySuffix = direct.workoutSessionId?.takeIf { it.isNotEmpty() }
                ?: clientId.ifEmpty { syncEntryDate ?: "latest" }
              enqueueDataItem(
                type = "watchDirectSynced",
                key = buildDirectSyncNoticeDataItemKey(opGen, direct.syncedDomain, keySuffix),
                payload = syncNotice,
                accountGen = opGen
              )
            }
            if (!retired) {
              break
            }
          }
          is DirectWriteOutcome.Rejected -> {
            if (checkInStore.currentAccountGeneration() != opGen) return@withLock false
            val opType = payload.optString("type", "")
            val isRecoverableConflict = shouldPreserveRecoverableDirectConflict(
              statusCode = direct.statusCode,
              opType = opType,
              wasInFlightBeforeCall = wasInFlightBeforeCall,
              wasReplay = payload.optBoolean("replay", false),
              requireAlreadyCompleted = payload.optBoolean("requireAlreadyCompleted", false)
            )
            if (isRecoverableConflict) {
              // Do not auto-rebase an ambiguous restored undo/completion across
              // a newer server revision, and do not silently drop it either:
              // atomically record the recoverable conflict and retire the
              // original op in one snapshot before exposing conflict actions.
              val conflict = DirectWorkoutConflict(
                opId = next.opId,
                sessionId = next.sessionId,
                ownerId = payloadOwner,
                opType = opType,
                setId = payload.optString("setId", "").trim(),
                queueType = next.queueType,
                queueKey = next.queueKey,
                retryPayloadJson = buildRecoverableConflictPayloadJson(payload.toString()),
                statusCode = direct.statusCode,
                createdAtMs = System.currentTimeMillis()
              )
              when (movePendingDirectOpToConflict(conflict, opGen)) {
                MoveToConflictOutcome.COMMITTED -> {
                  anyCommittedProgress = true
                  settleDirectWorkoutOpCallback(next.opId, false)
                }
                MoveToConflictOutcome.CAPACITY_FULL -> {
                  // Keep this session blocked in FIFO order while allowing
                  // unrelated workouts to keep draining.
                  blockedSessions.add(sessionKey)
                  continue
                }
                MoveToConflictOutcome.PERSIST_FAILED -> break
                MoveToConflictOutcome.ACCOUNT_CHANGED -> return@withLock false
              }
            } else {
              val retired = removePendingDirectWorkoutOp(next.opId)
              if (retired) {
                anyCommittedProgress = true
              }
              settleDirectWorkoutOpCallback(next.opId, false)
              if (!retired) {
                break
              }
            }
          }
          DirectWriteOutcome.FallbackToPhone,
          is DirectWriteOutcome.FallbackToPhoneUncertainWrite -> {
            if (checkInStore.currentAccountGeneration() != opGen) return@withLock false
            if (prePutPersistFailed) {
              // Could not durably record in-flight attempt metadata before PUT;
              // leave the unsent operation queued for retry without sending.
              // If an earlier 409 retry attempt in this call already wrote
              // inFlight/putBaseRevision, clear those markers in memory without
              // rolling back on failure so the next retry does not treat this
              // known-unsent op as uncertain.
              if (!wasInFlightBeforeCall && prePutWrittenThisCall) {
                payload.remove("inFlight")
                payload.remove("putBaseRevision")
                updatePendingDirectWorkoutOpPayload(
                  opId = next.opId,
                  updatedPayloadJson = payload.toString(),
                  rollbackOnFailure = false
                )
              }
              break
            }
            // If a direct PUT may have committed before the response was lost
            // (or an earlier watch process exited while the PUT was inFlight),
            // mark standalone setCompleted (including rpeOnly) / setUncompleted
            // with replay=true and carry both watch-only expectedRevision AND
            // actual PUT baseline putBaseRevision separately so retries proceed
            // if the server stayed at the PUT revision without overwriting
            // newer edits or authorizing stop/discard across a foreign edit.
            val opType = payload.optString("type", "")
            val uncertainOrRestoredInFlight =
              direct is DirectWriteOutcome.FallbackToPhoneUncertainWrite || wasInFlightBeforeCall
            if (
              uncertainOrRestoredInFlight &&
              (opType == "setCompleted" || opType == "setUncompleted")
            ) {
              if (!payload.optBoolean("replay", false)) {
                payload.put("replay", true)
              }
              if (next.sessionId.isNotEmpty() && !payload.has("expectedRevision")) {
                WearDirectApiClient.getDirectWorkoutRevision(next.sessionId)?.let { rev ->
                  payload.put("expectedRevision", rev)
                }
              }
              val attemptedRev = (direct as? DirectWriteOutcome.FallbackToPhoneUncertainWrite)?.attemptedRevision
              if (attemptedRev != null && attemptedRev > 0) {
                payload.put("putBaseRevision", attemptedRev)
              }
            } else if (!wasInFlightBeforeCall && direct === DirectWriteOutcome.FallbackToPhone) {
              // PUT definitely never committed on this attempt (e.g., failed
              // before writing request body or returned non-uncertain 4xx):
              // clear the transient inFlight/putBaseRevision markers so a fresh
              // phone handoff runs on the normal first-attempt path.
              payload.remove("inFlight")
              payload.remove("putBaseRevision")
            }
            // Persist any payload updates made during this attempt (such as an
            // advanced watch-only expectedRevision, replay=true, or cleared
            // inFlight/putBaseRevision after a known-unsent failure). Always
            // compare against the live queue entry inside
            // updatePendingDirectWorkoutOpPayload (not the pre-onBeforePut
            // `next.payloadJson`), and keep the updated snapshot in memory on
            // write failure so dispatch stays blocked until it persists.
            val updatedJson = payload.toString()
            val payloadPersisted = updatePendingDirectWorkoutOpPayload(
              opId = next.opId,
              updatedPayloadJson = updatedJson,
              rollbackOnFailure = false
            )
            if (!payloadPersisted) {
              break
            }
            // Hand off via durable Wear DataItem (never fire-and-forget
            // sendMessage) when watch lacks direct credentials, the session is
            // already pinned to the phone route, or a connected phone can take
            // over. Persist the phone route before publication so a crash
            // mid-publish preserves ordering; if publication definitively fails,
            // clear a newly added pin so direct HTTP retry stays available.
            val shouldHandoffToPhone = shouldHandoffDirectWorkoutOpToPhone(
              hasWatchCreds = hasWatchCreds,
              usePhoneRoute = usePhoneRoute,
              hasConnectedPhoneNode = !usePhoneRoute && !isConflictConfirmedRetry && hasWatchCreds && hasConnectedPhoneNode(),
              isConflictConfirmedRetry = isConflictConfirmedRetry
            )
            if (shouldHandoffToPhone) {
              val wasAlreadyPinned = usePhoneRoute
              val routeSaved = if (!wasAlreadyPinned && next.sessionId.isNotEmpty()) {
                recordPhoneHandoffSession(next.sessionId)
              } else {
                true
              }
              val handedOff = if (routeSaved) {
                enqueueDataItem(next.queueType, next.queueKey, payload, opGen)
              } else {
                false
              }
              if (handedOff) {
                val retired = removePendingDirectWorkoutOp(
                  opId = next.opId,
                  recordAcceptedStop = (initialType == "workoutStop")
                )
                if (retired) {
                  anyCommittedProgress = true
                }
                settleDirectWorkoutOpCallback(next.opId, true)
                if (!retired) {
                  break
                }
                continue
              }
              if (!wasAlreadyPinned && routeSaved && next.sessionId.isNotEmpty()) {
                unrecordPhoneHandoffSession(next.sessionId)
              }
            }
            // Keep this session's op queued for watch HTTP / durable handoff
            // retry, while continuing to drain any other independent workouts.
            blockedSessions.add(sessionKey)
          }
        }
      }
      val drainedAll = synchronized(directWorkoutRetryLock) {
        if (anyCommittedProgress) {
          directWorkoutRetryAttempt = 0
        }
        val emptyAndClean =
          pendingDirectWorkoutOps.isEmpty() &&
            !directWorkoutQueuePersistDirty &&
            !directWorkoutRestorePending
        if (emptyAndClean) {
          directWorkoutRetryAttempt = 0
          directWorkoutRetryJob?.cancel()
          directWorkoutRetryJob = null
        }
        emptyAndClean
      }
      if (!drainedAll) {
        scheduleDirectWorkoutRetry(opGen)
      }
      drainedAll
    }
  }

  private suspend fun sendLiveMessage(payload: JSONObject): Boolean {
    return try {
      if (!payload.has("watchTs")) {
        payload.put("watchTs", System.currentTimeMillis())
      }
      if (!payload.has("watchSeq")) {
        payload.put("watchSeq", outboundSeq.incrementAndGet())
      }
      val bytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
      if (bytes.size > MAX_INLINE_WEARABLE_BYTES) return false
      val nodes = Wearable.getNodeClient(appContext).connectedNodes.await()
      if (nodes.isEmpty()) return false
      val msgClient = Wearable.getMessageClient(appContext)
      for (node in nodes) {
        msgClient.sendMessage(node.id, PATH_MESSAGE, bytes).await()
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private suspend fun enqueueDataItem(
    type: String,
    key: String,
    payload: JSONObject,
    accountGen: Long = checkInStore.currentAccountGeneration()
  ): Boolean {
    return dataLayerQueueMutex.withLock {
      if (checkInStore.currentAccountGeneration() != accountGen) return false
      try {
        val ts = payload.optLong("watchTs", 0L).takeIf { it > 0L } ?: System.currentTimeMillis().also {
          payload.put("watchTs", it)
        }
        val seq = payload.optLong("watchSeq", 0L).takeIf { it > 0L } ?: outboundSeq.incrementAndGet().also {
          payload.put("watchSeq", it)
        }
        val safeKey = sanitizeDataItemKey(key)
        val pathKey = if (
          type == "waterIntake" ||
          type == "workoutStartRequested" ||
          type == "watchDirectSynced" ||
          type == "heartRateBatch"
        ) {
          safeKey
        } else {
          "${safeKey}_${UUID.randomUUID()}"
        }
        val req = PutDataMapRequest.create("$PREFIX_WATCH_TO_PHONE$type/$pathKey").apply {
          dataMap.putString("json", payload.toString())
          dataMap.putLong("ts", ts)
          dataMap.putLong("seq", seq)
          dataMap.putLong("watchAccountGen", accountGen)
        }.asPutDataRequest().setUrgent()
        Wearable.getDataClient(appContext).putDataItem(req).await()
        true
      } catch (_: Throwable) {
        false
      }
    }
  }

  private suspend fun deleteQueuedDataItem(type: String, key: String) {
    dataLayerQueueMutex.withLock {
      try {
        val safeKey = sanitizeDataItemKey(key)
        val dataClient = Wearable.getDataClient(appContext)
        val items = dataClient.getDataItems(
          android.net.Uri.parse("wear://*$PREFIX_WATCH_TO_PHONE$type/$safeKey"),
          DataClient.FILTER_LITERAL
        ).await()
        val uris = mutableListOf<android.net.Uri>()
        try {
          for (item in items) {
            uris.add(item.uri)
          }
        } finally {
          items.release()
        }
        for (uri in uris) {
          try {
            dataClient.deleteDataItems(uri, DataClient.FILTER_LITERAL).await()
          } catch (_: Throwable) {}
        }
      } catch (_: Throwable) {}
    }
  }

  companion object {
    const val PATH_CONTEXT = "/sparky/context"
    const val PATH_CREDENTIALS = "/sparky/credentials"
    const val PATH_REVOCATION = "/sparky/revocation"
    const val PATH_COMPLICATION_CONFIG = "/sparky/complicationConfig"
    const val PATH_MESSAGE = "/sparky/message"
    const val PREFIX_PHONE_TO_WATCH = "/sparky/transfer/phone/"
    const val PREFIX_PHONE_TO_WATCH_EXERCISE_IMAGE = "/sparky/transfer/phone/exerciseImage/"
    const val PREFIX_WATCH_TO_PHONE = "/sparky/transfer/watch/"
    private const val MAX_INLINE_WEARABLE_BYTES = 80 * 1024
    private const val WORKOUT_RECOVERY_PREFS = "sparky_wear_workout_recovery"
    private const val KEY_PENDING_WORKOUT_RECOVERIES = "pending_workout_recoveries"
    private const val FILE_PENDING_DIRECT_WORKOUT_OPS = "sparky_wear_direct_workout_ops.json"
    private const val FILE_PHONE_HANDOFF_WORKOUT_SESSIONS = "sparky_wear_phone_handoff_sessions.json"
    private const val FILE_DIRECT_WORKOUT_REVISIONS = "sparky_wear_direct_workout_revisions.json"
    private val DIRECT_WORKOUT_RETRY_DELAYS_MS = longArrayOf(5_000L, 15_000L, 30_000L, 60_000L)
    internal val WORKOUT_DIRECT_HTTP_TYPES = setOf(
      "setCompleted",
      "setUncompleted",
      "workoutStop",
      "workoutDiscard",
      "workoutEffort"
    )
    private const val DIRECT_TELEMETRY_PREFS = "sparky_wear_direct_telemetry"
    private const val KEY_PENDING_DIRECT_TELEMETRY = "pending_direct_telemetry_ops"
    private const val KEY_PENDING_DIRECT_TELEMETRY_SPILL = "pending_direct_telemetry_spill_ops"
    private const val KEY_SETTLED_DIRECT_TELEMETRY_SPILL_IDS = "settled_direct_telemetry_spill_ids"
    private const val KEY_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS = "accepted_direct_telemetry_receipts"
    internal const val MAX_DIRECT_TELEMETRY_OPS = 50
    internal const val MAX_ACCEPTED_DIRECT_TELEMETRY_RECEIPTS = 512
    internal const val MAX_PHONE_BRIDGE_HR_SAMPLES_PER_BATCH = 1_200
    private const val PHONE_HANDOFF_RETRY_DELAY_MS = 30_000L
    private const val SETTLED_REMOVAL_RETRY_DELAY_MS = 10_000L
    private val UNSAFE_DATA_ITEM_KEY_REGEX = Regex("[^A-Za-z0-9._~-]")

    internal fun sanitizeDataItemKey(key: String): String =
      key.replace(UNSAFE_DATA_ITEM_KEY_REGEX, "_")

    internal val DIRECT_TELEMETRY_BACKOFF_DELAYS_MS = longArrayOf(
      5_000L,
      15_000L,
      45_000L,
      120_000L,
      300_000L
    )
    internal val DIRECT_HTTP_TYPES = setOf(
      "medicationTaken",
      "waterIntake",
      "waterDelete",
      "checkIn",
      "fastStart",
      "fastEnd"
    )

    internal data class PendingDirectOpPayloadUpdateResult(
      val committed: Boolean,
      val dirty: Boolean
    )

    internal fun shouldAttemptDirectWorkoutHttp(
      hasWatchCreds: Boolean,
      usePhoneRoute: Boolean
    ): Boolean = hasWatchCreds && !usePhoneRoute

    internal fun shouldHandoffDirectWorkoutOpToPhone(
      hasWatchCreds: Boolean,
      usePhoneRoute: Boolean,
      hasConnectedPhoneNode: Boolean,
      isConflictConfirmedRetry: Boolean
    ): Boolean =
      usePhoneRoute || !hasWatchCreds || (!isConflictConfirmedRetry && hasConnectedPhoneNode)

    internal fun shouldPreserveRecoverableDirectConflict(
      statusCode: Int,
      opType: String,
      wasInFlightBeforeCall: Boolean,
      wasReplay: Boolean,
      requireAlreadyCompleted: Boolean = false
    ): Boolean =
      statusCode == 409 && (
        opType == "workoutStop" ||
          (
            (opType == "setUncompleted" || opType == "setCompleted") &&
              (wasInFlightBeforeCall || wasReplay || requireAlreadyCompleted)
            )
        )

    internal fun buildRecoverableConflictPayloadJson(
      rawPayloadJson: String,
      freshClientId: String? = null,
      reviewedRevision: Int? = null
    ): String {
      return try {
        val obj = JSONObject(rawPayloadJson)
        obj.remove("inFlight")
        obj.remove("replay")
        obj.remove("putBaseRevision")
        obj.remove("expectedRevision")
        obj.remove("watchTs")
        obj.remove("watchSeq")
        obj.remove("requireAlreadyCompleted")
        obj.remove("conflictRetryConfirmed")
        if (!freshClientId.isNullOrBlank()) {
          obj.put("clientId", freshClientId)
          val opType = obj.optString("type", "")
          if (opType == "setCompleted" && obj.optBoolean("rpeOnly", false)) {
            obj.put("requireAlreadyCompleted", true)
          } else if (opType == "workoutStop") {
            obj.put("conflictRetryConfirmed", true)
            reviewedRevision?.takeIf { it > 0 }?.let { rev ->
              obj.put("expectedRevision", rev)
            }
          }
        }
        obj.toString()
      } catch (_: Throwable) {
        rawPayloadJson
      }
    }

    internal fun buildDirectSyncNoticeDataItemKey(
      accountGen: Long,
      domain: String,
      suffix: String,
      uniqueId: String = UUID.randomUUID().toString()
    ): String {
      val cleanSuffix = suffix.trim().ifEmpty { "latest" }
      return "${accountGen}_${domain}_${cleanSuffix}_$uniqueId"
    }

    internal data class DirectWorkoutPersistedState(
      val ops: List<PendingDirectWorkoutOp>,
      val conflicts: List<DirectWorkoutConflict>,
      val revisions: Map<String, Int> = emptyMap(),
      val hasRevisionsSection: Boolean = false,
      val hadDuplicates: Boolean = false,
      val acceptedStopIds: List<String> = emptyList()
    )

    internal fun classifyDirectWorkoutConflict(
      opType: String,
      retryPayloadJson: String
    ): DirectWorkoutConflictKind = when (opType.trim()) {
      "workoutStop" -> DirectWorkoutConflictKind.FINISH_WORKOUT
      "setUncompleted" -> DirectWorkoutConflictKind.UNDO_SET
      "setCompleted" -> {
        val isRpeOnly = try {
          JSONObject(retryPayloadJson).optBoolean("rpeOnly", false)
        } catch (_: Throwable) {
          false
        }
        if (isRpeOnly) {
          DirectWorkoutConflictKind.UPDATE_RPE
        } else {
          DirectWorkoutConflictKind.COMPLETE_SET
        }
      }
      else -> DirectWorkoutConflictKind.GENERIC
    }

    internal fun recordDirectWorkoutConflictInList(
      conflicts: MutableList<DirectWorkoutConflict>,
      conflict: DirectWorkoutConflict,
      maxSize: Int = 32
    ): Boolean {
      val existingIdx = conflicts.indexOfFirst { it.opId == conflict.opId }
      if (existingIdx >= 0) {
        conflicts[existingIdx] = conflict
        return true
      }
      if (conflicts.size >= maxSize) {
        return false
      }
      conflicts.add(conflict)
      return true
    }

    internal fun serializeDirectWorkoutState(
      ops: List<PendingDirectWorkoutOp>,
      conflicts: List<DirectWorkoutConflict>,
      revisions: Map<String, Int> = emptyMap(),
      ownerId: String = "",
      acceptedStopIds: Collection<String> = emptyList()
    ): String? {
      val cleanRevisions = LinkedHashMap<String, Int>()
      for ((sid, rev) in revisions) {
        val trimmedSid = sid.trim()
        if (trimmedSid.isNotEmpty() && rev > 0) {
          cleanRevisions[trimmedSid] = rev
        }
      }
      val cleanAcceptedStops = LinkedHashSet<String>()
      for (stopId in acceptedStopIds) {
        val trimmedStop = stopId.trim()
        if (trimmedStop.isNotEmpty()) {
          cleanAcceptedStops.add(trimmedStop)
        }
      }
      if (ops.isEmpty() && conflicts.isEmpty() && cleanRevisions.isEmpty() && cleanAcceptedStops.isEmpty()) {
        return null
      }
      val opsArr = JSONArray()
      for (op in ops) {
        opsArr.put(
          JSONObject()
            .put("opId", op.opId)
            .put("sessionId", op.sessionId)
            .put("ownerId", op.ownerId)
            .put("queueType", op.queueType)
            .put("queueKey", op.queueKey)
            .put("payloadJson", op.payloadJson)
        )
      }
      val conflictsArr = JSONArray()
      for (c in conflicts) {
        conflictsArr.put(
          JSONObject()
            .put("opId", c.opId)
            .put("sessionId", c.sessionId)
            .put("ownerId", c.ownerId)
            .put("opType", c.opType)
            .put("setId", c.setId)
            .put("queueType", c.queueType)
            .put("queueKey", c.queueKey)
            .put("retryPayloadJson", c.retryPayloadJson)
            .put("statusCode", c.statusCode)
            .put("createdAtMs", c.createdAtMs)
        )
      }
      val revObj = JSONObject()
      for ((sid, rev) in cleanRevisions) {
        revObj.put(sid, rev)
      }
      val acceptedStopsArr = JSONArray()
      for (stopId in cleanAcceptedStops) {
        acceptedStopsArr.put(stopId)
      }
      val root = JSONObject()
        .put("ops", opsArr)
        .put("conflicts", conflictsArr)
        .put("revisions", revObj)
        .put("acceptedStopIds", acceptedStopsArr)
      val cleanOwner = ownerId.trim()
      if (cleanOwner.isNotEmpty()) {
        root.put("ownerId", cleanOwner)
      }
      return root.toString()
    }

    internal fun deserializeDirectWorkoutState(
      raw: String?,
      activeOwner: String,
      enqueuedGeneration: Long
    ): DirectWorkoutPersistedState {
      val trimmed = raw?.trim().orEmpty()
      if (trimmed.isEmpty()) {
        return DirectWorkoutPersistedState(emptyList(), emptyList())
      }
      return try {
        val cleanActiveOwner = activeOwner.trim()
        val opsArr: JSONArray?
        val conflictsArr: JSONArray?
        val revisionsObj: JSONObject?
        val acceptedStopsArr: JSONArray?
        val hasRevisionsSection: Boolean
        val rootOwnerId: String
        if (trimmed.startsWith("[")) {
          // Legacy array-only format containing pending ops.
          opsArr = JSONArray(trimmed)
          conflictsArr = null
          revisionsObj = null
          acceptedStopsArr = null
          hasRevisionsSection = false
          rootOwnerId = ""
        } else {
          val root = JSONObject(trimmed)
          opsArr = root.optJSONArray("ops")
          conflictsArr = root.optJSONArray("conflicts")
          hasRevisionsSection = root.has("revisions")
          revisionsObj = root.optJSONObject("revisions")
          acceptedStopsArr = root.optJSONArray("acceptedStopIds")
          rootOwnerId = root.optString("ownerId", "").trim()
        }
        val rootOwnerMismatch =
          cleanActiveOwner.isNotEmpty() &&
            rootOwnerId.isNotEmpty() &&
            rootOwnerId != cleanActiveOwner
        val revisions = LinkedHashMap<String, Int>()
        if (!rootOwnerMismatch && revisionsObj != null) {
          val keys = revisionsObj.keys()
          while (keys.hasNext()) {
            val sid = keys.next().trim()
            val rev = revisionsObj.optInt(sid, 0)
            if (sid.isNotEmpty() && rev > 0) {
              revisions[sid] = rev
            }
          }
        }
        val acceptedStopIds = LinkedHashSet<String>()
        if (!rootOwnerMismatch && acceptedStopsArr != null) {
          for (i in 0 until acceptedStopsArr.length()) {
            val stopId = acceptedStopsArr.optString(i, "").trim()
            if (stopId.isNotEmpty()) {
              acceptedStopIds.add(stopId)
            }
          }
        }
        val conflicts = mutableListOf<DirectWorkoutConflict>()
        val conflictOpIds = HashSet<String>()
        if (conflictsArr != null) {
          for (i in 0 until conflictsArr.length()) {
            val obj = conflictsArr.optJSONObject(i) ?: continue
            val ownerId = obj.optString("ownerId", "").trim()
            if (cleanActiveOwner.isNotEmpty() && ownerId.isNotEmpty() && ownerId != cleanActiveOwner) continue
            val opId = obj.optString("opId", "").trim()
            val retryPayloadJson = obj.optString("retryPayloadJson", "")
            if (opId.isEmpty() || retryPayloadJson.isEmpty()) continue
            if (!conflictOpIds.add(opId)) continue
            conflicts.add(
              DirectWorkoutConflict(
                opId = opId,
                sessionId = obj.optString("sessionId", "").trim(),
                ownerId = ownerId.ifEmpty { cleanActiveOwner },
                opType = obj.optString("opType", "").trim(),
                setId = obj.optString("setId", "").trim(),
                queueType = obj.optString("queueType", "workout"),
                queueKey = obj.optString("queueKey", opId),
                retryPayloadJson = retryPayloadJson,
                statusCode = obj.optInt("statusCode", 409),
                createdAtMs = obj.optLong("createdAtMs", 0L)
              )
            )
          }
        }
        val ops = mutableListOf<PendingDirectWorkoutOp>()
        val seenOpIds = HashSet<String>()
        var hadDuplicates = false
        if (opsArr != null) {
          for (i in 0 until opsArr.length()) {
            val obj = opsArr.optJSONObject(i) ?: continue
            val ownerId = obj.optString("ownerId", "").trim()
            if (cleanActiveOwner.isNotEmpty() && ownerId.isNotEmpty() && ownerId != cleanActiveOwner) continue
            val opId = obj.optString("opId", "")
            val payloadJson = obj.optString("payloadJson", "")
            if (opId.isEmpty() || payloadJson.isEmpty()) continue
            if (opId in conflictOpIds || !seenOpIds.add(opId)) {
              hadDuplicates = true
              continue
            }
            ops.add(
              PendingDirectWorkoutOp(
                opId = opId,
                sessionId = obj.optString("sessionId", ""),
                ownerId = ownerId.ifEmpty { cleanActiveOwner },
                queueType = obj.optString("queueType", "workout"),
                queueKey = obj.optString("queueKey", opId),
                payloadJson = payloadJson,
                enqueuedGeneration = enqueuedGeneration
              )
            )
          }
        }
        DirectWorkoutPersistedState(
          ops = ops,
          conflicts = conflicts,
          revisions = revisions,
          hasRevisionsSection = hasRevisionsSection,
          hadDuplicates = hadDuplicates,
          acceptedStopIds = acceptedStopIds.toList()
        )
      } catch (_: Throwable) {
        DirectWorkoutPersistedState(emptyList(), emptyList())
      }
    }

    internal fun applyPendingDirectWorkoutOpPayloadUpdate(
      ops: MutableList<PendingDirectWorkoutOp>,
      opId: String,
      updatedPayloadJson: String,
      currentlyDirty: Boolean,
      rollbackOnFailure: Boolean = true,
      persist: () -> Boolean
    ): PendingDirectOpPayloadUpdateResult {
      val idx = ops.indexOfFirst { it.opId == opId }
      if (idx < 0) {
        return PendingDirectOpPayloadUpdateResult(committed = false, dirty = currentlyDirty)
      }
      val existing = ops[idx]
      if (existing.payloadJson == updatedPayloadJson) {
        return PendingDirectOpPayloadUpdateResult(committed = !currentlyDirty, dirty = currentlyDirty)
      }
      ops[idx] = existing.copy(payloadJson = updatedPayloadJson)
      val committed = persist()
      if (!committed) {
        if (rollbackOnFailure) {
          ops[idx] = existing
        }
        return PendingDirectOpPayloadUpdateResult(committed = false, dirty = true)
      }
      return PendingDirectOpPayloadUpdateResult(committed = true, dirty = false)
    }

    internal const val MAX_ACCEPTED_DIRECT_STOP_IDS = 32
    internal const val DIRECT_TELEMETRY_CAPPED_RETRY_DELAY_MS = 300_000L

    internal sealed class DirectTelemetryRetryAction {
      data class RetryDirectHttp(val delayMs: Long) : DirectTelemetryRetryAction()
      data object HandoffToPhone : DirectTelemetryRetryAction()
    }

    internal fun directTelemetryBackoffDelayMs(attemptIndex: Int): Long? =
      if (attemptIndex in DIRECT_TELEMETRY_BACKOFF_DELAYS_MS.indices) {
        DIRECT_TELEMETRY_BACKOFF_DELAYS_MS[attemptIndex]
      } else {
        null
      }

    internal fun resolveDirectTelemetryTransientRetry(
      attempts: Int,
      hasConnectedPhoneNode: Boolean,
      alreadyPinnedToPhone: Boolean = false
    ): DirectTelemetryRetryAction {
      if (alreadyPinnedToPhone) return DirectTelemetryRetryAction.HandoffToPhone
      val steppedDelay = directTelemetryBackoffDelayMs(attempts)
      if (steppedDelay != null) {
        return DirectTelemetryRetryAction.RetryDirectHttp(steppedDelay)
      }
      return if (hasConnectedPhoneNode) {
        DirectTelemetryRetryAction.HandoffToPhone
      } else {
        DirectTelemetryRetryAction.RetryDirectHttp(DIRECT_TELEMETRY_CAPPED_RETRY_DELAY_MS)
      }
    }

    internal fun resolveDirectTelemetryFallbackAction(
      attempts: Int,
      hasConnectedPhoneNode: Boolean,
      alreadyPinnedToPhone: Boolean = false
    ): DirectTelemetryRetryAction {
      if (alreadyPinnedToPhone || hasConnectedPhoneNode) {
        return DirectTelemetryRetryAction.HandoffToPhone
      }
      val delayMs = directTelemetryBackoffDelayMs(attempts) ?: DIRECT_TELEMETRY_CAPPED_RETRY_DELAY_MS
      return DirectTelemetryRetryAction.RetryDirectHttp(delayMs)
    }

    internal fun serializeDirectTelemetryOps(ops: List<PendingDirectTelemetryOp>): String {
      val arr = JSONArray()
      for (op in ops) {
        val samplesArr = JSONArray()
        for (sample in op.batch.samples) {
          samplesArr.put(JSONObject().put("t", sample.t).put("bpm", sample.bpm))
        }
        val batchObj = JSONObject()
          .put("clientId", op.batch.clientId)
          .put("sessionId", op.batch.sessionId)
          .put("exerciseEntryId", op.batch.exerciseEntryId)
          .put("samples", samplesArr)
          .put("allowDetachedSync", op.batch.allowDetachedSync)
        op.batch.activeEnergyKcal?.let { batchObj.put("activeEnergyKcal", it) }
        op.batch.durationMinutes?.let { batchObj.put("durationMinutes", it) }
        op.batch.ownerId?.trim()?.takeIf { it.isNotEmpty() }?.let { batchObj.put("ownerId", it) }
        arr.put(
          JSONObject()
            .put("opId", op.opId)
            .put("ownerId", op.ownerId)
            .put("accountGen", op.accountGen)
            .put("attempts", op.attempts)
            .put("nextAttemptAtMs", op.nextAttemptAtMs)
            .put("pendingPhoneHandoff", op.pendingPhoneHandoff)
            .put("batch", batchObj)
        )
      }
      return arr.toString()
    }

    internal fun deserializeDirectTelemetryOps(raw: String?): List<PendingDirectTelemetryOp> {
      if (raw.isNullOrBlank()) return emptyList()
      return try {
        val arr = JSONArray(raw)
        val out = mutableListOf<PendingDirectTelemetryOp>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val opId = o.optString("opId", "").trim()
          val ownerId = o.optString("ownerId", "").trim()
          val accountGen = o.optLong("accountGen", 0L)
          val batchObj = o.optJSONObject("batch") ?: continue
          val sessionId = batchObj.optString("sessionId", "").trim()
          val exerciseEntryId = batchObj.optString("exerciseEntryId", "").trim()
          if (
            opId.isEmpty() ||
            ownerId.isEmpty() ||
            accountGen <= 0L ||
            sessionId.isEmpty() ||
            !WatchTelemetryPayloadBuilder.isValidUuid(exerciseEntryId)
          ) {
            continue
          }
          val samplesArr = batchObj.optJSONArray("samples")
          val samples = ArrayList<HeartRateSample>()
          if (samplesArr != null) {
            for (sIdx in 0 until samplesArr.length()) {
              val sObj = samplesArr.optJSONObject(sIdx) ?: continue
              val t = sObj.optString("t", "").trim()
              val bpm = sObj.optDouble("bpm", Double.NaN)
              if (t.isNotEmpty() && bpm.isFinite() && bpm > 0.0) {
                samples.add(HeartRateSample(t = t, bpm = bpm))
              }
            }
          }
          val kcal = if (batchObj.has("activeEnergyKcal") && !batchObj.isNull("activeEnergyKcal")) {
            batchObj.optDouble("activeEnergyKcal", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
          } else null
          val durationMin = if (batchObj.has("durationMinutes") && !batchObj.isNull("durationMinutes")) {
            batchObj.optDouble("durationMinutes", Double.NaN).takeIf { it.isFinite() && it > 0.0 }
          } else null
          out.removeAll { it.opId == opId }
          out.add(
            PendingDirectTelemetryOp(
              opId = opId,
              ownerId = ownerId,
              accountGen = accountGen,
              attempts = o.optInt("attempts", 0).coerceAtLeast(0),
              nextAttemptAtMs = o.optLong("nextAttemptAtMs", 0L).coerceAtLeast(0L),
              pendingPhoneHandoff = o.optBoolean("pendingPhoneHandoff", false),
              batch = HeartRateBatch(
                clientId = batchObj.optString("clientId", opId).ifBlank { opId },
                sessionId = sessionId,
                exerciseEntryId = exerciseEntryId,
                samples = samples,
                activeEnergyKcal = kcal,
                durationMinutes = durationMin,
                allowDetachedSync = batchObj.optBoolean("allowDetachedSync", true),
                ownerId = batchObj.optString("ownerId", ownerId).trim().takeIf { it.isNotEmpty() } ?: ownerId
              )
            )
          )
        }
        out
      } catch (_: Throwable) {
        emptyList()
      }
    }

    internal fun recordDirectTelemetryOpsWithEviction(
      existing: List<PendingDirectTelemetryOp>,
      additions: List<PendingDirectTelemetryOp>,
      maxOps: Int = MAX_DIRECT_TELEMETRY_OPS
    ): Pair<List<PendingDirectTelemetryOp>, List<PendingDirectTelemetryOp>> {
      if (additions.isEmpty()) return existing to emptyList()
      val merged = existing.toMutableList()
      for (op in additions) {
        merged.removeAll { it.opId == op.opId }
        merged.add(op)
      }
      val overflow = merged.size - maxOps
      return if (overflow > 0) {
        merged.drop(overflow) to merged.take(overflow)
      } else {
        merged to emptyList()
      }
    }

    internal fun recordDirectTelemetryOps(
      existing: List<PendingDirectTelemetryOp>,
      additions: List<PendingDirectTelemetryOp>,
      maxOps: Int = MAX_DIRECT_TELEMETRY_OPS
    ): List<PendingDirectTelemetryOp> =
      recordDirectTelemetryOpsWithEviction(existing, additions, maxOps).first

    internal fun pruneRetiredDirectTelemetryOps(
      existing: List<PendingDirectTelemetryOp>,
      retiredThroughGeneration: Long
    ): List<PendingDirectTelemetryOp> = existing.filter { it.accountGen > retiredThroughGeneration }

    internal fun chunkBatchForPhoneBridge(
      batch: HeartRateBatch,
      maxSamplesPerChunk: Int = MAX_PHONE_BRIDGE_HR_SAMPLES_PER_BATCH
    ): List<HeartRateBatch> {
      val safeCap = maxSamplesPerChunk.coerceAtLeast(1)
      if (batch.samples.size <= safeCap) {
        return listOf(
          batch.copy(
            allowDetachedSync = true,
            chunkGroupId = null,
            chunkIndex = null,
            chunkCount = null
          )
        )
      }
      val chunks = batch.samples.chunked(safeCap)
      val baseId = batch.clientId.ifBlank { UUID.randomUUID().toString() }
      val totalChunks = chunks.size
      return chunks.mapIndexed { idx, sampleChunk ->
        HeartRateBatch(
          clientId = "${baseId}_chunk_$idx",
          sessionId = batch.sessionId,
          exerciseEntryId = batch.exerciseEntryId,
          samples = sampleChunk,
          activeEnergyKcal = if (idx == 0) batch.activeEnergyKcal else null,
          durationMinutes = if (idx == 0) batch.durationMinutes else null,
          allowDetachedSync = true,
          ownerId = batch.ownerId,
          chunkGroupId = baseId,
          chunkIndex = idx,
          chunkCount = totalChunks
        )
      }
    }

    internal fun runAccountRetirementWorkoutCleanup(
      resetWorkoutStore: () -> Unit,
      resetRecordingStore: () -> Unit,
      resetRunStore: () -> Unit,
      stopWorkoutSensors: () -> Unit,
      stopOngoingService: () -> Unit
    ) {
      resetWorkoutStore()
      resetRecordingStore()
      resetRunStore()
      stopWorkoutSensors()
      stopOngoingService()
    }

    internal fun serializeWorkoutRecoveries(list: List<PendingWorkoutRecovery>): String {
      val arr = JSONArray()
      for (rec in list) {
        arr.put(
          JSONObject()
            .put("ownerId", rec.ownerId)
            .put("presetId", rec.presetId)
            .put("sessionId", rec.sessionId)
            .put("accountGen", rec.accountGen)
            .put("deliveredToPhone", rec.deliveredToPhone)
        )
      }
      return arr.toString()
    }

    internal fun deserializeWorkoutRecoveries(raw: String?): List<PendingWorkoutRecovery> {
      if (raw.isNullOrBlank()) return emptyList()
      return try {
        val arr = JSONArray(raw)
        val out = mutableListOf<PendingWorkoutRecovery>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val ownerId = o.optString("ownerId", "").trim()
          val presetId = o.optString("presetId", "").trim()
          val sessionId = o.optString("sessionId", "").trim()
          val accountGen = o.optLong("accountGen", 0L)
          if (ownerId.isEmpty() || presetId.isEmpty() || sessionId.isEmpty() || accountGen <= 0L) continue
          out.removeAll { it.sessionId == sessionId }
          out.add(
            PendingWorkoutRecovery(
              ownerId = ownerId,
              presetId = presetId,
              sessionId = sessionId,
              accountGen = accountGen,
              deliveredToPhone = o.optBoolean("deliveredToPhone", false)
            )
          )
        }
        out
      } catch (_: Throwable) {
        emptyList()
      }
    }

    internal fun recordWorkoutRecovery(
      existing: List<PendingWorkoutRecovery>,
      recovery: PendingWorkoutRecovery
    ): List<PendingWorkoutRecovery> {
      if (recovery.ownerId.isBlank() || recovery.presetId.isBlank() || recovery.sessionId.isBlank() || recovery.accountGen <= 0L) {
        return existing
      }
      return existing.filterNot {
        it.sessionId == recovery.sessionId ||
          (it.ownerId == recovery.ownerId && it.presetId == recovery.presetId && it.accountGen == recovery.accountGen)
      } + recovery
    }

    internal fun removeWorkoutRecoveryBySession(
      existing: List<PendingWorkoutRecovery>,
      sessionId: String
    ): List<PendingWorkoutRecovery> =
      if (sessionId.isBlank()) existing else existing.filterNot { it.sessionId == sessionId }

    internal fun pruneRetiredWorkoutRecoveries(
      existing: List<PendingWorkoutRecovery>,
      retiredThroughGeneration: Long
    ): List<PendingWorkoutRecovery> = existing.filter { it.accountGen > retiredThroughGeneration }

    internal fun matchingWorkoutRecovery(
      existing: List<PendingWorkoutRecovery>,
      ownerId: String,
      presetId: String,
      currentGen: Long
    ): PendingWorkoutRecovery? = existing.lastOrNull {
      it.ownerId == ownerId && it.presetId == presetId && it.accountGen == currentGen
    }

    internal fun resolveCancelledWaterTapPostAction(
      isWaterIntake: Boolean,
      wasCancelledDuringFlight: Boolean,
      createdEntryId: String?
    ): CancelledWaterTapAction = when {
      !isWaterIntake || !wasCancelledDuringFlight -> CancelledWaterTapAction.APPLY_NORMALLY
      !createdEntryId.isNullOrBlank() -> CancelledWaterTapAction.COMPENSATE_DELETE
      else -> CancelledWaterTapAction.RECONCILE_VIA_REFRESH
    }

    internal fun decideMainDirectOutcome(
      accountMatchesOnMain: Boolean,
      isWaterIntake: Boolean,
      wasCancelledOnMain: Boolean,
      createdEntryId: String?
    ): MainDirectOutcomeDecision? {
      if (!accountMatchesOnMain) return null
      val action = resolveCancelledWaterTapPostAction(
        isWaterIntake = isWaterIntake,
        wasCancelledDuringFlight = wasCancelledOnMain,
        createdEntryId = createdEntryId
      )
      return MainDirectOutcomeDecision(
        shouldApplyOnMain = action != CancelledWaterTapAction.COMPENSATE_DELETE,
        postAction = action
      )
    }

    internal fun isWaterIntakePayloadExpired(
      entryDate: String?,
      localToday: String
    ): Boolean {
      val trimmed = entryDate?.trim().orEmpty()
      return trimmed.isEmpty() || (localToday.isNotBlank() && trimmed != localToday)
    }

    internal fun waterIntakeDataItemPath(clientId: String): String =
      "${PREFIX_WATCH_TO_PHONE}waterIntake/${clientId.replace("/", "_")}"

    internal fun waterTapCancelDataItemKey(ownerId: String, clientId: String, accountGen: Long): String =
      "${accountGen}_${ownerId.replace("/", "_")}_${clientId.replace("/", "_")}"

    internal fun shouldEnqueueDurableWaterTapCancel(
      accountStillCurrent: Boolean,
      liveMessageSucceeded: Boolean
    ): Boolean = accountStillCurrent

    internal fun isWorkoutRecoveryPresent(
      existing: List<PendingWorkoutRecovery>,
      sessionId: String,
      accountGen: Long
    ): Boolean = existing.any { it.sessionId == sessionId && it.accountGen == accountGen }

    internal fun shouldEnqueueWorkoutRecoveryFallback(
      recordStillPresent: Boolean,
      accountGenCurrent: Boolean
    ): Boolean = recordStillPresent && accountGenCurrent

    internal fun shouldCleanupWorkoutRecoveryDataItem(
      queued: Boolean,
      updateResult: WorkoutRecoveryUpdateResult
    ): Boolean = queued && updateResult == WorkoutRecoveryUpdateResult.NOT_FOUND

    internal fun shouldAcceptIncomingWorkoutStart(
      payloadOwnerId: String?,
      payloadAccountGen: Long,
      activeOwnerId: String?,
      currentAccountGen: Long
    ): Boolean {
      val cleanOwner = payloadOwnerId?.trim().orEmpty()
      if (cleanOwner.isNotEmpty() && activeOwnerId != cleanOwner) {
        return false
      }
      if (payloadAccountGen > 0L && payloadAccountGen != currentAccountGen) {
        return false
      }
      return true
    }

    internal fun shouldResendQueuedOnStartup(activeOwnerId: String?): Boolean =
      !activeOwnerId.isNullOrBlank()

    internal fun resolveWorkoutStartSessionId(
      existingRecovery: PendingWorkoutRecovery?,
      generateId: () -> String
    ): String = existingRecovery?.sessionId?.takeIf { it.isNotBlank() } ?: generateId()

    internal fun shouldClearRecoveryAfterFailedBeforeCreate(hadExistingRecovery: Boolean): Boolean =
      !hadExistingRecovery

    private const val WATER_RECONCILE_RETRY_DELAY_MS = 350L
    private const val MAX_WATER_RECONCILE_RETRIES = 5
    private const val MAX_WATER_RECONCILE_BACKOFF_RETRIES = 4
    private val WATER_RECONCILE_BACKOFF_DELAYS_MS = longArrayOf(2_000L, 5_000L, 12_000L, 25_000L)

    internal fun waterReconcileBackoffDelayMs(retryCount: Int): Long {
      val idx = (retryCount - 1).coerceIn(0, WATER_RECONCILE_BACKOFF_DELAYS_MS.lastIndex)
      return WATER_RECONCILE_BACKOFF_DELAYS_MS[idx]
    }

    internal fun shouldClearWorkoutRecoveryAfterPlanStore(
      startGen: Long,
      currentGen: Long,
      expectedOwnerId: String,
      activeOwnerId: String?
    ): Boolean = currentGen == startGen && activeOwnerId == expectedOwnerId

    internal fun shouldRetryPendingWaterReconcileOnNullOrPartial(
      wasRequiredReconcile: Boolean,
      sameAccountAndOwner: Boolean,
      isCredSessionCurrent: Boolean,
      snapshotIsNull: Boolean,
      snapshotSuppliedWater: Boolean
    ): Boolean =
      wasRequiredReconcile &&
        sameAccountAndOwner &&
        isCredSessionCurrent &&
        (snapshotIsNull || !snapshotSuppliedWater)

    internal fun shouldScheduleReplacementWaterReconcile(
      wasRequiredReconcile: Boolean,
      sameAccountAndOwner: Boolean,
      isCredSessionCurrent: Boolean,
      discardedByMutationRevision: Boolean
    ): Boolean = wasRequiredReconcile && sameAccountAndOwner && isCredSessionCurrent && discardedByMutationRevision

    internal fun recordPendingWaterReconcile(
      current: PendingWaterReconcileState,
      ownerId: String,
      accountGen: Long,
      maxRetries: Int = MAX_WATER_RECONCILE_RETRIES
    ): Pair<PendingWaterReconcileState, Boolean> {
      if (ownerId.isBlank() || accountGen <= 0L) return current to false
      val sameTarget = current.ownerId == ownerId && current.accountGen == accountGen
      val nextRetries = if (sameTarget) current.retryCount + 1 else 1
      if (nextRetries > maxRetries) {
        return PendingWaterReconcileState() to false
      }
      return PendingWaterReconcileState(
        ownerId = ownerId,
        accountGen = accountGen,
        retryCount = nextRetries
      ) to true
    }

    internal fun clearPendingWaterReconcileOnComplete(
      current: PendingWaterReconcileState,
      ownerId: String,
      accountGen: Long
    ): PendingWaterReconcileState =
      if (current.ownerId == ownerId && current.accountGen == accountGen) {
        PendingWaterReconcileState()
      } else {
        current
      }

    internal fun clearPendingWaterReconcileOnAccountRetirement(
      current: PendingWaterReconcileState,
      retiredThroughGeneration: Long
    ): PendingWaterReconcileState =
      if (current.isPending && current.accountGen <= retiredThroughGeneration) {
        PendingWaterReconcileState()
      } else {
        current
      }

    internal fun updateExistingWorkoutRecovery(
      existing: List<PendingWorkoutRecovery>,
      sessionId: String,
      accountGen: Long,
      transform: (PendingWorkoutRecovery) -> PendingWorkoutRecovery
    ): List<PendingWorkoutRecovery>? {
      val idx = existing.indexOfFirst { it.sessionId == sessionId && it.accountGen == accountGen }
      if (idx < 0) return null
      val updated = existing.toMutableList()
      updated[idx] = transform(existing[idx])
      return updated
    }

    internal fun replayableWorkoutRecoveries(
      existing: List<PendingWorkoutRecovery>,
      ownerId: String,
      currentGen: Long
    ): List<PendingWorkoutRecovery> = existing.filter {
      it.ownerId == ownerId && it.accountGen == currentGen
    }

    internal fun shouldHoldDependentFastOp(
      payloadType: String,
      hasEarlierUnsettledOp: Boolean
    ): Boolean = (payloadType == "fastStart" || payloadType == "fastEnd") && hasEarlierUnsettledOp

    internal fun shouldDeferFastEndToPhone(
      payloadType: String,
      hasPrecedingPendingStart: Boolean
    ): Boolean = payloadType == "fastEnd" && hasPrecedingPendingStart

    internal fun shouldDeferFastOpToPhone(
      payloadType: String,
      hasEarlierUnsettledOp: Boolean
    ): Boolean = shouldHoldDependentFastOp(payloadType, hasEarlierUnsettledOp)

    internal fun buildUnconfirmedWorkoutRecoveryPayload(
      basePayload: JSONObject,
      sessionId: String,
      accountGen: Long = 0L
    ): JSONObject = JSONObject(basePayload.toString()).apply {
      put("sessionId", sessionId)
      if (accountGen > 0L) put("accountGen", accountGen)
    }

    internal fun resolvePresetWorkoutRetryOutcome(
      initial: PresetWorkoutDirectResult.UnconfirmedCreate,
      retry: PresetWorkoutDirectResult
    ): PresetWorkoutDirectResult = when (retry) {
      is PresetWorkoutDirectResult.Started -> retry
      is PresetWorkoutDirectResult.UnconfirmedCreate -> retry
      PresetWorkoutDirectResult.FailedBeforeCreate -> initial
    }

    internal fun buildDirectSyncNotice(
      domain: String,
      ownerId: String,
      entryDate: String?,
      clientId: String,
      fastStartOutcome: String? = null,
      fastId: String? = null,
      sessionId: String? = null
    ): JSONObject = JSONObject()
      .put("type", "watchDirectSynced")
      .put("domain", domain)
      .put("ownerId", ownerId)
      .apply {
        if (!entryDate.isNullOrEmpty()) put("entryDate", entryDate)
        if (clientId.isNotEmpty()) put("clientId", clientId)
        if (!fastStartOutcome.isNullOrEmpty()) put("fastStartOutcome", fastStartOutcome)
        if (!fastId.isNullOrEmpty()) put("fastId", fastId)
        if (!sessionId.isNullOrEmpty()) put("sessionId", sessionId)
      }

    internal fun shouldApplyLiveRefresh(
      startGen: Long,
      currentGen: Long,
      startRev: Long,
      currentRev: Long,
      expectedOwnerId: String,
      activeOwnerId: String?,
      snapshotOwnerId: String,
      snapshotCredWriteId: Long,
      currentCredWriteId: Long,
      isCredSessionCurrent: Boolean = true
    ): Boolean =
      currentGen == startGen &&
        currentRev == startRev &&
        activeOwnerId == expectedOwnerId &&
        snapshotOwnerId == expectedOwnerId &&
        (snapshotCredWriteId <= 0L || (currentCredWriteId == snapshotCredWriteId && isCredSessionCurrent))

    internal fun shouldHandleDeletedDataPath(path: String): Boolean =
      path == PATH_CONTEXT

    internal fun resolveContextDeleteRevocationGeneration(
      deletedContextGen: Long,
      currentCredGen: Long
    ): Pair<Boolean, Long?> = when {
      deletedContextGen > 0L -> true to deletedContextGen
      currentCredGen > 0L -> false to null
      else -> true to null
    }

    internal fun isStaleDeleteEvent(
      genAtEvent: Long,
      currentGen: Long,
      ctxGenAtEvent: Long,
      currentCtxGen: Long,
      ctxSeqAtEvent: Long,
      currentCtxSeq: Long,
      credGenAtEvent: Long,
      currentCredGen: Long,
      credWriteIdAtEvent: Long = 0L,
      currentCredWriteId: Long = 0L,
      isContextDelete: Boolean = true
    ): Boolean =
      currentGen != genAtEvent ||
        (isContextDelete && (currentCtxGen > ctxGenAtEvent || currentCtxSeq != ctxSeqAtEvent)) ||
        currentCredGen > credGenAtEvent ||
        currentCredWriteId != credWriteIdAtEvent

    internal fun tryAdvanceRefreshSeq(lastApplied: AtomicLong, reqSeq: Long): Boolean {
      while (true) {
        val current = lastApplied.get()
        if (reqSeq <= current) return false
        if (lastApplied.compareAndSet(current, reqSeq)) return true
      }
    }

    @Volatile
    private var INSTANCE: WearSessionManager? = null

    fun getInstance(context: Context): WearSessionManager {
      return INSTANCE ?: synchronized(this) {
        INSTANCE ?: WearSessionManager(context.applicationContext).also { INSTANCE = it }
      }
    }
  }
}

internal class InFlightClientTracker {
  private val lock = Any()
  private val byClientId = mutableMapOf<String, MutableMap<Long, Long>>()

  fun register(clientId: String, opToken: Long, enqueuedGeneration: Long) {
    if (clientId.isEmpty()) return
    synchronized(lock) {
      val tokens = byClientId.getOrPut(clientId) { mutableMapOf() }
      tokens[opToken] = enqueuedGeneration
    }
  }

  fun release(clientId: String, opToken: Long) {
    if (clientId.isEmpty()) return
    synchronized(lock) {
      val tokens = byClientId[clientId] ?: return
      tokens.remove(opToken)
      if (tokens.isEmpty()) {
        byClientId.remove(clientId)
      }
    }
  }

  fun clearRetired(retiredThroughGeneration: Long) {
    synchronized(lock) {
      val iter = byClientId.entries.iterator()
      while (iter.hasNext()) {
        val (_, tokens) = iter.next()
        tokens.entries.removeAll { it.value <= retiredThroughGeneration }
        if (tokens.isEmpty()) {
          iter.remove()
        }
      }
    }
  }

  fun isInFlight(clientId: String): Boolean {
    if (clientId.isEmpty()) return false
    synchronized(lock) {
      return byClientId[clientId]?.isNotEmpty() == true
    }
  }
}

class WearDataListenerService : WearableListenerService() {
  override fun onMessageReceived(event: MessageEvent) {
    super.onMessageReceived(event)
    val raw = String(event.data, StandardCharsets.UTF_8)
    WearSessionManager.getInstance(applicationContext).handleIncomingPayloadString(raw)
  }

  override fun onDataChanged(events: DataEventBuffer) {
    super.onDataChanged(events)
    WearSessionManager.getInstance(applicationContext).onDataChanged(events)
  }
}

enum class WorkoutSensorOwner(val priority: Int) {
  RECORDING(1),
  WORKOUT_SESSION(2),
  WATCH_RUN(3)
}

internal data class SensorAccumulators(
  val accumulatedDistanceMeters: Double = 0.0,
  val accumulatedCalories: Double = 0.0,
  val reportedCalories: Double = 0.0
)

internal object WorkoutSensorArbitrator {
  enum class Decision {
    ACTIVATE,
    DEFERRED,
    STOP_ALL,
    HANDOFF,
    NOOP
  }

  fun selectWinningOwner(activeOwners: Set<WorkoutSensorOwner>): WorkoutSensorOwner? =
    activeOwners.maxByOrNull { it.priority }

  fun shouldApplyStatusUpdate(
    caller: WorkoutSensorOwner,
    activeOwners: Set<WorkoutSensorOwner>
  ): Boolean = selectWinningOwner(activeOwners) == caller

  fun onStartDecision(
    caller: WorkoutSensorOwner,
    activeOwnersBefore: Set<WorkoutSensorOwner>
  ): Decision =
    if (selectWinningOwner(activeOwnersBefore + caller) == caller) {
      Decision.ACTIVATE
    } else {
      Decision.DEFERRED
    }

  fun onStopDecision(
    caller: WorkoutSensorOwner,
    activeOwnersBefore: Set<WorkoutSensorOwner>
  ): Pair<Decision, WorkoutSensorOwner?> {
    val previousWinner = selectWinningOwner(activeOwnersBefore)
    val nextWinner = selectWinningOwner(activeOwnersBefore - caller)
    return when {
      previousWinner != caller -> Pair(Decision.NOOP, previousWinner)
      nextWinner == null -> Pair(Decision.STOP_ALL, null)
      else -> Pair(Decision.HANDOFF, nextWinner)
    }
  }

  /**
   * Returns the previously active owner whose live [SensorAccumulators] should be snapshotted
   * before activating [nextOwner]: only when a different owner was preempted and remains
   * registered, so resuming it on [Decision.HANDOFF] restores exact cumulative totals while a
   * fresh session for the same owner starts cleanly at `0.0`.
   */
  fun ownerToSnapshotOnSwitch(
    currentActiveOwner: WorkoutSensorOwner?,
    nextOwner: WorkoutSensorOwner,
    stillRegisteredOwners: Set<WorkoutSensorOwner>
  ): WorkoutSensorOwner? =
    currentActiveOwner?.takeIf { it != nextOwner && stillRegisteredOwners.contains(it) }
}

class WatchSensorsController(
  private val context: Context,
  private val transport: WearSessionTransport
) {
  private data class PendingTaggedHrSample(
    val exerciseEntryId: String,
    val sample: HeartRateSample
  )

  private data class ActiveSensorRegistration(
    val owner: WorkoutSensorOwner,
    val sessionId: String,
    val exerciseEntryIdProvider: () -> String,
    val enableGps: Boolean,
    val indoorStrideMeters: Double,
    val sendAsRecordingHr: Boolean,
    val suppressPhoneBridgeBatches: Boolean = false,
    val shouldDropPhoneBridgeExercise: (String) -> Boolean = { false },
    val isPaused: Boolean = false,
    val onTelemetryBatch: ((String, List<HeartRateSample>, Double?) -> Unit)? = null,
    val onCaloriesTrimmed: ((String, Double) -> Unit)? = null,
    val ongoingConfig: WorkoutOngoingConfig,
    val onHeartRate: (Double) -> Unit,
    val onCalories: (Double) -> Unit,
    val onDistance: (Double) -> Unit,
    val onLocationPoint: ((Double, Double, Long) -> Unit)?,
    val accumulators: SensorAccumulators = SensorAccumulators(),
    val calorieTracker: ActiveCalorieAccrualTracker = ActiveCalorieAccrualTracker(),
    val hasActivatedOnce: Boolean = false
  )

  private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
  private val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val ownerLock = Any()
  private val activeRegistrations = LinkedHashMap<WorkoutSensorOwner, ActiveSensorRegistration>()
  private var currentActiveOwner: WorkoutSensorOwner? = null

  private var hrListener: SensorEventListener? = null
  private var passiveStepListener: SensorEventListener? = null
  private var indoorStepListener: SensorEventListener? = null
  private var locationListener: LocationListener? = null
  private var batchFlushJob: Job? = null
  private var calorieTickerJob: Job? = null

  private val pendingHrSamples = mutableListOf<PendingTaggedHrSample>()
  private val pendingCaloriesByExercise = LinkedHashMap<String, Double>()
  private var lastLocation: Location? = null
  @Volatile private var accumulatedDistanceMeters = 0.0
  @Volatile private var accumulatedCalories = 0.0
  @Volatile private var reportedCalories = 0.0
  private var latestHrBpm: Double? = null

  private val _gpsAccuracyMeters = MutableStateFlow<Double?>(null)
  val gpsAccuracyMeters: StateFlow<Double?> = _gpsAccuracyMeters.asStateFlow()

  private val _currentSpeedMps = MutableStateFlow(0.0)
  val currentSpeedMps: StateFlow<Double> = _currentSpeedMps.asStateFlow()
  @Volatile private var lastSpeedUpdateMs = 0L

  fun effectiveSpeedMps(staleAfterMs: Long = 5000L): Double =
    if (System.currentTimeMillis() - lastSpeedUpdateMs > staleAfterMs) 0.0 else _currentSpeedMps.value

  fun startPassiveStepCounter(onStepsToday: (Int) -> Unit) {
    if (passiveStepListener != null) return
    val sm = sensorManager ?: return
    val stepSensor = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) ?: return
    val prefs = context.getSharedPreferences("sparky_wear_steps", Context.MODE_PRIVATE)

    val listener = object : SensorEventListener {
      override fun onSensorChanged(event: SensorEvent?) {
        val totalSinceBoot = event?.values?.firstOrNull()?.toInt() ?: return
        val today = CheckInDate.today()
        val savedDate = prefs.getString("baseline_date", null)
        var baseline = prefs.getInt("baseline_value", -1)
        if (savedDate != today || baseline < 0 || totalSinceBoot < baseline) {
          baseline = totalSinceBoot
          prefs.edit()
            .putString("baseline_date", today)
            .putInt("baseline_value", baseline)
            .apply()
        }
        val todaySteps = (totalSinceBoot - baseline).coerceAtLeast(0)
        onStepsToday(todaySteps)
      }

      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }
    try {
      if (sm.registerListener(listener, stepSensor, SensorManager.SENSOR_DELAY_NORMAL)) {
        passiveStepListener = listener
      }
    } catch (_: Throwable) {}
  }

  @SuppressLint("MissingPermission")
  fun startWorkoutSensors(
    owner: WorkoutSensorOwner,
    sessionId: String,
    exerciseEntryIdProvider: () -> String,
    enableGps: Boolean,
    indoorStrideMeters: Double = 0.0,
    sendAsRecordingHr: Boolean = false,
    suppressPhoneBridgeBatches: Boolean = false,
    shouldDropPhoneBridgeExercise: (String) -> Boolean = { false },
    initialPaused: Boolean = false,
    onTelemetryBatch: ((String, List<HeartRateSample>, Double?) -> Unit)? = null,
    onCaloriesTrimmed: ((String, Double) -> Unit)? = null,
    ongoingConfig: WorkoutOngoingConfig = WorkoutOngoingConfig(
      label = context.getString(R.string.workout_new_fallback_title),
      startedAtEpochMs = System.currentTimeMillis()
    ),
    onHeartRate: (Double) -> Unit,
    onCalories: (Double) -> Unit,
    onDistance: (Double) -> Unit,
    onLocationPoint: ((Double, Double, Long) -> Unit)? = null
  ) {
    val registration = ActiveSensorRegistration(
      owner = owner,
      sessionId = sessionId,
      exerciseEntryIdProvider = exerciseEntryIdProvider,
      enableGps = enableGps,
      indoorStrideMeters = indoorStrideMeters,
      sendAsRecordingHr = sendAsRecordingHr,
      suppressPhoneBridgeBatches = suppressPhoneBridgeBatches,
      shouldDropPhoneBridgeExercise = shouldDropPhoneBridgeExercise,
      isPaused = initialPaused,
      onTelemetryBatch = onTelemetryBatch,
      onCaloriesTrimmed = onCaloriesTrimmed,
      ongoingConfig = ongoingConfig,
      onHeartRate = onHeartRate,
      onCalories = onCalories,
      onDistance = onDistance,
      onLocationPoint = onLocationPoint
    )
    val preemptedCallback = synchronized(ownerLock) {
      val decision = WorkoutSensorArbitrator.onStartDecision(owner, activeRegistrations.keys.toSet())
      activeRegistrations[owner] = registration
      if (decision != WorkoutSensorArbitrator.Decision.ACTIVATE) {
        return
      }
      activateRegistrationLocked(registration)
    }
    preemptedCallback?.let { (cb, total) -> cb(total) }
  }

  @SuppressLint("MissingPermission")
  private fun activateRegistrationLocked(
    registration: ActiveSensorRegistration
  ): Pair<(Double) -> Unit, Double>? {
    var preemptedCaloriesCallback: Pair<(Double) -> Unit, Double>? = null
    WorkoutSensorArbitrator.ownerToSnapshotOnSwitch(
      currentActiveOwner = currentActiveOwner,
      nextOwner = registration.owner,
      stillRegisteredOwners = activeRegistrations.keys.toSet()
    )?.let { preemptedOwner ->
      activeRegistrations[preemptedOwner]?.let { existing ->
        // Settle and flush outgoing HR and per-exercise calories before stopping listeners,
        // freezing this owner's calorie tracker without losing settled interval history,
        // snapshotting accumulators, and switching owners.
        flushPendingTelemetryLocked(existing, includeTrailingEnergyOnly = true)?.let { total ->
          preemptedCaloriesCallback = existing.onCalories to total
        }
        existing.calorieTracker.freezeForPreemption()
        activeRegistrations[preemptedOwner] = existing.copy(
          accumulators = SensorAccumulators(
            accumulatedDistanceMeters = accumulatedDistanceMeters,
            accumulatedCalories = accumulatedCalories,
            reportedCalories = reportedCalories
          )
        )
      }
    }
    stopHardwareListenersOnlyLocked()
    currentActiveOwner = registration.owner
    WorkoutSensorForegroundService.start(context, registration.enableGps, registration.ongoingConfig)
    val sessionId = registration.sessionId
    val exerciseEntryIdProvider = registration.exerciseEntryIdProvider
    val enableGps = registration.enableGps
    val indoorStrideMeters = registration.indoorStrideMeters
    val sendAsRecordingHr = registration.sendAsRecordingHr
    val onHeartRate = registration.onHeartRate
    val onCalories = registration.onCalories
    val onDistance = registration.onDistance
    val onLocationPoint = registration.onLocationPoint
    synchronized(pendingHrSamples) {
      pendingHrSamples.clear()
    }
    pendingCaloriesByExercise.clear()
    lastLocation = null
    accumulatedDistanceMeters = registration.accumulators.accumulatedDistanceMeters
    accumulatedCalories = registration.accumulators.accumulatedCalories
    reportedCalories = registration.accumulators.reportedCalories
    latestHrBpm = null
    val monoNowMs = SystemClock.elapsedRealtime()
    if (!registration.hasActivatedOnce) {
      registration.calorieTracker.reset(
        nowMs = monoNowMs,
        isPaused = registration.isPaused,
        exerciseEntryId = exerciseEntryIdProvider()
      )
      activeRegistrations[registration.owner] = registration.copy(hasActivatedOnce = true)
    } else if (!registration.isPaused) {
      // Resuming after preemption: keep pre-preemption settledIntervals intact for delayed pause
      // trims, while anchoring active accrual fresh at `monoNowMs` so preemption time is excluded.
      registration.calorieTracker.onResume(monoNowMs, exerciseEntryIdProvider())
    }
    _gpsAccuracyMeters.value = null
    _currentSpeedMps.value = 0.0
    lastSpeedUpdateMs = 0L

    val sm = sensorManager
    val hasSensorsPerm = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.BODY_SENSORS
    ) == PackageManager.PERMISSION_GRANTED

    if (sm != null && hasSensorsPerm) {
      val hrSensor = sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)
      if (hrSensor != null) {
        val listener = object : SensorEventListener {
          override fun onSensorChanged(event: SensorEvent?) {
            val bpm = event?.values?.firstOrNull()?.toDouble() ?: return
            if (bpm <= 30.0 || bpm >= 240.0) return
            val wallNowMs = System.currentTimeMillis()
            val monoNowMs = SystemClock.elapsedRealtime()
            val iso = ContextPayloadMapper.formatIso(wallNowMs)
            val capturedExerciseEntryId = exerciseEntryIdProvider()
            val settledCalories = synchronized(ownerLock) {
              val liveReg = activeRegistrations[registration.owner]
              val settled = if (currentActiveOwner == registration.owner && liveReg != null) {
                if (latestHrBpm == null) {
                  // Anchor calorie accrual clock when the first valid HR arrives.
                  liveReg.calorieTracker.settle(
                    nowMs = monoNowMs,
                    hrBpm = null,
                    isPaused = liveReg.isPaused,
                    currentExerciseEntryId = capturedExerciseEntryId
                  )
                  null
                } else {
                  // Settle elapsed active time under the previous BPM before replacing
                  // `latestHrBpm` (both on the same exercise and on exercise transitions)
                  // so a sudden BPM jump just before a tick never back-credits the interval.
                  settleActiveCaloriesLocked(
                    registration = liveReg,
                    nowMs = monoNowMs,
                    currentExerciseEntryId = capturedExerciseEntryId
                  )
                }
              } else {
                null
              }
              latestHrBpm = bpm
              settled
            }
            synchronized(pendingHrSamples) {
              pendingHrSamples.add(
                PendingTaggedHrSample(
                  exerciseEntryId = capturedExerciseEntryId,
                  sample = HeartRateSample(t = iso, bpm = bpm)
                )
              )
            }
            transport.sendLiveOnly(
              OutboundPayloads.liveHeartRate(sessionId, capturedExerciseEntryId, bpm, wallNowMs)
            )
            onHeartRate(bpm)
            if (settledCalories != null) {
              onCalories(settledCalories)
            }
          }

          override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
        }
        hrListener = listener
        try {
          sm.registerListener(listener, hrSensor, SensorManager.SENSOR_DELAY_NORMAL)
        } catch (_: Throwable) {}
      }
    }

    batchFlushJob = scope.launch {
      while (isActive) {
        delay(5000)
        val totalCaloriesAfterFlush = synchronized(ownerLock) {
          if (currentActiveOwner == registration.owner) {
            val liveReg = activeRegistrations[registration.owner] ?: return@synchronized null
            flushPendingTelemetryLocked(liveReg, includeTrailingEnergyOnly = false)
          } else {
            null
          }
        }
        if (totalCaloriesAfterFlush != null) {
          onCalories(totalCaloriesAfterFlush)
        }
      }
    }

    calorieTickerJob = scope.launch {
      while (isActive) {
        delay(5000)
        val totalCaloriesAfterTick = synchronized(ownerLock) {
          val liveReg = activeRegistrations[registration.owner]
          if (currentActiveOwner != registration.owner || liveReg == null || liveReg.isPaused) {
            return@synchronized null
          }
          settleActiveCaloriesLocked(liveReg, SystemClock.elapsedRealtime())
        }
        if (totalCaloriesAfterTick != null) {
          onCalories(totalCaloriesAfterTick)
        }
      }
    }

    val hasFineLoc = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.ACCESS_FINE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED

    val lm = locationManager
    if (enableGps && hasFineLoc && lm != null) {
      try {
        val listener = LocationListener { loc ->
          if (loc.hasAccuracy()) {
            _gpsAccuracyMeters.value = loc.accuracy.toDouble()
          }
          val prev = lastLocation
          if (prev != null) {
            val delta = prev.distanceTo(loc).toDouble()
            val dtSec = ((loc.time - prev.time) / 1000.0).coerceAtLeast(0.5)
            _currentSpeedMps.value = if (loc.hasSpeed()) loc.speed.toDouble() else (delta / dtSec)
            lastSpeedUpdateMs = System.currentTimeMillis()
            if (delta in 0.5..100.0) {
              accumulatedDistanceMeters += delta
              onDistance(accumulatedDistanceMeters)
            }
          }
          lastLocation = loc
          onLocationPoint?.invoke(loc.latitude, loc.longitude, loc.time)
        }
        locationListener = listener
        lm.requestLocationUpdates(
          LocationManager.GPS_PROVIDER,
          3000L,
          2f,
          listener,
          Looper.getMainLooper()
        )
      } catch (_: Throwable) {}
    } else if (!enableGps && indoorStrideMeters > 0.0 && sm != null) {
      val stepSensor = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
      if (stepSensor != null) {
        var lastSteps = -1
        var lastStepAtMs = System.currentTimeMillis()
        val sListener = object : SensorEventListener {
          override fun onSensorChanged(event: SensorEvent?) {
            val total = event?.values?.firstOrNull()?.toInt() ?: return
            val nowMs = System.currentTimeMillis()
            if (lastSteps >= 0 && total > lastSteps) {
              val stepDelta = (total - lastSteps).coerceAtMost(30)
              val distDelta = stepDelta * indoorStrideMeters
              val dtSec = ((nowMs - lastStepAtMs) / 1000.0).coerceAtLeast(0.5)
              _currentSpeedMps.value = distDelta / dtSec
              lastSpeedUpdateMs = nowMs
              accumulatedDistanceMeters += distDelta
              onDistance(accumulatedDistanceMeters)
            }
            lastSteps = total
            lastStepAtMs = nowMs
          }

          override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
        }
        indoorStepListener = sListener
        try {
          sm.registerListener(sListener, stepSensor, SensorManager.SENSOR_DELAY_NORMAL)
        } catch (_: Throwable) {}
      }
    }
    return preemptedCaloriesCallback
  }

  private fun stopHardwareListenersOnlyLocked() {
    batchFlushJob?.cancel()
    batchFlushJob = null
    calorieTickerJob?.cancel()
    calorieTickerJob = null

    hrListener?.let { listener ->
      try {
        sensorManager?.unregisterListener(listener)
      } catch (_: Throwable) {}
    }
    hrListener = null

    indoorStepListener?.let { listener ->
      try {
        sensorManager?.unregisterListener(listener)
      } catch (_: Throwable) {}
    }
    indoorStepListener = null

    locationListener?.let { listener ->
      try {
        locationManager?.removeUpdates(listener)
      } catch (_: Throwable) {}
    }
    locationListener = null
    _gpsAccuracyMeters.value = null
    _currentSpeedMps.value = 0.0
    lastSpeedUpdateMs = 0L
  }

  private fun settleActiveCaloriesLocked(
    registration: ActiveSensorRegistration,
    nowMs: Long = SystemClock.elapsedRealtime(),
    currentExerciseEntryId: String = registration.exerciseEntryIdProvider()
  ): Double? {
    val (creditExerciseId, deltaKcal) = registration.calorieTracker.settle(
      nowMs = nowMs,
      hrBpm = latestHrBpm,
      isPaused = registration.isPaused,
      currentExerciseEntryId = currentExerciseEntryId
    )
    if (deltaKcal <= 0.0) return null
    accumulatedCalories += deltaKcal
    if (!registration.sendAsRecordingHr && creditExerciseId != null) {
      pendingCaloriesByExercise[creditExerciseId] =
        (pendingCaloriesByExercise[creditExerciseId] ?: 0.0) + deltaKcal
    }
    return accumulatedCalories
  }

  private fun flushPendingTelemetryLocked(
    registration: ActiveSensorRegistration,
    includeTrailingEnergyOnly: Boolean,
    settleBeforeFlush: Boolean = true
  ): Double? {
    val settledCalories = if (settleBeforeFlush) {
      settleActiveCaloriesLocked(registration)
    } else {
      null
    }
    val drained: List<PendingTaggedHrSample> = synchronized(pendingHrSamples) {
      val copy = pendingHrSamples.toList()
      pendingHrSamples.clear()
      copy
    }
    val drainedEnergyByExercise: Map<String, Double> = if (pendingCaloriesByExercise.isEmpty()) {
      emptyMap()
    } else {
      LinkedHashMap(pendingCaloriesByExercise).also { pendingCaloriesByExercise.clear() }
    }
    if (registration.sendAsRecordingHr) {
      if (drained.isNotEmpty()) {
        reportedCalories = accumulatedCalories
        val clientId = UUID.randomUUID().toString()
        transport.sendMessageOrQueue(
          OutboundPayloads.recordingHeartRate(
            registration.sessionId,
            clientId,
            drained.map { it.sample }
          ),
          "recordingHeartRate"
        )
      }
      return settledCalories
    }
    val slices = mergeTelemetryByExercise(
      samples = drained.map { it.exerciseEntryId to it.sample },
      energyByExercise = drainedEnergyByExercise
    )
    var trailingEnergy: Double? = null
    var trailingEntryId: String? = null
    if (slices.isNotEmpty()) {
      reportedCalories = accumulatedCalories
      for ((entryId, groupSamples, sliceKcal) in slices) {
        registration.onTelemetryBatch?.invoke(entryId, groupSamples, sliceKcal)
      }
    } else if (includeTrailingEnergyOnly) {
      val energyDelta = (accumulatedCalories - reportedCalories).coerceAtLeast(0.0)
      if (energyDelta > 0.0) {
        reportedCalories = accumulatedCalories
        val currentEntryId = registration.exerciseEntryIdProvider()
        trailingEnergy = energyDelta
        trailingEntryId = currentEntryId
        registration.onTelemetryBatch?.invoke(currentEntryId, emptyList(), energyDelta)
      }
    }
    for (
      batch in buildPhoneBridgeBatches(
        sessionId = registration.sessionId,
        slices = slices,
        trailingEnergyKcal = trailingEnergy,
        trailingExerciseEntryId = trailingEntryId,
        suppressPhoneBridgeBatches = registration.suppressPhoneBridgeBatches,
        shouldDropExercise = registration.shouldDropPhoneBridgeExercise
      )
    ) {
      transport.sendHeartRateBatch(batch)
    }
    return settledCalories
  }

  fun stopWorkoutSensors(owner: WorkoutSensorOwner? = null, flush: Boolean = false) {
    val settledCallbacks = mutableListOf<Pair<(Double) -> Unit, Double>>()
    synchronized(ownerLock) {
      if (owner == null) {
        activeRegistrations.clear()
        currentActiveOwner = null
        stopHardwareListenersOnlyLocked()
        synchronized(pendingHrSamples) {
          pendingHrSamples.clear()
        }
        pendingCaloriesByExercise.clear()
        WorkoutSensorForegroundService.stop(context)
        return
      }
      val activeReg = if (flush && currentActiveOwner == owner) activeRegistrations[owner] else null
      val (decision, nextOwner) = WorkoutSensorArbitrator.onStopDecision(
        caller = owner,
        activeOwnersBefore = activeRegistrations.keys.toSet()
      )
      activeRegistrations.remove(owner)
      when (decision) {
        WorkoutSensorArbitrator.Decision.NOOP -> return
        WorkoutSensorArbitrator.Decision.STOP_ALL -> {
          if (activeReg != null) {
            flushPendingTelemetryLocked(activeReg, includeTrailingEnergyOnly = true)?.let { total ->
              settledCallbacks.add(activeReg.onCalories to total)
            }
          } else {
            synchronized(pendingHrSamples) {
              pendingHrSamples.clear()
            }
            pendingCaloriesByExercise.clear()
          }
          currentActiveOwner = null
          stopHardwareListenersOnlyLocked()
          WorkoutSensorForegroundService.stop(context)
        }
        WorkoutSensorArbitrator.Decision.HANDOFF -> {
          if (activeReg != null) {
            flushPendingTelemetryLocked(activeReg, includeTrailingEnergyOnly = true)?.let { total ->
              settledCallbacks.add(activeReg.onCalories to total)
            }
          } else {
            synchronized(pendingHrSamples) {
              pendingHrSamples.clear()
            }
            pendingCaloriesByExercise.clear()
          }
          stopHardwareListenersOnlyLocked()
          val nextRegistration = nextOwner?.let { activeRegistrations[it] }
          if (nextRegistration != null) {
            activateRegistrationLocked(nextRegistration)?.let { settledCallbacks.add(it) }
          } else {
            currentActiveOwner = null
            WorkoutSensorForegroundService.stop(context)
          }
        }
        WorkoutSensorArbitrator.Decision.ACTIVATE,
        WorkoutSensorArbitrator.Decision.DEFERRED -> Unit
      }
    }
    for ((cb, total) in settledCallbacks) {
      cb(total)
    }
  }

  fun setSuppressPhoneBridgeBatches(owner: WorkoutSensorOwner, suppress: Boolean) {
    synchronized(ownerLock) {
      val existing = activeRegistrations[owner] ?: return
      if (existing.suppressPhoneBridgeBatches != suppress) {
        activeRegistrations[owner] = existing.copy(suppressPhoneBridgeBatches = suppress)
      }
    }
  }

  fun notifyActiveExerciseChanged(
    owner: WorkoutSensorOwner,
    exerciseEntryId: String,
    nowMs: Long = SystemClock.elapsedRealtime()
  ) {
    val settledCallback: Pair<(Double) -> Unit, Double>? = synchronized(ownerLock) {
      val existing = activeRegistrations[owner] ?: return@synchronized null
      if (currentActiveOwner != owner || existing.isPaused) return@synchronized null
      if (existing.calorieTracker.lastExerciseEntryId == exerciseEntryId) return@synchronized null
      settleActiveCaloriesLocked(
        registration = existing,
        nowMs = nowMs,
        currentExerciseEntryId = exerciseEntryId
      )?.let { total -> existing.onCalories to total }
    }
    settledCallback?.let { (cb, total) -> cb(total) }
  }

  fun setWorkoutPaused(
    owner: WorkoutSensorOwner,
    paused: Boolean,
    pausedAtMonoMs: Long? = null
  ) {
    var settledCallback: Pair<(Double) -> Unit, Double>? = null
    var onTrimmedCallback: ((String, Double) -> Unit)? = null
    val trimmedToPropagate = mutableListOf<Pair<String, Double>>()
    synchronized(ownerLock) {
      val existing = activeRegistrations[owner] ?: return
      val wasAlreadyPaused = existing.isPaused
      if (wasAlreadyPaused == paused && !(paused && pausedAtMonoMs != null)) return
      val monoNowMs = SystemClock.elapsedRealtime()
      var updatedReg = existing
      if (paused) {
        if (currentActiveOwner == owner) {
          // Settle exact pre-pause active elapsed time up to `pausedAtMonoMs` (or trim any
          // already-settled post-pause intervals when a phone pause arrives late), then flush.
          val settlement = existing.calorieTracker.onPause(
            nowMs = monoNowMs,
            hrBpm = latestHrBpm,
            currentExerciseEntryId = existing.exerciseEntryIdProvider(),
            pauseCutoffMs = pausedAtMonoMs
          )
          if (settlement.creditKcal > 0.0) {
            accumulatedCalories += settlement.creditKcal
            if (!existing.sendAsRecordingHr && settlement.creditExerciseId != null) {
              pendingCaloriesByExercise[settlement.creditExerciseId] =
                (pendingCaloriesByExercise[settlement.creditExerciseId] ?: 0.0) + settlement.creditKcal
            }
            settledCallback = existing.onCalories to accumulatedCalories
          }
          if (settlement.totalTrimmedKcal > 0.0) {
            accumulatedCalories = (accumulatedCalories - settlement.totalTrimmedKcal).coerceAtLeast(0.0)
            reportedCalories = minOf(reportedCalories, accumulatedCalories)
            onTrimmedCallback = existing.onCaloriesTrimmed
            for ((entryId, trimKcal) in settlement.trimmedByExercise) {
              val pending = pendingCaloriesByExercise[entryId] ?: 0.0
              val deductedFromPending = minOf(pending, trimKcal)
              val remainingPending = pending - deductedFromPending
              if (remainingPending > 1e-9) {
                pendingCaloriesByExercise[entryId] = remainingPending
              } else {
                pendingCaloriesByExercise.remove(entryId)
              }
              val alreadyFlushedTrim = trimKcal - deductedFromPending
              if (alreadyFlushedTrim > 1e-9) {
                trimmedToPropagate.add(entryId to alreadyFlushedTrim)
              }
            }
            settledCallback = existing.onCalories to accumulatedCalories
          }
          if (!wasAlreadyPaused) {
            flushPendingTelemetryLocked(
              existing,
              includeTrailingEnergyOnly = true,
              settleBeforeFlush = false
            )
          }
        } else {
          // Owner is currently preempted: apply `pausedAtMonoMs` to its preserved tracker with
          // `hrBpm = null` so pre-preemption intervals after the cutoff are trimmed accurately
          // without accruing any time during another owner's active window.
          val settlement = existing.calorieTracker.onPause(
            nowMs = monoNowMs,
            hrBpm = null,
            currentExerciseEntryId = existing.exerciseEntryIdProvider(),
            pauseCutoffMs = pausedAtMonoMs
          )
          if (settlement.totalTrimmedKcal > 0.0) {
            val nextAccum = (existing.accumulators.accumulatedCalories - settlement.totalTrimmedKcal)
              .coerceAtLeast(0.0)
            val nextReported = minOf(existing.accumulators.reportedCalories, nextAccum)
            updatedReg = existing.copy(
              accumulators = existing.accumulators.copy(
                accumulatedCalories = nextAccum,
                reportedCalories = nextReported
              )
            )
            onTrimmedCallback = existing.onCaloriesTrimmed
            for ((entryId, trimKcal) in settlement.trimmedByExercise) {
              if (trimKcal > 1e-9) {
                trimmedToPropagate.add(entryId to trimKcal)
              }
            }
            settledCallback = existing.onCalories to nextAccum
          }
        }
      } else if (wasAlreadyPaused) {
        if (currentActiveOwner == owner) {
          existing.calorieTracker.onResume(monoNowMs, existing.exerciseEntryIdProvider())
        } else {
          existing.calorieTracker.markResumedWhilePreempted()
        }
      }
      if (wasAlreadyPaused != paused || updatedReg !== existing) {
        activeRegistrations[owner] = updatedReg.copy(isPaused = paused)
      }
    }
    for ((entryId, trimKcal) in trimmedToPropagate) {
      onTrimmedCallback?.invoke(entryId, trimKcal)
    }
    settledCallback?.let { (cb, total) -> cb(total) }
  }

  fun updateWorkoutOngoingStatus(owner: WorkoutSensorOwner, ongoingConfig: WorkoutOngoingConfig) {
    synchronized(ownerLock) {
      val existing = activeRegistrations[owner]
      if (existing != null) {
        activeRegistrations[owner] = existing.copy(ongoingConfig = ongoingConfig)
      }
      if (!WorkoutSensorArbitrator.shouldApplyStatusUpdate(owner, activeRegistrations.keys.toSet())) {
        return
      }
      WorkoutSensorForegroundService.updateStatus(context, ongoingConfig)
    }
  }

  companion object {
    internal fun mergeTelemetryByExercise(
      samples: List<Pair<String, HeartRateSample>>,
      energyByExercise: Map<String, Double>
    ): List<Triple<String, List<HeartRateSample>, Double?>> {
      val grouped = LinkedHashMap<String, MutableList<HeartRateSample>>()
      for ((entryId, sample) in samples) {
        grouped.getOrPut(entryId) { mutableListOf() }.add(sample)
      }
      val orderedKeys = LinkedHashSet<String>()
      for ((entryId, kcal) in energyByExercise) {
        if (kcal.isFinite() && kcal > 0.0) {
          orderedKeys.add(entryId)
        }
      }
      orderedKeys.addAll(grouped.keys)
      return orderedKeys.mapNotNull { entryId ->
        val groupSamples = grouped[entryId]?.toList().orEmpty()
        val kcal = energyByExercise[entryId]?.takeIf { it.isFinite() && it > 0.0 }
        if (groupSamples.isEmpty() && kcal == null) null
        else Triple(entryId, groupSamples, kcal)
      }
    }

    internal fun buildPhoneBridgeBatches(
      sessionId: String,
      slices: List<Triple<String, List<HeartRateSample>, Double?>>,
      trailingEnergyKcal: Double?,
      trailingExerciseEntryId: String?,
      suppressPhoneBridgeBatches: Boolean,
      shouldDropExercise: (String) -> Boolean,
      idGenerator: () -> String = { UUID.randomUUID().toString() }
    ): List<HeartRateBatch> {
      if (suppressPhoneBridgeBatches) return emptyList()
      if (slices.isNotEmpty()) {
        return slices.mapNotNull { (entryId, groupSamples, sliceKcal) ->
          if (shouldDropExercise(entryId)) return@mapNotNull null
          HeartRateBatch(
            clientId = idGenerator(),
            sessionId = sessionId,
            exerciseEntryId = entryId,
            samples = groupSamples,
            activeEnergyKcal = sliceKcal?.takeIf { it.isFinite() && it > 0.0 }
          )
        }
      }
      val energyDelta = trailingEnergyKcal?.takeIf { it.isFinite() && it > 0.0 } ?: return emptyList()
      val currentEntryId = trailingExerciseEntryId ?: return emptyList()
      if (shouldDropExercise(currentEntryId)) return emptyList()
      return listOf(
        HeartRateBatch(
          clientId = idGenerator(),
          sessionId = sessionId,
          exerciseEntryId = currentEntryId,
          samples = emptyList(),
          activeEnergyKcal = energyDelta
        )
      )
    }
  }
}

/**
 * Metadata rendered in the active workout notification and Wear OS [OngoingActivity] chip.
 */
data class WorkoutOngoingConfig(
  val label: String,
  val startedAtEpochMs: Long,
  val isPaused: Boolean = false,
  val excludedPausedMs: Long = 0L
)

class WorkoutSensorForegroundService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.action == ACTION_STOP) {
      stopForegroundService(startId)
      return START_NOT_STICKY
    }
    val enableGpsFromIntent = intent.getBooleanExtra(EXTRA_ENABLE_GPS, false)
    val intentGeneration = intent.getLongExtra(EXTRA_SESSION_GENERATION, -1L)
    val requiresForeground = intent.getBooleanExtra(EXTRA_REQUIRES_FOREGROUND, true)
    val snapshot = synchronized(stateLock) {
      pendingStartCount = (pendingStartCount - 1).coerceAtLeast(0)
      val cfg = activeOngoingConfig
      if (isSupersededStartCommand(intentGeneration, cfg != null, sessionGeneration) || cfg == null) {
        null
      } else {
        ActiveSessionSnapshot(activeEnableGps, cfg, sessionGeneration)
      }
    }
    if (snapshot == null) {
      // stop() ran or a newer workout superseded this queued service start before
      // onStartCommand() fired. Only perform the brief startForeground() handshake when the
      // caller had to use startForegroundService() (so Android never throws
      // ForegroundServiceDidNotStartInTimeException), using a generic non-session notification
      // so retired account labels are never briefly displayed, then tear down when no newer start
      // is pending and re-post any replacement fallback workout notification.
      val transientPromoted = if (requiresForeground) {
        completeTransientForegroundHandshake(
          config = null,
          computedFgsType = computeForegroundServiceTypes(this, enableGpsFromIntent)
        )
      } else {
        false
      }
      var wasPreviouslyPromoted = false
      val (shouldTeardownSuperseded, fallbackSnapshot) = synchronized(stateLock) {
        if (pendingStartCount > 0) {
          Pair(false, null)
        } else {
          wasPreviouslyPromoted = isForegroundPromoted
          isForegroundPromoted = false
          val cfg = activeOngoingConfig
          val fallback = if (cfg != null && shouldRepostFallbackAfterTeardown(
              hasActiveConfig = true,
              isPromoted = false,
              pendingStartCount = 0
            )
          ) {
            ActiveSessionSnapshot(activeEnableGps, cfg, sessionGeneration)
          } else {
            null
          }
          Pair(true, fallback)
        }
      }
      if (shouldTeardownSuperseded) {
        releaseWakeLock()
        if (transientPromoted || wasPreviouslyPromoted) {
          try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
          } catch (_: Throwable) {}
        }
        synchronized(stateLock) {
          if (activeOngoingConfig == null) {
            try {
              NotificationManagerCompat.from(applicationContext).cancel(NOTIFICATION_ID)
            } catch (_: Throwable) {}
          }
        }
        stopSelf(startId)
        if (fallbackSnapshot != null) {
          postFallbackOngoingNotification(
            applicationContext,
            fallbackSnapshot.config,
            fallbackSnapshot.generation
          )
        }
      }
      return START_NOT_STICKY
    }
    if (!promoteToForeground(snapshot.enableGps, snapshot.config, snapshot.generation, startId, requiresForeground)) {
      return START_NOT_STICKY
    }
    val stillActive = synchronized(stateLock) {
      val active = isOngoingSessionActive(
        activeOngoingConfig != null,
        snapshot.generation,
        sessionGeneration
      )
      if (active) {
        isForegroundPromoted = true
      }
      active
    }
    if (!stillActive) {
      stopForegroundService(startId)
      return START_NOT_STICKY
    }
    acquireWakeLock()
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int) {
    handleShortServiceTimeout(startId)
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    handleShortServiceTimeout(startId)
  }

  private fun handleShortServiceTimeout(startId: Int) {
    val fallbackSnapshot = synchronized(stateLock) {
      isForegroundPromoted = false
      val cfg = activeOngoingConfig
      if (cfg != null && pendingStartCount == 0) {
        ActiveSessionSnapshot(activeEnableGps, cfg, sessionGeneration)
      } else {
        null
      }
    }
    releaseWakeLock()
    try {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    } catch (_: Throwable) {}
    stopSelf(startId)
    if (fallbackSnapshot != null) {
      postFallbackOngoingNotification(
        applicationContext,
        fallbackSnapshot.config,
        fallbackSnapshot.generation
      )
    }
  }

  override fun onDestroy() {
    releaseWakeLock()
    val fallbackSnapshot = synchronized(stateLock) {
      isForegroundPromoted = false
      val cfg = activeOngoingConfig
      if (cfg != null && shouldRepostFallbackAfterTeardown(
          hasActiveConfig = true,
          isPromoted = false,
          pendingStartCount = pendingStartCount
        )
      ) {
        ActiveSessionSnapshot(activeEnableGps, cfg, sessionGeneration)
      } else {
        null
      }
    }
    if (fallbackSnapshot != null) {
      postFallbackOngoingNotification(
        applicationContext,
        fallbackSnapshot.config,
        fallbackSnapshot.generation
      )
    }
    super.onDestroy()
  }

  private fun completeTransientForegroundHandshake(
    config: WorkoutOngoingConfig?,
    computedFgsType: Int
  ): Boolean {
    val primaryType = transientHandshakeForegroundType(Build.VERSION.SDK_INT, computedFgsType)
    runCatching { ensureNotificationChannel(this) }
    val notification = if (config != null) {
      runCatching { buildWorkoutNotification(this, config) }
        .getOrElse { buildMinimalTransientNotification(this) }
    } else {
      buildMinimalTransientNotification(this)
    }
    return try {
      try {
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, primaryType)
        true
      } catch (t: Throwable) {
        if (
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
          primaryType != ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
        ) {
          ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
          )
          true
        } else {
          throw t
        }
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun demoteAndFallback(
    ongoingConfig: WorkoutOngoingConfig,
    generation: Long,
    startId: Int,
    requiresForeground: Boolean
  ) {
    var wasPreviouslyPromoted = false
    val shouldSelfStop = synchronized(stateLock) {
      wasPreviouslyPromoted = isForegroundPromoted
      if (sessionGeneration == generation) {
        isForegroundPromoted = false
      }
      pendingStartCount == 0
    }
    val transientPromoted = if (requiresForeground) {
      // Fulfill Android's startForegroundService() contract via a transient SHORT_SERVICE
      // handshake and immediately demote so the service never stays running as SHORT_SERVICE.
      completeTransientForegroundHandshake(
        config = ongoingConfig,
        computedFgsType = 0
      )
    } else {
      false
    }
    if (transientPromoted || wasPreviouslyPromoted) {
      try {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      } catch (_: Throwable) {}
    }
    releaseWakeLock()
    if (shouldSelfStop) {
      stopSelf(startId)
    }
    postFallbackOngoingNotification(applicationContext, ongoingConfig, generation)
  }

  private fun promoteToForeground(
    enableGps: Boolean,
    ongoingConfig: WorkoutOngoingConfig,
    generation: Long,
    startId: Int,
    requiresForeground: Boolean
  ): Boolean {
    return try {
      val fgsType = computeForegroundServiceTypes(this, enableGps)
      if (!canStartForegroundService(Build.VERSION.SDK_INT, fgsType)) {
        demoteAndFallback(ongoingConfig, generation, startId, requiresForeground)
        return false
      }
      ensureNotificationChannel(this)
      val notification = buildWorkoutNotification(this, ongoingConfig)
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
      true
    } catch (_: Throwable) {
      // On API 34+, startForeground can still throw SecurityException if permissions or system
      // toggles change mid-flight. Satisfy any pending startForegroundService() contract via a
      // transient SHORT_SERVICE handshake, demote immediately, and preserve the OngoingActivity
      // chip via direct notification while this workout session remains active.
      demoteAndFallback(ongoingConfig, generation, startId, requiresForeground)
      false
    }
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      wakeLock = pm.newWakeLock(
        PowerManager.PARTIAL_WAKE_LOCK,
        "SparkyFitness:WearWorkoutSensors"
      ).apply {
        setReferenceCounted(false)
        acquire(4 * 60 * 60 * 1000L)
      }
    } catch (_: Throwable) {}
  }

  private fun releaseWakeLock() {
    try {
      wakeLock?.let { if (it.isHeld) it.release() }
    } catch (_: Throwable) {}
    wakeLock = null
  }

  private fun stopForegroundService(startId: Int? = null) {
    val (shouldDemote, shouldSelfStop) = synchronized(stateLock) {
      if (activeOngoingConfig != null) {
        Pair(false, false)
      } else {
        isForegroundPromoted = false
        Pair(true, pendingStartCount == 0)
      }
    }
    if (!shouldDemote) return
    releaseWakeLock()
    try {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    } catch (_: Throwable) {}
    synchronized(stateLock) {
      if (activeOngoingConfig == null) {
        try {
          NotificationManagerCompat.from(applicationContext).cancel(NOTIFICATION_ID)
        } catch (_: Throwable) {}
      }
    }
    if (shouldSelfStop) {
      if (startId != null) {
        stopSelf(startId)
      } else {
        stopSelf()
      }
    }
  }

  internal enum class ForegroundState {
    IDLE,
    PENDING,
    PROMOTED
  }

  private data class ActiveSessionSnapshot(
    val enableGps: Boolean,
    val config: WorkoutOngoingConfig,
    val generation: Long
  )

  companion object {
    internal const val CHANNEL_ID = "sparky_wear_workout_channel"
    internal const val NOTIFICATION_ID = 3052
    private const val ACTION_START = "com.sparkyapps.sparkyfitness.wear.START_SENSORS"
    private const val ACTION_STOP = "com.sparkyapps.sparkyfitness.wear.STOP_SENSORS"
    private const val EXTRA_ENABLE_GPS = "enable_gps"
    private const val EXTRA_SESSION_GENERATION = "ongoing_session_generation"
    private const val EXTRA_REQUIRES_FOREGROUND = "ongoing_requires_foreground"

    private val stateLock = Any()
    private var activeEnableGps: Boolean = false
    private var activeOngoingConfig: WorkoutOngoingConfig? = null
    private var sessionGeneration: Long = 0L
    private var pendingStartCount: Int = 0
    private var isForegroundPromoted: Boolean = false

    internal fun resolveForegroundState(
      pendingStartCount: Int,
      isPromoted: Boolean
    ): ForegroundState = when {
      pendingStartCount > 0 -> ForegroundState.PENDING
      isPromoted -> ForegroundState.PROMOTED
      else -> ForegroundState.IDLE
    }

    /**
     * Only call `Context.stopService()` once the service has completed `startForeground()`.
     * Calling `stopService()` while a `startForegroundService()` promotion is still `PENDING`
     * can tear down the unpromoted service record on Android 12–15 and trigger
     * `ForegroundServiceDidNotStartInTimeException`; when `PENDING`, `onStartCommand()` observes
     * `activeOngoingConfig == null`, completes the brief `startForeground()` handshake, and stops.
     */
    internal fun shouldStopServiceDirectly(foregroundState: ForegroundState): Boolean =
      foregroundState == ForegroundState.PROMOTED

    internal fun isSupersededStartCommand(
      intentGeneration: Long,
      hasActiveConfig: Boolean,
      currentGeneration: Long
    ): Boolean = !hasActiveConfig || (intentGeneration >= 0L && intentGeneration != currentGeneration)

    internal fun shouldRepostFallbackAfterTeardown(
      hasActiveConfig: Boolean,
      isPromoted: Boolean,
      pendingStartCount: Int
    ): Boolean = hasActiveConfig && !isPromoted && pendingStartCount == 0

    internal fun shouldRetryForegroundPromotion(
      hasActiveConfig: Boolean,
      foregroundState: ForegroundState,
      canStartFgs: Boolean
    ): Boolean = hasActiveConfig && foregroundState == ForegroundState.IDLE && canStartFgs

    internal fun isOngoingSessionActive(
      hasActiveConfig: Boolean,
      expectedGeneration: Long,
      currentGeneration: Long
    ): Boolean = hasActiveConfig && expectedGeneration == currentGeneration

    /**
     * Converts a wall-clock workout start timestamp (`System.currentTimeMillis()`) into the
     * monotonic `SystemClock.elapsedRealtime()` origin expected by [Status.StopwatchPart],
     * accounting for excluded pause durations and future wall-clock skew while preserving
     * signed pre-boot origins (supported by `wear-ongoing` `TimerStatusPart`).
     */
    internal fun computeElapsedRealtimeStartMs(
      startedAtEpochMs: Long,
      nowEpochMs: Long,
      nowElapsedRealtimeMs: Long,
      excludedPausedMs: Long = 0L
    ): Long {
      val safeNowElapsed = nowElapsedRealtimeMs.coerceAtLeast(0L)
      if (startedAtEpochMs <= 0L) return safeNowElapsed
      val safeExcluded = excludedPausedMs.coerceAtLeast(0L)
      val effectiveElapsedMs = (nowEpochMs - startedAtEpochMs - safeExcluded).coerceAtLeast(0L)
      return safeNowElapsed - effectiveElapsedMs
    }

    internal fun computeForegroundServiceTypes(
      sdkInt: Int,
      enableGps: Boolean,
      hasBodySensors: Boolean,
      hasActivityRecognition: Boolean,
      hasFineLocation: Boolean,
      hasCoarseLocation: Boolean,
      isLocationEnabled: Boolean = true
    ): Int {
      if (sdkInt < Build.VERSION_CODES.Q) return 0
      var fgsType = 0
      val hasSensors = hasBodySensors || hasActivityRecognition
      if (hasSensors && sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
      }
      val hasLocation = hasFineLocation || hasCoarseLocation
      if (enableGps && hasLocation && isLocationEnabled) {
        fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
      }
      return fgsType
    }

    fun computeForegroundServiceTypes(context: Context, enableGps: Boolean): Int {
      val appCtx = context.applicationContext
      val hasBodySensors = ContextCompat.checkSelfPermission(
        appCtx,
        Manifest.permission.BODY_SENSORS
      ) == PackageManager.PERMISSION_GRANTED
      val hasActivityRecognition = ContextCompat.checkSelfPermission(
        appCtx,
        Manifest.permission.ACTIVITY_RECOGNITION
      ) == PackageManager.PERMISSION_GRANTED
      val hasFineLocation = ContextCompat.checkSelfPermission(
        appCtx,
        Manifest.permission.ACCESS_FINE_LOCATION
      ) == PackageManager.PERMISSION_GRANTED
      val hasCoarseLocation = ContextCompat.checkSelfPermission(
        appCtx,
        Manifest.permission.ACCESS_COARSE_LOCATION
      ) == PackageManager.PERMISSION_GRANTED
      val locationManager = appCtx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      val isLocationEnabled = locationManager != null &&
        LocationManagerCompat.isLocationEnabled(locationManager)
      return computeForegroundServiceTypes(
        sdkInt = Build.VERSION.SDK_INT,
        enableGps = enableGps,
        hasBodySensors = hasBodySensors,
        hasActivityRecognition = hasActivityRecognition,
        hasFineLocation = hasFineLocation,
        hasCoarseLocation = hasCoarseLocation,
        isLocationEnabled = isLocationEnabled
      )
    }

    /**
     * On Android 14+ (API 34+), starting a foreground service declared with `health|location`
     * without any granted qualifying permission (`fgsType == 0`) fails with a FGS type/security
     * exception. Calling `startForegroundService()` without promoting to foreground also triggers
     * `ForegroundServiceDidNotStartInTimeException`, so callers must gate on this helper first.
     */
    internal fun canStartForegroundService(sdkInt: Int, fgsType: Int): Boolean =
      sdkInt < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || fgsType != 0

    /**
     * Resolves the foreground service type to pass to `ServiceCompat.startForeground()` for a
     * transient `startForegroundService()` handshake when no long-running workout FGS type
     * (`health` / `location`) is available on API 34+ (e.g. Location Services turned off
     * mid-IPC). Returns [ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE] on API 34+ so
     * Android's foreground-start contract is fulfilled before immediately demoting and stopping.
     */
    internal fun transientHandshakeForegroundType(sdkInt: Int, computedFgsType: Int): Int =
      when {
        computedFgsType != 0 -> computedFgsType
        sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ->
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
        else -> 0
      }

    @StringRes
    internal fun ongoingContentDescriptionRes(isPaused: Boolean): Int =
      if (isPaused) {
        R.string.ongoing_activity_workout_paused_cd
      } else {
        R.string.ongoing_activity_workout_cd
      }

    @StringRes
    internal fun workoutNotificationTextRes(isPaused: Boolean): Int =
      if (isPaused) {
        R.string.notification_workout_paused
      } else {
        R.string.notification_recording_workout
      }

    internal fun canPostNotifications(
      sdkInt: Int,
      hasPostNotificationsPermission: Boolean
    ): Boolean = sdkInt < Build.VERSION_CODES.TIRAMISU || hasPostNotificationsPermission

    private fun canPostNotifications(context: Context): Boolean {
      val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ContextCompat.checkSelfPermission(
          context,
          Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
      } else {
        true
      }
      return canPostNotifications(Build.VERSION.SDK_INT, granted)
    }

    private fun ensureNotificationChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ?: return
      val channel = NotificationChannel(
        CHANNEL_ID,
        context.getString(R.string.notification_channel_workout_tracking),
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        setShowBadge(false)
      }
      nm.createNotificationChannel(channel)
    }

    private fun buildOngoingStatus(context: Context, config: WorkoutOngoingConfig): Status {
      val safeLabel = config.label.takeIf { it.isNotBlank() }
        ?: context.getString(R.string.workout_new_fallback_title)
      return if (config.isPaused) {
        Status.Builder()
          .addTemplate("#type# · #state#")
          .addTemplate("#state#")
          .addPart("type", Status.TextPart(safeLabel))
          .addPart("state", Status.TextPart(context.getString(R.string.workout_new_paused)))
          .build()
      } else {
        val elapsedStartMs = computeElapsedRealtimeStartMs(
          startedAtEpochMs = config.startedAtEpochMs,
          nowEpochMs = System.currentTimeMillis(),
          nowElapsedRealtimeMs = SystemClock.elapsedRealtime(),
          excludedPausedMs = config.excludedPausedMs
        )
        Status.Builder()
          .addTemplate("#type# #time#")
          .addTemplate("#time#")
          .addPart("type", Status.TextPart(safeLabel))
          .addPart("time", Status.StopwatchPart(elapsedStartMs))
          .build()
      }
    }

    /**
     * Minimal non-session notification used solely to satisfy Android's transient
     * `startForegroundService()` handshake on retired/superseded commands or when constructing
     * the full OngoingActivity notification fails—never includes workout labels or actions.
     */
    private fun buildMinimalTransientNotification(context: Context): Notification {
      val appCtx = context.applicationContext
      return NotificationCompat.Builder(appCtx, CHANNEL_ID)
        .setContentTitle(appCtx.getString(R.string.app_name))
        .setContentText(appCtx.getString(R.string.notification_recording_workout))
        .setSmallIcon(R.drawable.ic_tile_exercise)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .build()
    }

    private fun buildWorkoutNotification(
      context: Context,
      config: WorkoutOngoingConfig
    ): Notification {
      val appCtx = context.applicationContext
      val safeLabel = config.label.takeIf { it.isNotBlank() }
        ?: appCtx.getString(R.string.workout_new_fallback_title)
      val launchIntent = Intent(appCtx, MainActivity::class.java).apply {
        putExtra("target_page", WatchPage.WORKOUT.key)
        addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val touchPendingIntent = PendingIntent.getActivity(
        appCtx,
        NOTIFICATION_ID,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      val contentText = if (config.isPaused) {
        appCtx.getString(workoutNotificationTextRes(isPaused = true), safeLabel)
      } else {
        appCtx.getString(workoutNotificationTextRes(isPaused = false))
      }
      // Redacted lock-screen version avoids exposing custom user-defined workout names when
      // the watch is configured to hide sensitive notification content while locked.
      val publicNotification = NotificationCompat.Builder(appCtx, CHANNEL_ID)
        .setContentTitle(appCtx.getString(R.string.app_name))
        .setContentText(appCtx.getString(R.string.notification_recording_workout))
        .setSmallIcon(R.drawable.ic_tile_exercise)
        .setOngoing(true)
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .build()

      val notificationBuilder = NotificationCompat.Builder(appCtx, CHANNEL_ID)
        .setContentTitle(appCtx.getString(R.string.app_name))
        .setContentText(contentText)
        .setSmallIcon(R.drawable.ic_tile_exercise)
        .setContentIntent(touchPendingIntent)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(publicNotification)

      val ongoingActivity = OngoingActivity.Builder(appCtx, NOTIFICATION_ID, notificationBuilder)
        .setStaticIcon(R.drawable.ic_tile_exercise)
        .setTouchIntent(touchPendingIntent)
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)
        .setContentDescription(appCtx.getString(ongoingContentDescriptionRes(config.isPaused), safeLabel))
        .setStatus(buildOngoingStatus(appCtx, config))
        .build()
      ongoingActivity.apply(appCtx)

      return notificationBuilder.build()
    }

    @SuppressLint("MissingPermission")
    private fun postFallbackOngoingNotification(
      appCtx: Context,
      config: WorkoutOngoingConfig,
      generation: Long
    ) {
      if (!canPostNotifications(appCtx)) return
      try {
        ensureNotificationChannel(appCtx)
        val notification = buildWorkoutNotification(appCtx, config)
        synchronized(stateLock) {
          if (!isOngoingSessionActive(activeOngoingConfig != null, generation, sessionGeneration)) {
            return
          }
          NotificationManagerCompat.from(appCtx).notify(NOTIFICATION_ID, notification)
        }
      } catch (_: Throwable) {}
    }

    fun start(
      context: Context,
      enableGps: Boolean,
      ongoingConfig: WorkoutOngoingConfig = WorkoutOngoingConfig(
        label = context.applicationContext.getString(R.string.workout_new_fallback_title),
        startedAtEpochMs = System.currentTimeMillis()
      )
    ) {
      startInternal(
        appCtx = context.applicationContext,
        enableGps = enableGps,
        ongoingConfig = ongoingConfig,
        retryOnlyForGeneration = null
      )
    }

    private fun startInternal(
      appCtx: Context,
      enableGps: Boolean,
      ongoingConfig: WorkoutOngoingConfig,
      retryOnlyForGeneration: Long?
    ) {
      val fgsType = computeForegroundServiceTypes(appCtx, enableGps)
      val canStartFgs = canStartForegroundService(Build.VERSION.SDK_INT, fgsType)
      val generation: Long
      var stopStalePromotedService = false
      synchronized(stateLock) {
        if (retryOnlyForGeneration != null) {
          val fgState = resolveForegroundState(pendingStartCount, isForegroundPromoted)
          if (
            !isOngoingSessionActive(activeOngoingConfig != null, retryOnlyForGeneration, sessionGeneration) ||
            !shouldRetryForegroundPromotion(hasActiveConfig = true, foregroundState = fgState, canStartFgs = canStartFgs)
          ) {
            return
          }
        }
        sessionGeneration += 1L
        generation = sessionGeneration
        activeEnableGps = enableGps
        activeOngoingConfig = ongoingConfig
        if (canStartFgs) {
          pendingStartCount += 1
        } else if (shouldStopServiceDirectly(resolveForegroundState(pendingStartCount, isForegroundPromoted))) {
          isForegroundPromoted = false
          stopStalePromotedService = true
        }
      }
      if (canStartFgs) {
        try {
          val intent = Intent(appCtx, WorkoutSensorForegroundService::class.java).apply {
            action = ACTION_START
            putExtra(EXTRA_ENABLE_GPS, enableGps)
            putExtra(EXTRA_SESSION_GENERATION, generation)
            putExtra(EXTRA_REQUIRES_FOREGROUND, false)
          }
          val started = try {
            // Prefer startService() when foregrounded so there is no fgRequired crash if a
            // qualifying toggle (e.g. Location Services) changes before onStartCommand(); the
            // service still promotes via ServiceCompat.startForeground() in onStartCommand().
            appCtx.startService(intent)
          } catch (_: IllegalStateException) {
            // App is backgrounded on Android 8+: retry via startForegroundService().
            intent.putExtra(EXTRA_REQUIRES_FOREGROUND, true)
            appCtx.startForegroundService(intent)
          }
          if (started != null) {
            return
          }
          synchronized(stateLock) {
            pendingStartCount = (pendingStartCount - 1).coerceAtLeast(0)
          }
        } catch (_: Throwable) {
          synchronized(stateLock) {
            pendingStartCount = (pendingStartCount - 1).coerceAtLeast(0)
          }
          // Fall through to direct OngoingActivity notification if service start fails.
        }
      } else if (stopStalePromotedService) {
        try {
          appCtx.stopService(Intent(appCtx, WorkoutSensorForegroundService::class.java))
        } catch (_: Throwable) {}
      }
      postFallbackOngoingNotification(appCtx, ongoingConfig, generation)
    }

    @SuppressLint("MissingPermission")
    fun updateStatus(context: Context, ongoingConfig: WorkoutOngoingConfig) {
      val appCtx = context.applicationContext
      val snapshot = synchronized(stateLock) {
        if (activeOngoingConfig == null) return
        activeOngoingConfig = ongoingConfig
        ActiveSessionSnapshot(activeEnableGps, ongoingConfig, sessionGeneration)
      }
      if (!canPostNotifications(appCtx)) return
      try {
        ensureNotificationChannel(appCtx)
        val notification = buildWorkoutNotification(appCtx, snapshot.config)
        synchronized(stateLock) {
          if (!isOngoingSessionActive(activeOngoingConfig != null, snapshot.generation, sessionGeneration)) {
            return
          }
          NotificationManagerCompat.from(appCtx).notify(NOTIFICATION_ID, notification)
        }
      } catch (_: Throwable) {}
    }

    /**
     * Refreshes an active workout session after runtime permissions or foreground state change:
     * - If the session is currently unpromoted ([ForegroundState.IDLE]) and now qualifies for FGS
     *   promotion (e.g. `BODY_SENSORS` / `ACTIVITY_RECOGNITION` or Location was just granted, or
     *   a prior background start failed), retries FGS promotion cleanly.
     * - Otherwise, optionally re-posts the OngoingActivity notification when
     *   [repostFallbackIfNotPromoted] is `true` (e.g. right after `POST_NOTIFICATIONS` is granted).
     */
    @SuppressLint("MissingPermission")
    fun refreshIfActive(
      context: Context,
      repostFallbackIfNotPromoted: Boolean = true
    ) {
      val appCtx = context.applicationContext
      val (snapshot, fgState) = synchronized(stateLock) {
        val cfg = activeOngoingConfig ?: return
        Pair(
          ActiveSessionSnapshot(activeEnableGps, cfg, sessionGeneration),
          resolveForegroundState(pendingStartCount, isForegroundPromoted)
        )
      }
      val fgsType = computeForegroundServiceTypes(appCtx, snapshot.enableGps)
      val canStartFgs = canStartForegroundService(Build.VERSION.SDK_INT, fgsType)
      if (shouldRetryForegroundPromotion(hasActiveConfig = true, foregroundState = fgState, canStartFgs = canStartFgs)) {
        startInternal(
          appCtx = appCtx,
          enableGps = snapshot.enableGps,
          ongoingConfig = snapshot.config,
          retryOnlyForGeneration = snapshot.generation
        )
        return
      }
      if (repostFallbackIfNotPromoted) {
        postFallbackOngoingNotification(appCtx, snapshot.config, snapshot.generation)
      }
    }

    fun stop(context: Context) {
      val appCtx = context.applicationContext
      val callStopService = synchronized(stateLock) {
        sessionGeneration += 1L
        activeOngoingConfig = null
        try {
          NotificationManagerCompat.from(appCtx).cancel(NOTIFICATION_ID)
        } catch (_: Throwable) {}
        val fgState = resolveForegroundState(pendingStartCount, isForegroundPromoted)
        val directStop = shouldStopServiceDirectly(fgState)
        if (directStop) {
          isForegroundPromoted = false
        }
        directStop
      }
      if (callStopService) {
        try {
          appCtx.stopService(Intent(appCtx, WorkoutSensorForegroundService::class.java))
        } catch (_: Throwable) {}
      }
    }
  }
}
