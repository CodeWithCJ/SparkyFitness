package com.sparkyapps.sparkyfitness.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.os.Build
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import com.SparkyApps.SparkyFitnessMobile.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sqrt

object Haptics {
  private var appContext: Context? = null
  var hapticsEnabledProvider: () -> Boolean = { true }
  var restBuzzEnabledProvider: () -> Boolean = { true }

  fun init(context: Context) {
    appContext = context.applicationContext
  }

  private fun vibrate(ms: Long = 35L, amplitude: Int = VibrationEffect.DEFAULT_AMPLITUDE, force: Boolean = false) {
    if (!force && !hapticsEnabledProvider()) return
    val ctx = appContext ?: return
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
      vibrator?.vibrate(VibrationEffect.createOneShot(ms, amplitude))
    } catch (_: Throwable) {}
  }

  private fun vibrateWaveform(timings: LongArray, amplitudes: IntArray) {
    val ctx = appContext ?: return
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
      vibrator?.vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1))
    } catch (_: Throwable) {}
  }

  fun click() = vibrate(20L, 120)
  fun start() = vibrate(45L, 180)
  fun stop() = vibrate(55L, 200)
  fun success() = vibrate(60L, 220)
  fun warning() = vibrate(80L, 240)
  fun failure() = vibrate(100L, 255)
  fun directionUp() = vibrate(25L, 150)

  /**
   * Short audible beep + crisp tap for each of the last seconds of a rest or
   * timed hold countdown. Audio plays only when watch ringer mode is normal.
   */
  fun countdownTick() {
    if (!restBuzzEnabledProvider()) return
    CountdownAudio.playTick(appContext)
    vibrate(30L, 175, force = true)
  }

  /**
   * Rising chime + distinct double pulse when a rest or timed hold reaches 0.
   */
  fun countdownEnd() {
    if (!restBuzzEnabledProvider()) return
    CountdownAudio.playEndChime(appContext)
    vibrateWaveform(longArrayOf(0L, 70L, 55L, 110L), intArrayOf(0, 210, 0, 255))
  }
}

class WatchRunSpeaker(context: Context) {
  private var tts: TextToSpeech? = null
  private var ready = false

  init {
    val appContext = context.applicationContext
    try {
      tts = TextToSpeech(appContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
          val tag = runCatching { appContext.getString(R.string.tts_language) }.getOrNull()
          val targetLocale = tag?.takeIf { it.isNotBlank() }?.let { Locale.forLanguageTag(it) } ?: Locale.US
          val res = tts?.setLanguage(targetLocale)
          if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts?.language = Locale.US
          }
          ready = true
        }
      }
    } catch (_: Throwable) {}
  }

  fun speak(text: String) {
    if (!ready || text.isBlank()) return
    try {
      tts?.speak(text, TextToSpeech.QUEUE_ADD, null, UUID.randomUUID().toString())
    } catch (_: Throwable) {}
  }
}

class CheckInStore(private val context: Context) {
  private val prefs = context.getSharedPreferences("sparky_wear_checkin", Context.MODE_PRIVATE)
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  var session: WearSessionTransport? = null

  /**
   * A movement tapped on the Bowel page. The transport keeps it until the phone
   * takes it; the phone owns the write.
   */
  /** False when the tap was dropped: the phone has not named its server yet. */
  fun logBowel(bristolType: Int): Boolean {
    val ownerId = activeOwnerId() ?: return false
    val clientId = UUID.randomUUID().toString()
    val payload = OutboundPayloads.bowelLog(
      clientId = clientId,
      bristolType = bristolType,
      atMs = System.currentTimeMillis(),
      ownerId = ownerId
    )
    session?.sendMessageOrQueue(payload, "bowelLog")
    Haptics.success()
    return true
  }

  private val _watchContext = MutableStateFlow(WatchContext.empty)
  val watchContext: StateFlow<WatchContext> = _watchContext.asStateFlow()

  private val _draftWeight = MutableStateFlow(75.0)
  val draftWeight: StateFlow<Double> = _draftWeight.asStateFlow()

  private val _draftBodyFat = MutableStateFlow(18.0)
  val draftBodyFat: StateFlow<Double> = _draftBodyFat.asStateFlow()

  private val _hasBodyFatSeed = MutableStateFlow(false)
  val hasBodyFatSeed: StateFlow<Boolean> = _hasBodyFatSeed.asStateFlow()

  private val _unit = MutableStateFlow(WeightUnit.KG)
  val unit: StateFlow<WeightUnit> = _unit.asStateFlow()

  private val _history = MutableStateFlow<List<HistoryPoint>>(emptyList())
  val history: StateFlow<List<HistoryPoint>> = _history.asStateFlow()

  private val _syncState = MutableStateFlow(SyncState.SAVED)
  val syncState: StateFlow<SyncState> = _syncState.asStateFlow()

  private val _water = MutableStateFlow<WaterSnapshot?>(null)
  val water: StateFlow<WaterSnapshot?> = _water.asStateFlow()

  private val _pendingWaterTaps = MutableStateFlow<List<PendingWaterTap>>(emptyList())
  val pendingWaterTaps: StateFlow<List<PendingWaterTap>> = _pendingWaterTaps.asStateFlow()

  private val _pendingWaterDeletes = MutableStateFlow<List<PendingWaterDelete>>(emptyList())
  val pendingWaterDeletes: StateFlow<List<PendingWaterDelete>> = _pendingWaterDeletes.asStateFlow()

  private val _effectiveWaterMl = MutableStateFlow(0.0)
  val effectiveWaterMl: StateFlow<Double> = _effectiveWaterMl.asStateFlow()

  private val _queuedWaterMl = MutableStateFlow(0.0)
  val queuedWaterMl: StateFlow<Double> = _queuedWaterMl.asStateFlow()

  private val _waterLogEntries = MutableStateFlow<List<WaterLogEntry>>(emptyList())
  val waterLogEntries: StateFlow<List<WaterLogEntry>> = _waterLogEntries.asStateFlow()

  private val _waterSyncState = MutableStateFlow(SyncState.SAVED)
  val waterSyncState: StateFlow<SyncState> = _waterSyncState.asStateFlow()

  private val _waterContainers = MutableStateFlow<List<WaterContainer>>(emptyList())
  val waterContainers: StateFlow<List<WaterContainer>> = _waterContainers.asStateFlow()

  private val _waterTilePage = MutableStateFlow(0)
  val waterTilePage: StateFlow<Int> = _waterTilePage.asStateFlow()

  fun advanceWaterTilePage(totalPages: Int) {
    val safeTotal = max(1, totalPages)
    _waterTilePage.value = if (safeTotal <= 1) 0 else (_waterTilePage.value + 1) % safeTotal
  }

  private val _medicationTilePage = MutableStateFlow(0)
  val medicationTilePage: StateFlow<Int> = _medicationTilePage.asStateFlow()

  fun advanceMedicationTilePage(totalPages: Int) {
    val safeTotal = max(1, totalPages)
    _medicationTilePage.value = if (safeTotal <= 1) 0 else (_medicationTilePage.value + 1) % safeTotal
  }

  private val _waterGoalMl = MutableStateFlow(2500.0)
  val waterGoalMl: StateFlow<Double> = _waterGoalMl.asStateFlow()

  private val _waterDisplayUnit = MutableStateFlow("ml")
  val waterDisplayUnit: StateFlow<String> = _waterDisplayUnit.asStateFlow()

  private val _nutrition = MutableStateFlow<NutritionSnapshot?>(null)
  val nutrition: StateFlow<NutritionSnapshot?> = _nutrition.asStateFlow()

  private val _medications = MutableStateFlow<MedicationSnapshot?>(null)
  val medications: StateFlow<MedicationSnapshot?> = _medications.asStateFlow()

  private val _startableWorkouts = MutableStateFlow<List<StartableWorkout>>(emptyList())
  val startableWorkouts: StateFlow<List<StartableWorkout>> = _startableWorkouts.asStateFlow()

  private val _scheduledWorkouts = MutableStateFlow<List<ScheduledWorkout>>(emptyList())
  val scheduledWorkouts: StateFlow<List<ScheduledWorkout>> = _scheduledWorkouts.asStateFlow()

  private val _fast = MutableStateFlow<WatchFast?>(null)
  val fast: StateFlow<WatchFast?> = _fast.asStateFlow()

  private val _fastSyncState = MutableStateFlow(SyncState.SAVED)
  val fastSyncState: StateFlow<SyncState> = _fastSyncState.asStateFlow()

  private val _steps = MutableStateFlow<StepsSnapshot?>(null)
  val steps: StateFlow<StepsSnapshot?> = _steps.asStateFlow()

  private val _stepGoal = MutableStateFlow(10000)
  val stepGoal: StateFlow<Int> = _stepGoal.asStateFlow()

  private val _sleep = MutableStateFlow<SleepSnapshot?>(null)
  val sleep: StateFlow<SleepSnapshot?> = _sleep.asStateFlow()

  private val _exerciseSummary = MutableStateFlow<ExerciseSummarySnapshot?>(null)
  val exerciseSummary: StateFlow<ExerciseSummarySnapshot?> = _exerciseSummary.asStateFlow()

  private val _enabledPages = MutableStateFlow(WatchPage.defaultOrder)
  val enabledPages: StateFlow<List<WatchPage>> = _enabledPages.asStateFlow()

  private val _workoutActive = MutableStateFlow(false)
  val workoutActive: StateFlow<Boolean> = _workoutActive.asStateFlow()

  private val _workoutPinnedForMediaControls = MutableStateFlow(false)
  val workoutPinnedForMediaControls: StateFlow<Boolean> = _workoutPinnedForMediaControls.asStateFlow()

  private val _localDay = MutableStateFlow(CheckInDate.today())
  val localDay: StateFlow<String> = _localDay.asStateFlow()

  internal data class PendingMedicationRecord(
    val id: String,
    val doseId: String,
    val medicationId: String,
    val scheduleId: String,
    val day: String,
    val taken: Boolean,
    val state: SyncState,
    val ownerId: String,
    val baselineGeneratedAtMs: Long? = null,
    val baselineStatus: MedicationDoseStatus? = null,
    val hasSupersededInFlight: Boolean = false,
    val superseded: Boolean = false
  )

  internal data class PendingWeightRecord(
    val id: String,
    val day: String,
    val weightKg: Double,
    val bodyFatPercentage: Double?,
    val state: SyncState,
    val ownerId: String,
    val baselineGeneratedAtMs: Long? = null,
    val baselineWeightKg: Double? = null,
    val baselineBodyFatPercentage: Double? = null,
    val hasSupersededInFlight: Boolean = false,
    val superseded: Boolean = false,
    val inheritedBodyFatPercentage: Double? = null
  )

  private data class RejectedWeightDraft(
    val day: String,
    val weightKg: Double,
    val bodyFatPercentage: Double?,
    val omittedBodyFat: Boolean,
    val ownerId: String
  )

  internal data class PendingFastOp(
    val clientId: String,
    val ownerId: String,
    val kind: String,
    val presetId: String? = null,
    val hours: Double? = null,
    val startedAtMs: Long = 0L,
    val fastId: String? = null,
    val endedAtMs: Long = 0L,
    val orderSeq: Long = 0L
  ) {
    fun toOptimisticWatchFast(): WatchFast? = when (kind) {
      "fastStart" -> {
        val durHours = hours ?: (WearDirectApiClient.fastingPresetSpec(presetId ?: "16-8")?.second ?: 16.0)
        val start = if (startedAtMs > 0L) startedAtMs else System.currentTimeMillis()
        WatchFast(
          startedAtMs = start,
          targetEndAtMs = start + (durHours * 3_600_000.0).toLong(),
          label = presetId ?: "16-8"
        )
      }
      "fastEnd" -> null
      else -> null
    }
  }

  internal data class FastSyncOutcomeState(
    val failedOrderSeq: Long = 0L,
    val highestSucceededOrderSeq: Long = 0L
  ) {
    val isFailed: Boolean get() = failedOrderSeq > highestSucceededOrderSeq
  }

  internal data class UnreconciledDirectMedicationOverride(
    val clientId: String,
    val ownerId: String,
    val day: String,
    val doseId: String,
    val status: MedicationDoseStatus
  )

  internal data class UnreconciledDirectCheckInOverride(
    val clientId: String,
    val ownerId: String,
    val day: String,
    val weightKg: Double,
    val bodyFatPercentage: Double?
  )

  private var confirmedOwnerId: String? = null
  private var accountActionToken: String = ""
  private val accountGeneration = AtomicLong(1L)
  private val localMutationRevision = AtomicLong(0L)
  private val acceptedContextGeneration = AtomicLong(0L)
  private val acceptedContextSeq = AtomicLong(0L)

  fun currentAccountGeneration(): Long = accountGeneration.get()

  fun bumpAccountGeneration(): Long {
    val next = accountGeneration.incrementAndGet()
    prefs.edit().putLong("watch_account_epoch", next).apply()
    return next
  }

  fun currentMutationRevision(): Long = localMutationRevision.get()

  internal fun bumpMutationRevision(): Long = localMutationRevision.incrementAndGet()

  fun currentAcceptedContextGeneration(): Long = acceptedContextGeneration.get()

  fun currentAcceptedContextSeq(): Long = acceptedContextSeq.get()
  private var userEditedWeight = false
  private var userEditedBodyFat = false
  private var lastDraftSeedDay: String = ""
  private var workoutPageActive = false
  private val activeWorkoutOwners = mutableSetOf<WorkoutSensorOwner>()
  private var baseWatchContext: WatchContext = WatchContext.empty
  private var baseHistory: List<HistoryPoint> = emptyList()
  private var baseMedications: MedicationSnapshot? = null
  private var baseFast: WatchFast? = null
  private var pendingMedicationTaps: List<PendingMedicationRecord> = emptyList()
  private var failedMedicationDoses: Map<String, String> = emptyMap()
  private var pendingWeightCheckIns: List<PendingWeightRecord> = emptyList()
  private var failedWeightDays: Set<String> = emptySet()
  private var rejectedWeightDraft: RejectedWeightDraft? = null
  @Volatile private var pendingFastOps: List<PendingFastOp> = emptyList()
  private var fastSyncOutcomeState: FastSyncOutcomeState = FastSyncOutcomeState()
  private val fastOpOrderSeq = AtomicLong(0L)
  private var rolloverJob: Job? = null
  private val waterConsumedBaseline = mutableMapOf<String, Double>()
  private var unreconciledDirectWaterDay: String = ""
  private var unreconciledDirectWaterIds: Set<String> = emptySet()
  private var deferredAckedWaterTapIds: Set<String> = emptySet()
  private var unreconciledDirectFastOwner: String = ""
  private var unreconciledDirectFastIds: Set<String> = emptySet()
  private var unreconciledDirectFastWatermarkMs: Long = 0L
  private var unreconciledDirectMedOverrides: Map<String, UnreconciledDirectMedicationOverride> = emptyMap()
  private var unreconciledDirectCheckInOverrides: Map<String, UnreconciledDirectCheckInOverride> = emptyMap()
  private val cancelledWaterTapIds: MutableSet<String> = Collections.synchronizedSet(LinkedHashSet())

  private fun newActionToken(): String =
    UUID.randomUUID().toString().replace("-", "").take(12)

  private fun ensureActionToken(): String {
    if (accountActionToken.isNotEmpty()) return accountActionToken
    val existing = prefs.getString("account_action_token", null)?.takeIf { it.isNotEmpty() }
    val resolved = existing ?: newActionToken()
    accountActionToken = resolved
    if (existing == null) {
      prefs.edit().putString("account_action_token", resolved).apply()
    }
    return resolved
  }

  fun currentActionToken(): String? =
    if (activeOwnerId() != null) ensureActionToken() else null

  fun resolveTargetPage(preferred: WatchPage): WatchPage =
    resolveEnabledPage(preferred, _enabledPages.value)

  fun preferredExerciseTargetPage(): WatchPage =
    resolveExercisePage(_enabledPages.value)

  fun preferredWeightTargetPage(): WatchPage =
    resolveWeightPage(_enabledPages.value)

  private fun applyRejectedWeightDraftIfNeeded() {
    val rej = rejectedWeightDraft ?: return
    val ownerId = activeOwnerId()
    val today = CheckInDate.today()
    if (rej.day != today || (ownerId != null && rej.ownerId != ownerId)) return
    val activeUnit = _unit.value
    if (!userEditedWeight) {
      _draftWeight.value = clampAndSnap(activeUnit.fromKg(rej.weightKg), activeUnit)
    }
    if (rej.bodyFatPercentage != null && !userEditedBodyFat) {
      _draftBodyFat.value = clampBodyFat(rej.bodyFatPercentage)
      _hasBodyFatSeed.value = true
    }
  }

  init {
    accountGeneration.set(max(1L, prefs.getLong("watch_account_epoch", 1L)))
    acceptedContextGeneration.set(prefs.getLong("last_context_generation", 0L))
    acceptedContextSeq.set(prefs.getLong("last_context_seq", 0L))
    val savedCtxGen = acceptedContextGeneration.get()
    val persistedRawJson = prefs.getString("last_context_json", null)
    val jsonCtxGen = persistedRawJson?.let { raw ->
      runCatching { JSONObject(raw).optLong("contextGeneration", 0L) }.getOrDefault(0L)
    } ?: 0L
    val startupRestoredGen = maxOf(savedCtxGen, jsonCtxGen)
    val startupRevokedGen = WearServerCredentialsStore.revocationBarrierGeneration(context)
    val hasPersistedAccountData =
      !prefs.getString("context_owner_id", null).isNullOrEmpty() ||
        !persistedRawJson.isNullOrEmpty() ||
        !prefs.getString("pending_water_taps", null).isNullOrEmpty() ||
        !prefs.getString("pending_water_deletes", null).isNullOrEmpty() ||
        !prefs.getString("pending_med_taps", null).isNullOrEmpty() ||
        !prefs.getString("pending_weight_checkin", null).isNullOrEmpty() ||
        !prefs.getString("pending_fast_ops", null).isNullOrEmpty()
    if (
      hasPersistedAccountData &&
      (
        WearServerCredentialsStore.hasPendingRevocationBarrier(context) ||
          WearServerCredentialsStore.isPersistedContextRevoked(startupRevokedGen, startupRestoredGen)
      )
    ) {
      clearAccountState(newOwnerId = null)
    } else {
      restorePersistedPendingWater()
      restorePersistedPendingEdits()
      restorePersistedContext()
    }
    recomputeFastOverlay()
    recomputeWaterState()
    recomputeMedicationOverlay()
    recomputeWeightOverlay()
    applyRejectedWeightDraftIfNeeded()
    startDayRolloverWatcher()
  }

  private fun scheduleNextRollover() {
    rolloverJob?.cancel()
    rolloverJob = scope.launch {
      while (isActive) {
        val nextMidnightMs = ComplicationModels.endOfLocalDayInstant(CheckInDate.today())?.toEpochMilli()
        val waitMs = if (nextMidnightMs != null) {
          (nextMidnightMs - System.currentTimeMillis() + 100L).coerceIn(1_000L, 86_400_000L)
        } else {
          60_000L
        }
        delay(waitMs)
        pruneStaleDayData()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }
  }

  private fun startDayRolloverWatcher() {
    scheduleNextRollover()
    try {
      val filter = IntentFilter().apply {
        addAction(Intent.ACTION_DATE_CHANGED)
        addAction(Intent.ACTION_TIME_CHANGED)
        addAction(Intent.ACTION_TIMEZONE_CHANGED)
      }
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
          scope.launch {
            pruneStaleDayData()
            ComplicationUpdater.requestAll(context)
            TileUpdater.requestAll(context)
            scheduleNextRollover()
          }
        }
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.applicationContext.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        context.applicationContext.registerReceiver(receiver, filter)
      }
    } catch (_: Throwable) {}
  }

  internal fun activeOwnerId(): String? =
    confirmedOwnerId?.takeIf { it.isNotEmpty() }
      ?: _watchContext.value.workoutServerId?.takeIf { it.isNotEmpty() }

  internal fun currentBaseMedications(): MedicationSnapshot? =
    if (_watchContext.value.isFeatureOff("medications")) null else baseMedications

  fun todaysScheduledWorkouts(): List<ScheduledWorkout> {
    val today = CheckInDate.today()
    val snapDay = baseWatchContext.today
    if (!snapDay.isNullOrEmpty() && snapDay != today) return emptyList()
    return _scheduledWorkouts.value
  }

  private fun updateEnabledPages(ctx: WatchContext = _watchContext.value) {
    val active = workoutPageActive
    val pinned = active && isSystemMediaControlsAvailable(context)
    _workoutPinnedForMediaControls.value = pinned
    _enabledPages.value = ctx.visiblePages(
      workoutActive = active,
      pinWorkoutLast = pinned
    )
  }

  fun setWorkoutPageActive(owner: WorkoutSensorOwner, active: Boolean) {
    val nowActive = synchronized(activeWorkoutOwners) {
      if (active) activeWorkoutOwners.add(owner) else activeWorkoutOwners.remove(owner)
      activeWorkoutOwners.isNotEmpty()
    }
    if (workoutPageActive != nowActive) {
      workoutPageActive = nowActive
      _workoutActive.value = nowActive
      updateEnabledPages()
      ComplicationUpdater.requestAll(context)
    }
  }

  fun refreshWorkoutPagePinning() {
    if (workoutPageActive) {
      updateEnabledPages()
    } else {
      _workoutPinnedForMediaControls.value = false
    }
  }

  val deltaFromLatest: Double?
    get() {
      val lastKg = _watchContext.value.lastWeightKg ?: _history.value.lastOrNull()?.weightKg ?: return null
      val lastDisplay = _unit.value.fromKg(lastKg)
      return _draftWeight.value - lastDisplay
    }

  val isWeightDeltaImplausible: Boolean
    get() {
      val lastKg = _watchContext.value.lastWeightKg ?: _history.value.lastOrNull()?.weightKg ?: return false
      val draftKg = _unit.value.toKg(_draftWeight.value)
      val deltaKg = abs(draftKg - lastKg)
      val days = max(1, _watchContext.value.daysSinceLastEntry).toDouble()
      val thresholdKg = max(1.5, 0.8 * sqrt(days))
      return deltaKg > thresholdKg
    }

  fun isDayUnconfirmed(day: String): Boolean =
    pendingWeightCheckIns.any { it.day == day && it.state == SyncState.QUEUED && !it.superseded }

  fun isDayFailed(day: String): Boolean =
    failedWeightDays.contains(day)

  fun failedMedicationDoseIdsForToday(): Set<String> {
    val today = CheckInDate.today()
    return failedMedicationDoses.filterValues { it == today }.keys
  }

  private fun recomputeWeightSyncState() {
    val today = CheckInDate.today()
    _syncState.value = when {
      failedWeightDays.contains(today) -> SyncState.FAILED
      pendingWeightCheckIns.any { it.day == today && it.state == SyncState.QUEUED && !it.superseded } -> SyncState.QUEUED
      else -> SyncState.SAVED
    }
  }

  fun rollingMean(points: List<HistoryPoint>, window: Int = 7): List<Pair<Int, Double>> {
    if (points.size < 2) return emptyList()
    val u = _unit.value
    val out = mutableListOf<Pair<Int, Double>>()
    for (i in points.indices) {
      val from = max(0, i - window + 1)
      val slice = points.subList(from, i + 1)
      val avgKg = slice.map { it.weightKg }.average()
      out.add(i to u.fromKg(avgKg))
    }
    return out
  }

  fun nudge(steps: Int) {
    userEditedWeight = true
    val next = _draftWeight.value + steps * 0.1
    _draftWeight.value = clampAndSnap(next, _unit.value)
  }

  fun setDraftWeight(value: Double) {
    userEditedWeight = true
    _draftWeight.value = clampAndSnap(value, _unit.value)
  }

  fun nudgeBodyFat(steps: Int) {
    userEditedBodyFat = true
    _hasBodyFatSeed.value = true
    val next = _draftBodyFat.value + steps * 0.1
    _draftBodyFat.value = clampBodyFat(next)
  }

  fun setDraftBodyFat(value: Double) {
    userEditedBodyFat = true
    _hasBodyFatSeed.value = true
    _draftBodyFat.value = clampBodyFat(value)
  }

  fun applyStartingWeight(value: Double, selectedUnit: WeightUnit) {
    userEditedWeight = true
    _unit.value = selectedUnit
    _draftWeight.value = clampAndSnap(value, selectedUnit)
  }

  fun saveWeight(includeBodyFat: Boolean? = null) {
    val ownerId = activeOwnerId() ?: return
    pruneStaleDayData()
    val today = CheckInDate.today()
    val todayRejectedOmission = rejectedWeightDraft?.let {
      it.day == today && it.ownerId == ownerId && it.omittedBodyFat
    } == true
    val effectiveIncludeBf = includeBodyFat
      ?: (_hasBodyFatSeed.value && (userEditedBodyFat || !todayRejectedOmission))
    val u = _unit.value
    val displayVal = clampAndSnap(_draftWeight.value, u)
    val weightKg = u.toKg(displayVal)
    val bodyFat = if (effectiveIncludeBf) clampBodyFat(_draftBodyFat.value) else null
    val clientId = UUID.randomUUID().toString()
    val checkIn = CheckIn(
      id = clientId,
      entryDate = today,
      weightKg = weightKg,
      bodyFatPercentage = bodyFat
    )

    val baseHistPt = baseHistory.lastOrNull { it.day == today }
    val baseDayWeightKg = if (baseWatchContext.today == today) {
      baseWatchContext.todayWeightKg ?: baseHistPt?.weightKg
    } else {
      baseHistPt?.weightKg
    }
    val baseDayBodyFat = if (baseWatchContext.today == today) {
      baseWatchContext.todayBodyFatPercentage ?: baseHistPt?.bodyFatPercentage
    } else {
      baseHistPt?.bodyFatPercentage
    }
    val supersededSameDay = pendingWeightCheckIns.any { it.day == today }
    val newRecord = PendingWeightRecord(
      id = clientId,
      day = today,
      weightKg = weightKg,
      bodyFatPercentage = bodyFat,
      state = SyncState.QUEUED,
      ownerId = ownerId,
      baselineGeneratedAtMs = baseWatchContext.generatedAtMs,
      baselineWeightKg = baseDayWeightKg,
      baselineBodyFatPercentage = baseDayBodyFat,
      hasSupersededInFlight = supersededSameDay
    )
    failedWeightDays = failedWeightDays - today
    rejectedWeightDraft = null
    pendingWeightCheckIns = appendQueuedWeightRecord(pendingWeightCheckIns, newRecord)
    persistPendingWeight()
    recomputeWeightOverlay()
    userEditedWeight = false
    userEditedBodyFat = false
    recomputeWeightSyncState()
    bumpMutationRevision()

    val payload = OutboundPayloads.checkIn(checkIn, ownerId = ownerId)
    session?.sendWeightCheckIn(payload) { _ -> }
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)
    Haptics.success()
  }

  /**
   * Clears any day-scoped snapshots and pending water mutations that belong to a previous calendar day.
   */
  fun pruneStaleDayData() {
    val today = CheckInDate.today()
    _localDay.value = today
    val dateChanged = shouldReseedWeightDraft(lastDraftSeedDay, today, rejectedExpired = false)
    val curWater = _water.value
    if (curWater != null && curWater.day != today) {
      _water.value = null
    }
    if (unreconciledDirectWaterDay.isNotEmpty() && unreconciledDirectWaterDay != today) {
      unreconciledDirectWaterDay = ""
      unreconciledDirectWaterIds = emptySet()
      deferredAckedWaterTapIds = emptySet()
      persistUnreconciledDirectWater()
    }
    val curNutrition = _nutrition.value
    if (curNutrition != null && curNutrition.day != today) {
      _nutrition.value = null
    }
    val curMeds = _medications.value
    if (curMeds != null && curMeds.day != today) {
      _medications.value = null
      _medicationTilePage.value = 0
    }
    val curSteps = _steps.value
    if (curSteps != null && curSteps.day != today) {
      _steps.value = null
    }
    val curSleep = _sleep.value
    if (curSleep != null && curSleep.day != today) {
      _sleep.value = null
    }
    val curExercise = _exerciseSummary.value
    if (curExercise != null && curExercise.day != today) {
      _exerciseSummary.value = null
    }
    if (!baseWatchContext.today.isNullOrEmpty() && baseWatchContext.today != today) {
      _scheduledWorkouts.value = emptyList()
    }
    val filteredTaps = _pendingWaterTaps.value.filter { it.day == today }
    val filteredDeletes = _pendingWaterDeletes.value.filter { it.day == today }
    if (filteredTaps.size != _pendingWaterTaps.value.size || filteredDeletes.size != _pendingWaterDeletes.value.size) {
      _pendingWaterTaps.value = filteredTaps
      _pendingWaterDeletes.value = filteredDeletes
      persistPendingWater()
    }
    val filteredMedTaps = pendingMedicationTaps.filter {
      if (it.state == SyncState.QUEUED && it.superseded) {
        it.day == today
      } else {
        it.day == today || it.state == SyncState.QUEUED
      }
    }
    failedMedicationDoses = failedMedicationDoses.filterValues { it == today }
    if (filteredMedTaps.size != pendingMedicationTaps.size) {
      pendingMedicationTaps = filteredMedTaps
      persistPendingMedications()
    }
    val filteredWeights = pendingWeightCheckIns.filter {
      if (it.state == SyncState.QUEUED && it.superseded) {
        CheckInDate.daysBetween(it.day, today) <= 1
      } else {
        it.state == SyncState.QUEUED || CheckInDate.daysBetween(it.day, today) <= 90
      }
    }
    val rejectedExpired = rejectedWeightDraft != null && rejectedWeightDraft?.day != today
    if (rejectedExpired) {
      rejectedWeightDraft = null
    }
    if (filteredWeights.size != pendingWeightCheckIns.size || rejectedExpired) {
      pendingWeightCheckIns = filteredWeights
      persistPendingWeight()
    }
    recomputeWeightOverlay()
    if (shouldReseedWeightDraft(lastDraftSeedDay, today, rejectedExpired) || dateChanged) {
      reseedDraftFromCurrentState()
    }
    recomputeWeightSyncState()
    recomputeWaterState()
    recomputeMedicationOverlay()
  }

  fun resendQueued() {
    val ownerId = confirmedOwnerId?.takeIf { it.isNotEmpty() } ?: return
    val today = CheckInDate.today()
    for (tap in _pendingWaterTaps.value) {
      if (
        tap.day == today &&
        tap.state == SyncState.QUEUED &&
        tap.ownerId == ownerId &&
        session?.isClientIdInFlight(tap.id) != true
      ) {
        val payload = OutboundPayloads.waterTap(
          clientId = tap.id,
          entryDate = tap.day,
          containerId = tap.containerId,
          ownerId = ownerId
        )
        session?.sendMessageOrQueue(payload, "waterIntake")
      }
    }
    for (del in _pendingWaterDeletes.value) {
      if (
        del.day == today &&
        del.state == SyncState.QUEUED &&
        del.ownerId == ownerId &&
        session?.isClientIdInFlight(del.id) != true
      ) {
        val payload = OutboundPayloads.waterDelete(
          clientId = del.id,
          entryId = del.entryId,
          ownerId = ownerId
        )
        session?.sendMessageOrQueue(payload, "waterDelete")
      }
    }
    for (med in pendingMedicationTaps) {
      if (
        med.day.isNotEmpty() &&
        med.state == SyncState.QUEUED &&
        !med.superseded &&
        med.ownerId == ownerId &&
        session?.isClientIdInFlight(med.id) != true
      ) {
        val payload = OutboundPayloads.medicationTaken(
          clientId = med.id,
          entryDate = med.day,
          medicationId = med.medicationId,
          scheduleId = med.scheduleId,
          taken = med.taken,
          ownerId = ownerId
        )
        session?.sendMessageOrQueue(payload, "medicationTaken")
      }
    }
    for (pendingWeight in pendingWeightCheckIns) {
      if (
        pendingWeight.day.isNotEmpty() &&
        pendingWeight.state == SyncState.QUEUED &&
        !pendingWeight.superseded &&
        pendingWeight.ownerId == ownerId &&
        session?.isClientIdInFlight(pendingWeight.id) != true
      ) {
        val payload = OutboundPayloads.checkIn(
          CheckIn(
            id = pendingWeight.id,
            entryDate = pendingWeight.day,
            weightKg = pendingWeight.weightKg,
            bodyFatPercentage = pendingWeight.bodyFatPercentage
          ),
          ownerId = ownerId
        )
        session?.sendWeightCheckIn(payload) { _ -> }
      }
    }
    flushUnblockedPendingFastOps(ownerId)
  }

  private fun flushUnblockedPendingFastOps(ownerId: String? = activeOwnerId()) {
    val activeOwner = ownerId?.takeIf { it.isNotEmpty() } ?: return
    val dispatchable = selectDispatchablePendingFastOps(pendingFastOps, activeOwner) { cid ->
      session?.isClientIdInFlight(cid) == true
    }
    for (fastOp in dispatchable) {
      val payload = buildPendingFastOutboundPayload(fastOp)
      if (payload != null) {
        session?.sendMessageOrQueue(payload, fastOp.kind)
      }
    }
  }

  fun tapWaterContainer(container: WaterContainer, refreshTiles: Boolean = true) {
    val ownerId = activeOwnerId() ?: return
    pruneStaleDayData()
    val today = CheckInDate.today()
    val tap = PendingWaterTap(
      id = UUID.randomUUID().toString(),
      volumeMl = container.servingVolumeMl,
      containerId = container.id,
      containerName = container.name,
      createdAtMs = System.currentTimeMillis(),
      day = today,
      state = SyncState.QUEUED,
      ownerId = ownerId
    )
    waterConsumedBaseline[tap.id] = _water.value?.takeIf { it.isToday }?.consumedMl ?: 0.0
    _pendingWaterTaps.value = _pendingWaterTaps.value + tap
    persistPendingWater()
    recomputeWaterState()
    bumpMutationRevision()
    ComplicationUpdater.requestAll(context)
    if (refreshTiles) {
      TileUpdater.requestAll(context)
    }

    val payload = OutboundPayloads.waterTap(
      clientId = tap.id,
      entryDate = today,
      containerId = container.id,
      ownerId = ownerId
    )
    session?.sendMessageOrQueue(payload, "waterIntake")
    Haptics.click()
  }

  internal fun markWaterTapCancelled(tapId: String) {
    if (tapId.isBlank()) return
    synchronized(cancelledWaterTapIds) {
      cancelledWaterTapIds.add(tapId)
      while (cancelledWaterTapIds.size > 100) {
        val iter = cancelledWaterTapIds.iterator()
        if (iter.hasNext()) {
          iter.next()
          iter.remove()
        } else {
          break
        }
      }
    }
    persistCancelledWaterTapIds()
  }

  fun isWaterTapCancelled(tapId: String): Boolean {
    if (tapId.isBlank()) return false
    synchronized(cancelledWaterTapIds) {
      return cancelledWaterTapIds.contains(tapId)
    }
  }

  fun consumeWaterTapCancelled(tapId: String): Boolean {
    if (tapId.isBlank()) return false
    val removed = synchronized(cancelledWaterTapIds) {
      cancelledWaterTapIds.remove(tapId)
    }
    if (removed) {
      persistCancelledWaterTapIds()
    }
    return removed
  }

  private fun persistCancelledWaterTapIds() {
    try {
      val snapshot = synchronized(cancelledWaterTapIds) { cancelledWaterTapIds.toList() }
      val ed = prefs.edit()
      if (snapshot.isEmpty()) {
        ed.remove("cancelled_water_tap_ids")
      } else {
        val arr = JSONArray()
        for (id in snapshot) arr.put(id)
        ed.putString("cancelled_water_tap_ids", arr.toString())
      }
      ed.apply()
    } catch (_: Throwable) {}
  }

  fun deleteWaterEntry(entry: WaterLogEntry) {
    val ownerId = activeOwnerId() ?: return
    pruneStaleDayData()
    if (entry.id.startsWith("pending_")) {
      val tapId = entry.id.removePrefix("pending_")
      markWaterTapCancelled(tapId)
      session?.cancelWaterTap(tapId, ownerId)
      _pendingWaterTaps.value = _pendingWaterTaps.value.filterNot { it.id == tapId }
      waterConsumedBaseline.remove(tapId)
      persistPendingWater()
      recomputeWaterState()
      bumpMutationRevision()
      ComplicationUpdater.requestAll(context)
      TileUpdater.requestAll(context)
      Haptics.click()
      return
    }
    if (_pendingWaterDeletes.value.any { it.entryId == entry.id }) return
    val del = PendingWaterDelete(
      id = UUID.randomUUID().toString(),
      entryId = entry.id,
      volumeMl = entry.volumeMl,
      createdAtMs = System.currentTimeMillis(),
      day = CheckInDate.today(),
      state = SyncState.QUEUED,
      ownerId = ownerId
    )
    _pendingWaterDeletes.value = _pendingWaterDeletes.value + del
    persistPendingWater()
    recomputeWaterState()
    bumpMutationRevision()
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)

    val payload = OutboundPayloads.waterDelete(
      clientId = del.id,
      entryId = entry.id,
      ownerId = ownerId
    )
    session?.sendMessageOrQueue(payload, "waterDelete")
    Haptics.click()
  }

  fun deleteLastWaterEntry() {
    val lastEntry = selectLatestWaterEntryForUndo(_waterLogEntries.value) ?: return
    deleteWaterEntry(lastEntry)
  }

  fun retryFailedWaterTaps(refreshTiles: Boolean = true) {
    val ownerId = activeOwnerId() ?: return
    var changed = false
    val todayServerMl = _water.value?.takeIf { it.isToday }?.consumedMl ?: 0.0
    val updated = _pendingWaterTaps.value.map { tap ->
      if (tap.state == SyncState.FAILED && tap.ownerId == ownerId) {
        changed = true
        waterConsumedBaseline[tap.id] = todayServerMl
        val payload = OutboundPayloads.waterTap(
          clientId = tap.id,
          entryDate = tap.day,
          containerId = tap.containerId,
          ownerId = ownerId
        )
        session?.sendMessageOrQueue(payload, "waterIntake")
        tap.copy(state = SyncState.QUEUED)
      } else tap
    }
    if (changed) {
      _pendingWaterTaps.value = updated
      persistPendingWater()
      recomputeWaterState()
      bumpMutationRevision()
      ComplicationUpdater.requestAll(context)
      if (refreshTiles) {
        TileUpdater.requestAll(context)
      }
    }
  }

  internal fun revertDirectRejection(clientId: String) {
    acknowledge(clientId, ok = false)
  }

  fun acknowledge(
    clientId: String,
    ok: Boolean,
    deferRecompute: Boolean = false,
    fastKnown: Boolean = false,
    settledFast: WatchFast? = null
  ) {
    if (!deferRecompute) {
      bumpMutationRevision()
    }
    val matchedFastOp = pendingFastOps.firstOrNull { it.clientId == clientId }
    if (matchedFastOp != null) {
      pendingFastOps = settlePendingFastOp(pendingFastOps, clientId)
      fastSyncOutcomeState = applyFastOpOutcome(
        state = fastSyncOutcomeState,
        opOrderSeq = matchedFastOp.orderSeq,
        ok = ok
      )
      if (!deferRecompute) {
        val (nextBaseFast, shouldPersistFast) = resolveFastForAck(
          currentBaseFast = baseFast,
          matchedOp = matchedFastOp,
          ok = ok,
          fastKnown = fastKnown,
          settledFast = settledFast
        )
        if (shouldPersistFast) {
          baseFast = nextBaseFast
          baseWatchContext = baseWatchContext.copy(fast = nextBaseFast, fastSynced = true)
          val patchedJson = buildPatchedContextJsonString(
            ackedClientId = clientId,
            fastUpdated = true,
            fast = nextBaseFast
          )
          if (patchedJson != null) {
            persistPendingFastOpsAndContextAtomically(patchedJson)
          }
        } else {
          persistPendingFastOps()
        }
        recomputeFastOverlay()
        flushUnblockedPendingFastOps()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }
    val weightOutcome = applyWeightAcknowledgement(pendingWeightCheckIns, clientId, ok)
    val matchedWeight = weightOutcome.matched
    if (matchedWeight != null) {
      if (weightOutcome.clearFailureForDay) {
        failedWeightDays = failedWeightDays - matchedWeight.day
        if (rejectedWeightDraft?.day == matchedWeight.day) {
          rejectedWeightDraft = null
        }
      } else if (weightOutcome.markFailedForDay) {
        failedWeightDays = failedWeightDays + matchedWeight.day
        if (matchedWeight.day == CheckInDate.today()) {
          rejectedWeightDraft = RejectedWeightDraft(
            day = matchedWeight.day,
            weightKg = matchedWeight.weightKg,
            bodyFatPercentage = matchedWeight.bodyFatPercentage,
            omittedBodyFat = matchedWeight.bodyFatPercentage == null,
            ownerId = matchedWeight.ownerId
          )
          if (!deferRecompute) {
            applyRejectedWeightDraftIfNeeded()
          }
        }
      }
      pendingWeightCheckIns = weightOutcome.records
      persistPendingWeight()
      if (!deferRecompute) {
        recomputeWeightOverlay()
        recomputeWeightSyncState()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }

    val medOutcome = applyMedicationAcknowledgement(pendingMedicationTaps, clientId, ok)
    val matchedMed = medOutcome.matchedRecord
    if (matchedMed != null) {
      val isTodaysDose = matchedMed.day == CheckInDate.today()
      if (isTodaysDose && medOutcome.clearFailureForDose) {
        failedMedicationDoses = failedMedicationDoses - matchedMed.doseId
      } else if (isTodaysDose && medOutcome.markFailedForDose) {
        failedMedicationDoses = failedMedicationDoses + (matchedMed.doseId to matchedMed.day)
      }
      pendingMedicationTaps = medOutcome.records
      persistPendingMedications()
      if (!deferRecompute) {
        recomputeMedicationOverlay()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }

    val tapIdx = _pendingWaterTaps.value.indexOfFirst { it.id == clientId }
    if (tapIdx >= 0) {
      val list = _pendingWaterTaps.value.toMutableList()
      val tap = list[tapIdx]
      if (ok && !waterConsumedBaseline.containsKey(clientId)) {
        waterConsumedBaseline[clientId] = _water.value?.takeIf { it.isToday }?.consumedMl ?: 0.0
      }
      val nextState = if (ok) SyncState.SAVED else SyncState.FAILED
      list[tapIdx] = tap.copy(state = nextState)
      _pendingWaterTaps.value = list
      persistPendingWater()
      if (!deferRecompute) {
        recomputeWaterState()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }

    val delIdx = _pendingWaterDeletes.value.indexOfFirst { it.id == clientId }
    if (delIdx >= 0) {
      val list = _pendingWaterDeletes.value.toMutableList()
      if (ok) {
        val entryId = list[delIdx].entryId
        val serverHasEntry = _water.value?.log?.any { it.id == entryId } == true
        if (!serverHasEntry) {
          list.removeAt(delIdx)
        } else {
          list[delIdx] = list[delIdx].copy(state = SyncState.SAVED)
        }
      } else {
        list.removeAt(delIdx)
      }
      _pendingWaterDeletes.value = list
      persistPendingWater()
      if (!deferRecompute) {
        recomputeWaterState()
        ComplicationUpdater.requestAll(context)
        TileUpdater.requestAll(context)
      }
    }
  }

  /**
   * Settles a direct watch → server write outcome immediately into local
   * snapshots, persisted context JSON, complications, and tiles.
   */
  fun applyDirectWriteOutcome(clientId: String, outcome: DirectWriteOutcome.Applied) {
    bumpMutationRevision()
    val today = CheckInDate.today()
    val matchesToday = outcome.entryDate == today
    if (matchesToday && outcome.medicationDoseId != null && outcome.medicationStatus != null) {
      val snap = baseMedications
      if (snap != null && snap.day == today) {
        baseMedications = snap.copy(
          doses = snap.doses.map { d ->
            if (d.id == outcome.medicationDoseId) d.copy(status = outcome.medicationStatus) else d
          }
        )
      }
    }
    if (matchesToday && (outcome.waterMl != null || outcome.waterLog != null || outcome.deletedWaterEntryId != null)) {
      val prev = _water.value?.takeIf { it.isToday }
      val nextLog = outcome.waterLog ?: prev?.log.orEmpty().let { existing ->
        if (outcome.deletedWaterEntryId != null) {
          existing.filterNot { it.id == outcome.deletedWaterEntryId }
        } else {
          existing
        }
      }
      val nextConsumedMl = resolveWaterConsumedMlAfterDirectOutcome(prev, outcome)
      _water.value = WaterSnapshot(
        day = today,
        consumedMl = nextConsumedMl,
        fromFoodMl = prev?.fromFoodMl,
        log = nextLog
      )
    }
    val prevBaseFastStartedAtMs = baseFast?.startedAtMs ?: 0L
    if (outcome.fastUpdated) {
      baseFast = outcome.fast
    }
    val fastOpMatched = clientId.isNotEmpty() && pendingFastOps.any { it.clientId == clientId }
    if (clientId.isNotEmpty()) {
      acknowledge(clientId, ok = true, deferRecompute = true)
    }
    if (outcome.fastUpdated) {
      if (outcome.syncedDomain == "fasting" && clientId.isNotEmpty()) {
        val ownerId = activeOwnerId().orEmpty()
        val (nextOwner, nextFastIds) = recordUnreconciledDirectFastId(
          currentOwner = unreconciledDirectFastOwner,
          currentIds = unreconciledDirectFastIds,
          ownerId = ownerId,
          clientId = clientId
        )
        val sameOwner = unreconciledDirectFastOwner == nextOwner
        val baseWatermark = if (sameOwner) unreconciledDirectFastWatermarkMs else 0L
        unreconciledDirectFastOwner = nextOwner
        unreconciledDirectFastIds = nextFastIds
        unreconciledDirectFastWatermarkMs = maxOf(
          baseWatermark,
          outcome.fast?.startedAtMs ?: 0L,
          prevBaseFastStartedAtMs
        )
        persistUnreconciledDirectFast()
      }
      recomputeFastOverlay()
    }
    if (matchesToday && outcome.syncedDomain == "medications" && clientId.isNotEmpty() &&
      outcome.medicationDoseId != null && outcome.medicationStatus != null
    ) {
      val ownerId = activeOwnerId().orEmpty()
      unreconciledDirectMedOverrides = recordUnreconciledDirectMedicationOverride(
        existing = unreconciledDirectMedOverrides,
        ownerId = ownerId,
        day = today,
        clientId = clientId,
        doseId = outcome.medicationDoseId,
        status = outcome.medicationStatus
      )
      persistUnreconciledDirectMedOverrides()
    }
    if (outcome.syncedDomain == "checkIn" && clientId.isNotEmpty() &&
      !outcome.entryDate.isNullOrBlank() && outcome.weightKg != null && outcome.weightKg > 0.0
    ) {
      val ownerId = activeOwnerId().orEmpty()
      unreconciledDirectCheckInOverrides = recordUnreconciledDirectCheckInOverride(
        existing = unreconciledDirectCheckInOverrides,
        ownerId = ownerId,
        day = outcome.entryDate,
        clientId = clientId,
        weightKg = outcome.weightKg,
        bodyFatPercentage = outcome.bodyFatPercentage
      )
      persistUnreconciledDirectCheckInOverrides()
    }
    if (matchesToday && outcome.syncedDomain == "water" && clientId.isNotEmpty() &&
      (outcome.waterMl != null || outcome.waterLog != null || outcome.deletedWaterEntryId != null)
    ) {
      val (nextDay, nextIds) = recordUnreconciledDirectWaterId(
        currentDay = unreconciledDirectWaterDay,
        currentIds = unreconciledDirectWaterIds,
        today = today,
        clientId = clientId
      )
      if (unreconciledDirectWaterDay.isNotEmpty() && unreconciledDirectWaterDay != nextDay) {
        deferredAckedWaterTapIds = emptySet()
      }
      unreconciledDirectWaterDay = nextDay
      unreconciledDirectWaterIds = nextIds
      persistUnreconciledDirectWater()
    }
    if (matchesToday && outcome.syncedDomain == "water") {
      val (settledTaps, changed) = settleDirectWaterTapsForOutcome(
        existingTaps = _pendingWaterTaps.value,
        baselines = waterConsumedBaseline,
        day = today,
        outcome = outcome
      )
      if (changed) {
        _pendingWaterTaps.value = settledTaps
        persistPendingWater()
      }
    }
    val (settledCtx, settledHistory) = applyDirectOutcomeToBaseState(
      baseCtx = baseWatchContext,
      baseHist = baseHistory,
      clientId = clientId,
      outcome = outcome,
      today = today
    )
    baseWatchContext = if (outcome.fastUpdated) {
      settledCtx.copy(fast = baseFast, fastSynced = true)
    } else {
      settledCtx
    }
    baseHistory = settledHistory
    val contextPatched = patchPersistedContextJson(
      ackedClientId = clientId.takeIf { it.isNotEmpty() },
      entryDate = outcome.entryDate,
      localToday = today,
      hasCheckIn = outcome.syncedDomain == "checkIn",
      checkInWeightKg = outcome.weightKg,
      checkInBodyFat = outcome.bodyFatPercentage,
      waterConsumedMl = if (matchesToday) outcome.waterMl else null,
      waterLog = if (matchesToday) outcome.waterLog else null,
      deletedWaterEntryId = if (matchesToday) outcome.deletedWaterEntryId else null,
      medicationDoseId = if (matchesToday) outcome.medicationDoseId else null,
      medicationStatus = if (matchesToday) outcome.medicationStatus else null,
      fastUpdated = outcome.fastUpdated,
      fast = baseFast,
      alsoPersistPendingFastOps = fastOpMatched
    )
    if (fastOpMatched && !contextPatched && !outcome.fastUpdated) {
      persistPendingFastOps()
    }
    recomputeMedicationOverlay()
    recomputeWeightOverlay()
    recomputeWeightSyncState()
    recomputeWaterState()
    if (fastOpMatched) {
      flushUnblockedPendingFastOps()
    }
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)
    if (shouldForceWaterRefreshAfterDirectOutcome(matchesToday, outcome)) {
      session?.refreshLiveFromServerThrottled(force = true)
    }
  }

  fun currentBaseNutrition(): NutritionSnapshot? = baseWatchContext.nutrition

  fun currentBaseWater(): WaterSnapshot? = baseWatchContext.water

  /**
   * Merges a direct watch → server live refresh into the store while preserving
   * phone-sourced UI settings and sleep.
   */
  fun applyDirectServerRefresh(snapshot: DirectLiveSnapshot) {
    val ownerId = activeOwnerId() ?: return
    if (snapshot.ownerId != ownerId || snapshot.day != CheckInDate.today()) return

    snapshot.waterGoalMl?.takeIf { it > 0.0 }?.let { goalMl ->
      _waterGoalMl.value = goalMl
      baseWatchContext = baseWatchContext.copy(waterGoalMl = goalMl)
    }
    snapshot.waterContainers?.let { containers ->
      _waterContainers.value = containers
      baseWatchContext = applyRefreshedContainersToBaseContext(baseWatchContext, containers)
    }
    if (snapshot.waterConsumedMl != null || snapshot.waterLog != null || snapshot.waterFromFoodMl != null) {
      val prev = _water.value?.takeIf { it.isToday }
      _water.value = WaterSnapshot(
        day = snapshot.day,
        consumedMl = snapshot.waterConsumedMl ?: prev?.consumedMl ?: 0.0,
        fromFoodMl = snapshot.waterFromFoodMl ?: prev?.fromFoodMl,
        log = snapshot.waterLog ?: prev?.log.orEmpty()
      )
    }
    snapshot.nutrition?.takeIf { it.day == snapshot.day }?.let { nut ->
      _nutrition.value = nut
      baseWatchContext = baseWatchContext.copy(nutrition = nut)
    }
    snapshot.exerciseSummary?.takeIf { it.day == snapshot.day }?.let { ex ->
      _exerciseSummary.value = ex
      baseWatchContext = baseWatchContext.copy(exerciseSummary = ex)
    }
    snapshot.steps?.takeIf { it.day == snapshot.day }?.let { st ->
      _steps.value = st
      baseWatchContext = baseWatchContext.copy(steps = st)
    }
    snapshot.stepGoal?.takeIf { it > 0 }?.let { goal ->
      _stepGoal.value = goal
      baseWatchContext = baseWatchContext.copy(stepGoal = goal)
    }
    if (snapshot.waterConsumedMl != null) {
      val (settledTaps, tapsChanged) = settleLogConfirmedWaterTapsOnRefresh(
        existingTaps = _pendingWaterTaps.value,
        baselines = waterConsumedBaseline,
        day = snapshot.day,
        hasAuthoritativeWaterMl = true
      )
      if (tapsChanged) {
        _pendingWaterTaps.value = settledTaps
        persistPendingWater()
      }
    }
    val medicationsOff = _watchContext.value.isFeatureOff("medications")
    if (!medicationsOff) {
      if (snapshot.medications != null && snapshot.medications.day == snapshot.day) {
        baseMedications = snapshot.medications
        baseWatchContext = baseWatchContext.copy(medications = snapshot.medications)
      } else if (snapshot.medicationStatusesByDoseId != null) {
        val curBaseMeds = baseMedications
        if (curBaseMeds != null && curBaseMeds.day == snapshot.day) {
          val updatedMeds = curBaseMeds.copy(
            doses = curBaseMeds.doses.map { d ->
              val serverStatus = snapshot.medicationStatusesByDoseId[d.id]
              if (serverStatus != null) d.copy(status = serverStatus) else d
            }
          )
          baseMedications = updatedMeds
          baseWatchContext = baseWatchContext.copy(medications = updatedMeds)
        }
      }
    }
    if (snapshot.history != null) {
      val prevHistory = baseHistory
      val prevBodyFatHistory = baseWatchContext.bodyFatHistory
      val mergedHistory = mergeDirectRefreshHistory(
        existing = prevHistory,
        refreshed = snapshot.history,
        snapshotDay = snapshot.day
      )
      val mergedBodyFatHistory = snapshot.bodyFatHistory?.let { refreshedBf ->
        mergeDirectRefreshHistory(
          existing = prevBodyFatHistory,
          refreshed = refreshedBf,
          snapshotDay = snapshot.day
        )
      } ?: prevBodyFatHistory
      val resolvedLast = resolveLastMetricsAfterDirectRefresh(
        snapshotDay = snapshot.day,
        todayBodyFatPercentage = snapshot.todayBodyFatPercentage,
        mergedHistory = mergedHistory,
        mergedBodyFatHistory = mergedBodyFatHistory,
        prevHistory = prevHistory,
        prevBodyFatHistory = prevBodyFatHistory,
        prevLastWeightKg = baseWatchContext.lastWeightKg,
        prevLastEntryDate = baseWatchContext.lastEntryDate,
        prevLastBodyFatPercentage = baseWatchContext.lastBodyFatPercentage,
        prevLastBodyFatDate = baseWatchContext.lastBodyFatDate,
        prevToday = baseWatchContext.today,
        prevTodayBodyFatPercentage = baseWatchContext.todayBodyFatPercentage
      )
      baseHistory = mergedHistory
      baseWatchContext = baseWatchContext.copy(
        today = snapshot.day,
        todayWeightKg = snapshot.todayWeightKg,
        todayBodyFatPercentage = snapshot.todayBodyFatPercentage,
        lastWeightKg = resolvedLast.lastWeightKg,
        lastBodyFatPercentage = resolvedLast.lastBodyFatPercentage,
        lastBodyFatDate = resolvedLast.lastBodyFatDate,
        lastEntryDate = resolvedLast.lastEntryDate,
        history = mergedHistory,
        bodyFatHistory = mergedBodyFatHistory
      )
    }
    val (nextFast, applyFastFromRefresh) = resolveFastForLiveRefresh(
      currentFast = _fast.value,
      snapshot = snapshot,
      pendingFastOps = pendingFastOps,
      ownerId = ownerId,
      fastingOff = _watchContext.value.isFeatureOff("fasting")
    )
    if (applyFastFromRefresh) {
      baseFast = nextFast
      baseWatchContext = baseWatchContext.copy(fast = nextFast, fastSynced = true)
      _fast.value = nextFast
      fastSyncOutcomeState = FastSyncOutcomeState()
      _fastSyncState.value = resolveFastSyncState(ownerPendingCount = 0, fastSyncFailed = false)
      // Keep unreconciledDirectFastIds / unreconciledDirectFastOwner intact until the phone
      // acknowledges those direct fast clientIds (or pushes an independently newer fast), so a
      // delayed stale phone context arriving after a direct fastEnd + direct server refresh
      // cannot resurrect the ended fast.
      val updatedWatermark = resolveUnreconciledDirectFastWatermarkAfterRefresh(
        unreconciledOwner = unreconciledDirectFastOwner,
        unreconciledIds = unreconciledDirectFastIds,
        currentWatermarkMs = unreconciledDirectFastWatermarkMs,
        refreshOwnerId = ownerId,
        refreshedFast = nextFast
      )
      if (updatedWatermark != unreconciledDirectFastWatermarkMs) {
        unreconciledDirectFastWatermarkMs = updatedWatermark
        persistUnreconciledDirectFast()
      }
    }
    patchPersistedContextJson(
      ackedClientId = null,
      entryDate = snapshot.day,
      localToday = snapshot.day,
      waterConsumedMl = snapshot.waterConsumedMl,
      waterLog = snapshot.waterLog,
      medicationStatuses = if (medicationsOff) null else snapshot.medicationStatusesByDoseId,
      refreshedMedications = if (medicationsOff) null else snapshot.medications,
      fastUpdated = applyFastFromRefresh,
      fast = if (applyFastFromRefresh) nextFast else null,
      bodyFatHistory = snapshot.bodyFatHistory,
      refreshedSnapshot = snapshot
    )
    if (!medicationsOff) {
      recomputeMedicationOverlay()
    }
    recomputeWeightOverlay()
    recomputeWeightSyncState()
    reseedDraftFromCurrentState(ownerId)
    recomputeWaterState()
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)
  }

  private fun buildPatchedContextJsonString(
    ackedClientId: String?,
    entryDate: String? = null,
    localToday: String = CheckInDate.today(),
    hasCheckIn: Boolean = false,
    checkInWeightKg: Double? = null,
    checkInBodyFat: Double? = null,
    waterConsumedMl: Double? = null,
    waterLog: List<WaterLogEntry>? = null,
    deletedWaterEntryId: String? = null,
    medicationDoseId: String? = null,
    medicationStatus: MedicationDoseStatus? = null,
    medicationStatuses: Map<String, MedicationDoseStatus>? = null,
    refreshedMedications: MedicationSnapshot? = null,
    fastUpdated: Boolean = false,
    fast: WatchFast? = null,
    bodyFatHistory: List<HistoryPoint>? = null,
    refreshedSnapshot: DirectLiveSnapshot? = null
  ): String? {
    val raw = prefs.getString("last_context_json", null) ?: return null
    return try {
      val obj = JSONObject(raw)
      patchContextJsonObject(
        obj = obj,
        ackedClientId = ackedClientId,
        entryDate = entryDate,
        localToday = localToday,
        hasCheckIn = hasCheckIn,
        checkInWeightKg = checkInWeightKg,
        checkInBodyFat = checkInBodyFat,
        waterConsumedMl = waterConsumedMl,
        waterLog = waterLog,
        deletedWaterEntryId = deletedWaterEntryId,
        medicationDoseId = medicationDoseId,
        medicationStatus = medicationStatus,
        medicationStatuses = medicationStatuses,
        refreshedMedications = refreshedMedications,
        fastUpdated = fastUpdated,
        fast = fast,
        bodyFatHistory = bodyFatHistory,
        refreshedSnapshot = refreshedSnapshot
      )
      obj.toString()
    } catch (_: Throwable) {
      null
    }
  }

  private fun writePendingFastOpsToEditor(editor: android.content.SharedPreferences.Editor) {
    editor.remove("pending_fast_client_ids")
    if (pendingFastOps.isEmpty()) {
      editor.remove("pending_fast_ops")
    } else {
      editor.putString("pending_fast_ops", serializePendingFastOps(pendingFastOps))
    }
  }

  private fun persistPendingFastOpsAndContextAtomically(patchedContextJson: String) {
    try {
      val editor = prefs.edit().putString("last_context_json", patchedContextJson)
      writePendingFastOpsToEditor(editor)
      editor.apply()
    } catch (_: Throwable) {}
  }

  private fun patchPersistedContextJson(
    ackedClientId: String?,
    entryDate: String? = null,
    localToday: String = CheckInDate.today(),
    hasCheckIn: Boolean = false,
    checkInWeightKg: Double? = null,
    checkInBodyFat: Double? = null,
    waterConsumedMl: Double? = null,
    waterLog: List<WaterLogEntry>? = null,
    deletedWaterEntryId: String? = null,
    medicationDoseId: String? = null,
    medicationStatus: MedicationDoseStatus? = null,
    medicationStatuses: Map<String, MedicationDoseStatus>? = null,
    refreshedMedications: MedicationSnapshot? = null,
    fastUpdated: Boolean = false,
    fast: WatchFast? = null,
    bodyFatHistory: List<HistoryPoint>? = null,
    refreshedSnapshot: DirectLiveSnapshot? = null,
    alsoPersistPendingFastOps: Boolean = false
  ): Boolean {
    val patched = buildPatchedContextJsonString(
      ackedClientId = ackedClientId,
      entryDate = entryDate,
      localToday = localToday,
      hasCheckIn = hasCheckIn,
      checkInWeightKg = checkInWeightKg,
      checkInBodyFat = checkInBodyFat,
      waterConsumedMl = waterConsumedMl,
      waterLog = waterLog,
      deletedWaterEntryId = deletedWaterEntryId,
      medicationDoseId = medicationDoseId,
      medicationStatus = medicationStatus,
      medicationStatuses = medicationStatuses,
      refreshedMedications = refreshedMedications,
      fastUpdated = fastUpdated,
      fast = fast,
      bodyFatHistory = bodyFatHistory,
      refreshedSnapshot = refreshedSnapshot
    ) ?: return false
    return try {
      val editor = prefs.edit().putString("last_context_json", patched)
      if (alsoPersistPendingFastOps) {
        writePendingFastOpsToEditor(editor)
      }
      editor.apply()
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun recomputeWaterState() {
    val todaySnap = _water.value?.takeIf { it.isToday }
    val serverMl = todaySnap?.consumedMl ?: 0.0

    // Settle non-logConfirmed SAVED taps once server consumedMl has advanced past their baseline
    val remainingTaps = _pendingWaterTaps.value.filter { tap ->
      if (!tap.isToday) return@filter false
      if (shouldSettleSavedTapByBaseline(tap, waterConsumedBaseline[tap.id], serverMl)) {
        waterConsumedBaseline.remove(tap.id)
        return@filter false
      }
      true
    }
    if (remainingTaps.size != _pendingWaterTaps.value.size) {
      _pendingWaterTaps.value = remainingTaps
      persistPendingWater()
    }

    // Settle SAVED deletes once the entry is no longer in server log
    val serverEntryIds = todaySnap?.log?.map { it.id }?.toSet().orEmpty()
    val remainingDeletes = _pendingWaterDeletes.value.filter { del ->
      del.isToday && (del.state == SyncState.QUEUED || serverEntryIds.contains(del.entryId))
    }
    if (remainingDeletes.size != _pendingWaterDeletes.value.size) {
      _pendingWaterDeletes.value = remainingDeletes
      persistPendingWater()
    }

    val savedOptimisticMl = remainingTaps
      .filter { it.state == SyncState.SAVED }
      .sumOf { it.volumeMl }
    val queuedOptimisticMl = remainingTaps
      .filter { it.state == SyncState.QUEUED }
      .sumOf { it.volumeMl }
    val deletedPendingMl = remainingDeletes
      .filter { serverEntryIds.contains(it.entryId) }
      .sumOf { it.volumeMl }

    val totalMl = max(0.0, serverMl + savedOptimisticMl + queuedOptimisticMl - deletedPendingMl)
    _effectiveWaterMl.value = totalMl
    _queuedWaterMl.value = queuedOptimisticMl

    val deletedIds = remainingDeletes.map { it.entryId }.toSet()
    val baseLog = todaySnap?.log.orEmpty().filterNot { deletedIds.contains(it.id) }
    val activeTimeFormat = _watchContext.value.timeFormat
    val pendingLog = filterPendingWaterLogTaps(remainingTaps)
      .sortedByDescending { it.createdAtMs }
      .map { tap ->
        val name = tap.containerName.ifBlank {
          _waterContainers.value.firstOrNull { it.id == tap.containerId }?.name
            ?: context.getString(R.string.water_default_drink)
        }
        WaterLogEntry(
          id = "pending_${tap.id}",
          name = name,
          volumeMl = tap.volumeMl,
          time = WearDirectApiClient.formatWaterLogTimestamp(tap.createdAtMs, activeTimeFormat),
          loggedAtMs = tap.createdAtMs.takeIf { it > 0L }
        )
      }
    _waterLogEntries.value = combineWaterLogNewestFirst(pendingLog, baseLog)

    _waterSyncState.value = when {
      remainingTaps.any { it.state == SyncState.FAILED } -> SyncState.FAILED
      remainingTaps.any { it.state == SyncState.QUEUED } || remainingDeletes.any { it.state == SyncState.QUEUED } -> SyncState.QUEUED
      else -> SyncState.SAVED
    }
  }

  /**
   * Toggles a scheduled medication dose between taken and pending and queues the mutation to the phone.
   */
  fun toggleMedication(dose: MedicationDose, refreshTiles: Boolean = true) {
    if (_watchContext.value.isFeatureOff("medications")) return
    val ownerId = activeOwnerId() ?: return
    val cur = _medications.value?.takeIf { it.isToday } ?: return
    val currentDose = cur.doses.firstOrNull { it.id == dose.id } ?: return
    val nextTaken = currentDose.status != MedicationDoseStatus.TAKEN
    val clientId = UUID.randomUUID().toString()
    val baseSnapDose = baseMedications?.takeIf { it.day == cur.day }?.doses?.firstOrNull { it.id == dose.id }
    val supersededSameDose = pendingMedicationTaps.any { it.day == cur.day && it.doseId == dose.id }
    val record = PendingMedicationRecord(
      id = clientId,
      doseId = dose.id,
      medicationId = dose.medicationId,
      scheduleId = dose.scheduleId,
      day = cur.day,
      taken = nextTaken,
      state = SyncState.QUEUED,
      ownerId = ownerId,
      baselineGeneratedAtMs = baseWatchContext.generatedAtMs,
      baselineStatus = baseSnapDose?.status ?: currentDose.status,
      hasSupersededInFlight = supersededSameDose
    )
    failedMedicationDoses = failedMedicationDoses - dose.id
    pendingMedicationTaps = appendQueuedMedicationRecord(pendingMedicationTaps, record)
    persistPendingMedications()
    recomputeMedicationOverlay()
    bumpMutationRevision()
    ComplicationUpdater.requestAll(context)
    if (refreshTiles) {
      TileUpdater.requestAll(context)
    }

    val payload = OutboundPayloads.medicationTaken(
      clientId = clientId,
      entryDate = cur.day,
      medicationId = dose.medicationId,
      scheduleId = dose.scheduleId,
      taken = nextTaken,
      ownerId = ownerId
    )
    session?.sendMessageOrQueue(payload, "medicationTaken")
    Haptics.success()
  }

  private fun recomputeMedicationOverlay() {
    val ownerId = activeOwnerId()
    val today = CheckInDate.today()
    val snap = baseMedications?.takeIf { it.isToday }
    val settledDoseKeys = mutableSetOf<Pair<String, String>>()
    val pass1 = pendingMedicationTaps.filter { rec ->
      if (ownerId != null && rec.ownerId != ownerId) return@filter false
      if (rec.day.isBlank()) return@filter false
      when {
        rec.state == SyncState.QUEUED && rec.superseded ->
          !baseWatchContext.ackedClientIds.contains(rec.id) && rec.day == today
        rec.state == SyncState.QUEUED -> {
          val settled = isQueuedMedicationRecordSettled(rec, baseWatchContext, snap)
          if (settled) settledDoseKeys.add(rec.day to rec.doseId)
          !settled
        }
        rec.day != today -> false
        else -> {
          val settled = isSavedMedicationRecordSettled(rec, baseWatchContext, snap)
          if (settled) settledDoseKeys.add(rec.day to rec.doseId)
          !settled
        }
      }
    }
    val retained = if (settledDoseKeys.isEmpty()) {
      pass1
    } else {
      pass1.filterNot { it.state == SyncState.QUEUED && it.superseded && settledDoseKeys.contains(it.day to it.doseId) }
    }
    if (retained.size != pendingMedicationTaps.size) {
      pendingMedicationTaps = retained
      persistPendingMedications()
    }
    if (snap == null) {
      _medications.value = null
      return
    }
    val byDose = effectiveMedicationRecordsByDose(retained, snap.day)
    val overlaid = snap.doses.map { d ->
      val pending = byDose[d.id]
      if (pending != null) {
        d.copy(status = if (pending.taken) MedicationDoseStatus.TAKEN else MedicationDoseStatus.PENDING)
      } else {
        d
      }
    }
    _medications.value = snap.copy(doses = overlaid)
  }

  private fun recomputeWeightOverlay() {
    val ownerId = activeOwnerId()
    val today = CheckInDate.today()
    val settledActiveDays = mutableSetOf<String>()
    val pass1 = pendingWeightCheckIns.filter { rec ->
      if (ownerId != null && rec.ownerId != ownerId) return@filter false
      when {
        rec.state == SyncState.QUEUED && rec.superseded ->
          !baseWatchContext.ackedClientIds.contains(rec.id) && CheckInDate.daysBetween(rec.day, today) <= 1
        rec.state == SyncState.QUEUED -> {
          val settled = isQueuedWeightRecordSettled(rec, baseWatchContext, baseHistory)
          if (settled) settledActiveDays.add(rec.day)
          !settled
        }
        rec.state == SyncState.SAVED -> {
          val settled = isSavedWeightRecordSettled(rec, baseWatchContext, baseHistory)
          if (settled) settledActiveDays.add(rec.day)
          !settled
        }
        else -> true
      }
    }
    val unsettled = if (settledActiveDays.isEmpty()) {
      pass1
    } else {
      pass1.filterNot { it.state == SyncState.QUEUED && it.superseded && settledActiveDays.contains(it.day) }
    }
    if (unsettled.size != pendingWeightCheckIns.size) {
      pendingWeightCheckIns = unsettled
      persistPendingWeight()
    }
    val orderedUnsettled = orderWeightOverlayRecords(unsettled)
    if (orderedUnsettled.isEmpty()) {
      _watchContext.value = baseWatchContext
      _history.value = baseHistory
      return
    }

    val historyByDay = sortedMapOf<String, HistoryPoint>()
    for (pt in baseHistory) {
      if (pt.day.isNotBlank()) {
        historyByDay[pt.day] = pt
      }
    }
    for (rec in orderedUnsettled) {
      val contextSameDayBf = if (baseWatchContext.today == rec.day) {
        baseWatchContext.todayBodyFatPercentage
      } else {
        null
      }
      val resolvedBf = rec.bodyFatPercentage
        ?: rec.inheritedBodyFatPercentage
        ?: historyByDay[rec.day]?.bodyFatPercentage
        ?: contextSameDayBf
      historyByDay[rec.day] = HistoryPoint(
        day = rec.day,
        weightKg = rec.weightKg,
        bodyFatPercentage = resolvedBf
      )
    }
    val nextHistory = historyByDay.values.toList()
    val todayPending = orderedUnsettled.lastOrNull { it.day == today }
    val resolvedLast = resolveLastReadingAfterOverlay(
      baseWatchContext = baseWatchContext,
      history = nextHistory,
      today = today,
      hasTodayOverlay = todayPending != null
    )
    val nextLastWeightKg = resolvedLast.weightKg
    val nextLastBf = resolvedLast.bodyFatPercentage
    val nextLastEntryDate = resolvedLast.entryDate

    if (todayPending == null) {
      _history.value = nextHistory
      _watchContext.value = baseWatchContext.copy(
        lastWeightKg = nextLastWeightKg,
        lastBodyFatPercentage = nextLastBf,
        lastEntryDate = nextLastEntryDate,
        history = nextHistory
      )
      return
    }

    val isSameDay = baseWatchContext.today == todayPending.day
    val baseTodayHistoryBf = baseHistory.lastOrNull { it.day == todayPending.day }?.bodyFatPercentage
    val resolvedTodayBf = todayPending.bodyFatPercentage
      ?: todayPending.inheritedBodyFatPercentage
      ?: historyByDay[todayPending.day]?.bodyFatPercentage
      ?: (if (isSameDay) baseWatchContext.todayBodyFatPercentage else null)
      ?: baseTodayHistoryBf

    _history.value = nextHistory
    _watchContext.value = baseWatchContext.copy(
      today = todayPending.day,
      todayWeightKg = todayPending.weightKg,
      todayBodyFatPercentage = resolvedTodayBf,
      lastWeightKg = nextLastWeightKg,
      lastBodyFatPercentage = nextLastBf,
      lastEntryDate = nextLastEntryDate,
      history = nextHistory
    )
    if (!baseWatchContext.today.isNullOrEmpty() && !isSameDay) {
      _scheduledWorkouts.value = emptyList()
    }
  }

  private fun recomputeFastOverlay() {
    val ownerId = activeOwnerId()
    val ownerPending = pendingFastOps.filter { ownerId == null || it.ownerId == ownerId }
    val activeOp = ownerPending.lastOrNull()
    _fast.value = if (activeOp != null) activeOp.toOptimisticWatchFast() else baseFast
    _fastSyncState.value = resolveFastSyncState(
      ownerPendingCount = ownerPending.size,
      fastSyncFailed = fastSyncOutcomeState.isFailed
    )
  }

  fun endFast() {
    // Fasting off in the phone app: nothing is queued or sent from the watch.
    if (_watchContext.value.isFeatureOff("fasting")) return
    val ownerId = activeOwnerId() ?: return
    val currentFast = _fast.value ?: return
    val endedAtMs = System.currentTimeMillis()
    val clientId = UUID.randomUUID().toString()
    if (!canEnqueuePendingFastOp(pendingFastOps, ownerId, clientId)) {
      fastSyncOutcomeState = applyFastOpOutcome(
        state = fastSyncOutcomeState,
        opOrderSeq = fastOpOrderSeq.incrementAndGet(),
        ok = false
      )
      _fastSyncState.value = SyncState.FAILED
      Haptics.failure()
      return
    }
    val op = PendingFastOp(
      clientId = clientId,
      ownerId = ownerId,
      kind = "fastEnd",
      startedAtMs = currentFast.startedAtMs,
      fastId = currentFast.id,
      endedAtMs = endedAtMs,
      orderSeq = fastOpOrderSeq.incrementAndGet()
    )
    fastSyncOutcomeState = FastSyncOutcomeState()
    pendingFastOps = recordPendingFastOp(pendingFastOps, op)
    persistPendingFastOps()
    _fastSyncState.value = SyncState.QUEUED
    _fast.value = null
    bumpMutationRevision()
    ComplicationUpdater.requestAll(context)
    if (!hasEarlierUnsettledFastOp(pendingFastOps, ownerId, op.clientId)) {
      buildPendingFastOutboundPayload(op)?.let { payload ->
        session?.sendMessageOrQueue(payload, "fastEnd")
      }
    }
    Haptics.stop()
  }

  fun startFast(presetId: String, hours: Double) {
    if (_watchContext.value.isFeatureOff("fasting")) return
    val ownerId = activeOwnerId() ?: return
    val nowMs = System.currentTimeMillis()
    val targetMs = nowMs + (hours * 3600_000.0).toLong()
    val clientId = UUID.randomUUID().toString()
    if (!canEnqueuePendingFastOp(pendingFastOps, ownerId, clientId)) {
      fastSyncOutcomeState = applyFastOpOutcome(
        state = fastSyncOutcomeState,
        opOrderSeq = fastOpOrderSeq.incrementAndGet(),
        ok = false
      )
      _fastSyncState.value = SyncState.FAILED
      Haptics.failure()
      return
    }
    val op = PendingFastOp(
      clientId = clientId,
      ownerId = ownerId,
      kind = "fastStart",
      presetId = presetId,
      hours = hours,
      startedAtMs = nowMs,
      orderSeq = fastOpOrderSeq.incrementAndGet()
    )
    fastSyncOutcomeState = FastSyncOutcomeState()
    pendingFastOps = recordPendingFastOp(pendingFastOps, op)
    persistPendingFastOps()
    _fastSyncState.value = SyncState.QUEUED
    _fast.value = WatchFast(
      startedAtMs = nowMs,
      targetEndAtMs = targetMs,
      label = presetId
    )
    bumpMutationRevision()
    ComplicationUpdater.requestAll(context)
    if (!hasEarlierUnsettledFastOp(pendingFastOps, ownerId, op.clientId)) {
      buildPendingFastOutboundPayload(op)?.let { payload ->
        session?.sendMessageOrQueue(payload, "fastStart")
      }
    }
    Haptics.start()
  }

  fun updateLiveSteps(stepsCount: Int) {
    val cur = _steps.value
    val today = CheckInDate.today()
    if (cur != null && cur.day == today) {
      if (stepsCount > cur.count) {
        _steps.value = cur.copy(count = stepsCount)
      }
    } else if (stepsCount > 0) {
      _steps.value = StepsSnapshot(day = today, count = stepsCount)
    }
  }

  fun hasPendingFastStartBefore(ownerId: String, endClientId: String): Boolean =
    hasPendingFastStartBefore(pendingFastOps, ownerId, endClientId)

  fun hasEarlierUnsettledFastOp(ownerId: String, clientId: String): Boolean =
    hasEarlierUnsettledFastOp(pendingFastOps, ownerId, clientId)

  /**
   * Resets all cached account state, snapshots, and persisted preferences on sign-out or account switch.
   * Returns the highest retired account generation (`newGen - 1L`).
   */
  fun clearAccountState(
    newOwnerId: String? = null,
    expectedCredentialWriteId: Long? = null
  ): Long {
    val nextGen = bumpAccountGeneration()
    bumpMutationRevision()
    val storedCredOwner = WearServerCredentialsStore.storedOwnerId(context)
    if (
      newOwnerId.isNullOrEmpty() ||
      (storedCredOwner != null && storedCredOwner != newOwnerId)
    ) {
      val matchedWriteId = WearServerCredentialsStore.disableCredentialsInMemoryIfWriteIdMatches(
        context = context,
        expectedWriteId = expectedCredentialWriteId
      )
      if (matchedWriteId != null) {
        scope.launch(Dispatchers.IO) {
          if (matchedWriteId > 0L) {
            WearServerCredentialsStore.clearIfWriteIdMatches(context, matchedWriteId)
          } else if (newOwnerId.isNullOrEmpty()) {
            WearServerCredentialsStore.tryClearForRevocation(
              context = context,
              generation = null,
              activeContextGeneration = 0L,
              expectedWriteId = matchedWriteId
            )
          }
        }
      }
    }
    confirmedOwnerId = newOwnerId?.takeIf { it.isNotEmpty() }
    accountActionToken = if (confirmedOwnerId != null) newActionToken() else ""
    acceptedContextSeq.set(0L)
    baseWatchContext = WatchContext.empty
    baseHistory = emptyList()
    baseMedications = null
    baseFast = null
    pendingMedicationTaps = emptyList()
    failedMedicationDoses = emptyMap()
    pendingWeightCheckIns = emptyList()
    failedWeightDays = emptySet()
    rejectedWeightDraft = null
    pendingFastOps = emptyList()
    fastSyncOutcomeState = FastSyncOutcomeState()
    _watchContext.value = WatchContext.empty
    _history.value = emptyList()
    _water.value = null
    _pendingWaterTaps.value = emptyList()
    _pendingWaterDeletes.value = emptyList()
    _effectiveWaterMl.value = 0.0
    _queuedWaterMl.value = 0.0
    _waterLogEntries.value = emptyList()
    _waterSyncState.value = SyncState.SAVED
    _waterContainers.value = emptyList()
    _waterTilePage.value = 0
    _medicationTilePage.value = 0
    _nutrition.value = null
    _medications.value = null
    _startableWorkouts.value = emptyList()
    _scheduledWorkouts.value = emptyList()
    _fast.value = null
    _fastSyncState.value = SyncState.SAVED
    _steps.value = null
    _sleep.value = null
    _exerciseSummary.value = null
    synchronized(activeWorkoutOwners) {
      activeWorkoutOwners.clear()
    }
    workoutPageActive = false
    _workoutActive.value = false
    _workoutPinnedForMediaControls.value = false
    _enabledPages.value = WatchPage.defaultOrder
    WorkoutSensorForegroundService.stop(context)
    _draftWeight.value = 75.0
    _draftBodyFat.value = 18.0
    _hasBodyFatSeed.value = false
    userEditedWeight = false
    userEditedBodyFat = false
    lastDraftSeedDay = ""
    _syncState.value = SyncState.SAVED
    waterConsumedBaseline.clear()
    unreconciledDirectWaterDay = ""
    unreconciledDirectWaterIds = emptySet()
    deferredAckedWaterTapIds = emptySet()
    unreconciledDirectFastOwner = ""
    unreconciledDirectFastIds = emptySet()
    unreconciledDirectFastWatermarkMs = 0L
    unreconciledDirectMedOverrides = emptyMap()
    unreconciledDirectCheckInOverrides = emptyMap()
    synchronized(cancelledWaterTapIds) {
      cancelledWaterTapIds.clear()
    }
    val editor = prefs.edit()
      .remove("last_context_json")
      .remove("last_context_seq")
      .remove("pending_water_taps")
      .remove("pending_water_deletes")
      .remove("unreconciled_direct_water_day")
      .remove("unreconciled_direct_water_ids")
      .remove("deferred_acked_water_tap_ids")
      .remove("unreconciled_direct_fast_owner")
      .remove("unreconciled_direct_fast_ids")
      .remove("unreconciled_direct_fast_watermark_ms")
      .remove("unreconciled_direct_med_overrides")
      .remove("unreconciled_direct_checkin_overrides")
      .remove("cancelled_water_tap_ids")
      .remove("pending_med_taps")
      .remove("pending_weight_checkin")
      .remove("failed_weight_days")
      .remove("rejected_weight_draft")
      .remove("pending_fast_ops")
      .remove("pending_fast_client_ids")
    if (confirmedOwnerId != null) {
      editor.putString("context_owner_id", confirmedOwnerId)
      editor.putString("account_action_token", accountActionToken)
    } else {
      editor.remove("context_owner_id")
      editor.remove("account_action_token")
    }
    editor.apply()
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)
    return nextGen - 1L
  }

  /**
   * Applies a remote context JSON payload from the phone, validating account ownership and refreshing complications and tiles.
   */
  fun applyRemoteContextJson(obj: JSONObject, rawJson: String? = null) {
    val incomingOwner = obj.optStringOrNull("workoutServerId")?.takeIf { it.isNotEmpty() }
    val storedOwner = confirmedOwnerId ?: prefs.getString("context_owner_id", null)?.takeIf { it.isNotEmpty() }
    val hadConfirmedOwner = !storedOwner.isNullOrEmpty() && storedOwner == incomingOwner
    val hasContextGen = obj.has("contextGeneration")
    val incomingContextGen = obj.optLong("contextGeneration", 0L)
    val incomingContextSeq = obj.optLong("contextSeq", 0L)
    if (rawJson != null) {
      val prevAcceptedGen = acceptedContextGeneration.get()
      val prevAcceptedSeq = acceptedContextSeq.get()
      val requireStrictlyNewer = storedOwner != null && incomingOwner != storedOwner
      if (
        !WearServerCredentialsStore.shouldAcceptRemoteContext(
          context = context,
          hasContextGeneration = hasContextGen,
          incomingContextGen = incomingContextGen,
          currentAcceptedContextGen = prevAcceptedGen,
          requireStrictlyNewerContextGen = requireStrictlyNewer,
          incomingContextSeq = incomingContextSeq,
          currentAcceptedContextSeq = prevAcceptedSeq
        )
      ) {
        return
      }
      if (incomingOwner == null || (storedOwner != null && incomingOwner != storedOwner)) {
        val retiredGen = clearAccountState(newOwnerId = incomingOwner)
        session?.clearQueuedWatchTransfers(retiredThroughGeneration = retiredGen)
        if (incomingContextGen > 0L) {
          val nextAccepted = maxOf(prevAcceptedGen, incomingContextGen)
          acceptedContextGeneration.set(nextAccepted)
          val nextSeq = if (incomingOwner != null) incomingContextSeq.coerceAtLeast(0L) else 0L
          acceptedContextSeq.set(nextSeq)
          if (incomingOwner == null) {
            prefs.edit()
              .putLong("last_context_generation", nextAccepted)
              .remove("last_context_seq")
              .apply()
          }
        }
        if (incomingOwner == null) return
      } else {
        if (incomingContextGen > 0L) {
          val nextAccepted = maxOf(prevAcceptedGen, incomingContextGen)
          acceptedContextGeneration.set(nextAccepted)
          val nextSeq = if (incomingContextGen > prevAcceptedGen) {
            incomingContextSeq.coerceAtLeast(0L)
          } else {
            maxOf(prevAcceptedSeq, incomingContextSeq)
          }
          acceptedContextSeq.set(nextSeq)
        }
        confirmedOwnerId = incomingOwner
        bumpMutationRevision()
      }
    }

    val today = CheckInDate.today()
    val previousUnit = _unit.value
    val nextCtx = ContextPayloadMapper.parseContext(obj, baseWatchContext)

    val waterReconcile = if (rawJson != null) {
      val result = reconcileIncomingPhoneWater(
        today = today,
        unreconciledIds = unreconciledDirectWaterIds,
        unreconciledDay = unreconciledDirectWaterDay,
        currentLocalWater = _water.value,
        incomingPhoneWater = nextCtx.water,
        incomingAckedClientIds = nextCtx.ackedClientIds,
        deferredAckedIds = deferredAckedWaterTapIds
      )
      if (result.settledIds.isNotEmpty() && !result.preservedLocalDirectWater && result.effectiveWater != null) {
        var taps = _pendingWaterTaps.value
        var tapsChanged = false
        for (settledId in result.settledIds) {
          val (nextTaps, changed) = settleConfirmedWaterTap(taps, waterConsumedBaseline, settledId)
          if (changed) {
            taps = nextTaps
            tapsChanged = true
          }
        }
        if (tapsChanged) {
          _pendingWaterTaps.value = taps
          persistPendingWater()
        }
      }
      unreconciledDirectWaterIds = result.remainingIds
      deferredAckedWaterTapIds = result.deferredAckedIds
      unreconciledDirectWaterDay = if (result.remainingIds.isEmpty() && result.deferredAckedIds.isEmpty()) "" else today
      persistUnreconciledDirectWater()
      result
    } else {
      null
    }

    val incomingFastKnown = obj.optBoolean("fastKnown", false) || obj.has("fast")
    val fastReconcile = if (rawJson != null) {
      val result = reconcileIncomingPhoneFast(
        ownerId = incomingOwner ?: activeOwnerId(),
        unreconciledIds = unreconciledDirectFastIds,
        unreconciledOwner = unreconciledDirectFastOwner,
        unreconciledStartedAtWatermarkMs = unreconciledDirectFastWatermarkMs,
        currentLocalBaseFast = baseFast,
        incomingPhoneFast = nextCtx.fast,
        incomingFastKnown = incomingFastKnown,
        incomingAckedClientIds = nextCtx.ackedClientIds
      )
      unreconciledDirectFastIds = result.remainingIds
      if (result.remainingIds.isEmpty()) {
        unreconciledDirectFastOwner = ""
        unreconciledDirectFastWatermarkMs = 0L
      }
      persistUnreconciledDirectFast()
      result
    } else {
      null
    }

    val effectiveOwner = incomingOwner ?: activeOwnerId()
    val medReconcile = if (rawJson != null) {
      val result = reconcileIncomingPhoneMedications(
        ownerId = effectiveOwner,
        today = today,
        unreconciled = unreconciledDirectMedOverrides,
        currentLocalMedications = baseMedications,
        incomingPhoneMedications = nextCtx.medications,
        incomingAckedClientIds = nextCtx.ackedClientIds
      )
      unreconciledDirectMedOverrides = result.remaining
      persistUnreconciledDirectMedOverrides()
      result
    } else {
      null
    }

    var effectiveBaseCtx = if (waterReconcile?.preservedLocalDirectWater == true && waterReconcile.effectiveWater != null) {
      nextCtx.copy(water = waterReconcile.effectiveWater)
    } else {
      nextCtx
    }
    if (fastReconcile?.preservedLocalDirectFast == true) {
      effectiveBaseCtx = effectiveBaseCtx.copy(fast = fastReconcile.effectiveFast, fastSynced = true)
    }
    if (medReconcile?.preservedLocalDirectMedications == true) {
      effectiveBaseCtx = effectiveBaseCtx.copy(medications = medReconcile.effectiveMedications)
    }
    val checkInReconcile = if (rawJson != null) {
      val result = reconcileIncomingPhoneCheckIns(
        ownerId = effectiveOwner,
        today = today,
        unreconciled = unreconciledDirectCheckInOverrides,
        incomingCtx = effectiveBaseCtx,
        incomingAckedClientIds = nextCtx.ackedClientIds
      )
      unreconciledDirectCheckInOverrides = result.remaining
      persistUnreconciledDirectCheckInOverrides()
      result
    } else {
      null
    }
    if (checkInReconcile?.preservedLocalDirectCheckIns == true) {
      effectiveBaseCtx = checkInReconcile.effectiveContext
    }

    baseWatchContext = effectiveBaseCtx
    val effectiveUnit = effectiveBaseCtx.effectiveWeightUnit
    _unit.value = effectiveUnit
    if (userEditedWeight && previousUnit != effectiveUnit) {
      val kg = previousUnit.toKg(_draftWeight.value)
      _draftWeight.value = clampAndSnap(effectiveUnit.fromKg(kg), effectiveUnit)
    }
    baseHistory = effectiveBaseCtx.history
    _waterContainers.value = effectiveBaseCtx.waterContainers ?: emptyList()
    effectiveBaseCtx.waterGoalMl?.let { _waterGoalMl.value = it }
    effectiveBaseCtx.waterDisplayUnit?.let { _waterDisplayUnit.value = it }
    _nutrition.value = effectiveBaseCtx.nutrition?.takeIf { it.isToday }
    baseMedications = effectiveBaseCtx.medications
    _startableWorkouts.value = effectiveBaseCtx.startableWorkouts ?: emptyList()
    _scheduledWorkouts.value = if (effectiveBaseCtx.today.isNullOrEmpty() || effectiveBaseCtx.today == today) {
      effectiveBaseCtx.scheduledWorkouts ?: emptyList()
    } else {
      emptyList()
    }
    baseFast = effectiveBaseCtx.fast
    _steps.value = effectiveBaseCtx.steps?.takeIf { it.isToday } ?: _steps.value?.takeIf { it.isToday }
    effectiveBaseCtx.stepGoal?.let { _stepGoal.value = it }
    _sleep.value = effectiveBaseCtx.sleep?.takeIf { it.isToday }
    _exerciseSummary.value = effectiveBaseCtx.exerciseSummary?.takeIf { it.isToday }
    updateEnabledPages(effectiveBaseCtx)

    if (rawJson != null) {
      if (incomingOwner != null) {
        val tok = ensureActionToken()
        val basePersistJson = ContextPayloadMapper.persistableContextJson(rawJson, effectiveBaseCtx)
        val waterPatchedJson = if (waterReconcile?.preservedLocalDirectWater == true && waterReconcile.effectiveWater != null) {
          applyPreservedWaterToContextJson(basePersistJson, waterReconcile.effectiveWater)
        } else {
          basePersistJson
        }
        val fastPatchedJson = if (fastReconcile?.preservedLocalDirectFast == true) {
          applyPreservedFastToContextJson(waterPatchedJson, fastReconcile.effectiveFast)
        } else if (!incomingFastKnown && effectiveBaseCtx.fastSynced) {
          applyPreservedFastToContextJson(waterPatchedJson, effectiveBaseCtx.fast)
        } else {
          waterPatchedJson
        }
        val medPatchedJson = if (medReconcile?.preservedLocalDirectMedications == true && medReconcile.effectiveMedications != null) {
          applyPreservedMedicationsToContextJson(fastPatchedJson, medReconcile.effectiveMedications)
        } else {
          fastPatchedJson
        }
        val finalPersistJson = if (checkInReconcile?.preservedLocalDirectCheckIns == true) {
          applyPreservedCheckInsToContextJson(medPatchedJson, checkInReconcile.effectiveContext)
        } else {
          medPatchedJson
        }
        val ed = prefs.edit()
          .putString("context_owner_id", incomingOwner)
          .putString("account_action_token", tok)
          .putString("last_context_json", finalPersistJson)
        val curGen = acceptedContextGeneration.get()
        if (curGen > 0L) {
          ed.putLong("last_context_generation", curGen)
          val curSeq = acceptedContextSeq.get()
          if (curSeq > 0L) {
            ed.putLong("last_context_seq", curSeq)
          } else {
            ed.remove("last_context_seq")
          }
        }
        ed.apply()
      } else {
        val ed = prefs.edit()
          .remove("context_owner_id")
          .remove("account_action_token")
          .remove("last_context_json")
          .remove("last_context_seq")
        if (incomingContextGen > 0L) {
          ed.putLong("last_context_generation", maxOf(acceptedContextGeneration.get(), incomingContextGen))
        }
        ed.apply()
      }
    }

    var sawFailedFastInPayload = false
    var sawAckedFastInPayload = false
    var anyFastSettledInPayload = false
    var lastPromotedFastAckId: String? = null
    var promotedFastPendingPersist = false
    for (failedId in effectiveBaseCtx.failedClientIds) {
      if (pendingFastOps.any { it.clientId == failedId }) {
        sawFailedFastInPayload = true
        anyFastSettledInPayload = true
      }
      acknowledge(failedId, false, deferRecompute = true)
    }
    val ackedFastOpsByOrder = effectiveBaseCtx.ackedClientIds
      .mapNotNull { id -> pendingFastOps.firstOrNull { it.clientId == id } }
      .sortedBy { it.orderSeq }
    val ackedNonFastIds = effectiveBaseCtx.ackedClientIds.filter { id ->
      ackedFastOpsByOrder.none { it.clientId == id }
    }
    for (matched in ackedFastOpsByOrder) {
      sawAckedFastInPayload = true
      anyFastSettledInPayload = true
      if (!incomingFastKnown) {
        val promoted = matched.toOptimisticWatchFast()
        baseFast = promoted
        baseWatchContext = baseWatchContext.copy(fast = promoted, fastSynced = true)
        lastPromotedFastAckId = matched.clientId
        promotedFastPendingPersist = true
      }
      acknowledge(matched.clientId, true, deferRecompute = true)
    }
    for (ackedId in ackedNonFastIds) {
      acknowledge(ackedId, true, deferRecompute = true)
    }
    if (anyFastSettledInPayload) {
      if (promotedFastPendingPersist) {
        val patched = buildPatchedContextJsonString(
          ackedClientId = lastPromotedFastAckId,
          fastUpdated = true,
          fast = baseFast
        )
        if (patched != null) {
          persistPendingFastOpsAndContextAtomically(patched)
        }
      } else {
        persistPendingFastOps()
      }
    }
    if (
      rawJson != null &&
      incomingFastKnown &&
      !sawFailedFastInPayload &&
      !(sawAckedFastInPayload && fastSyncOutcomeState.isFailed) &&
      pendingFastOps.none { it.ownerId == (incomingOwner ?: activeOwnerId()) }
    ) {
      fastSyncOutcomeState = FastSyncOutcomeState()
    }

    _water.value = if (rawJson != null) {
      waterReconcile?.effectiveWater
    } else {
      nextCtx.water?.takeIf { it.isToday }
    }
    recomputeFastOverlay()
    recomputeMedicationOverlay()
    recomputeWeightOverlay()
    recomputeWeightSyncState()
    reseedDraftFromCurrentState(incomingOwner ?: activeOwnerId())
    recomputeWaterState()

    if (rawJson != null && incomingOwner != null) {
      val missingStoredCreds = WearServerCredentialsStore.storedOwnerId(context) != incomingOwner
      if (!hadConfirmedOwner || missingStoredCreds) {
        session?.onOwnerConfirmed()
      } else {
        resendQueued()
      }
    }
    ComplicationUpdater.requestAll(context)
    TileUpdater.requestAll(context)
  }

  private fun reseedDraftFromCurrentState(effectiveOwner: String? = activeOwnerId()) {
    val effectiveUnit = _unit.value
    val overlaidCtx = _watchContext.value
    val overlaidHist = _history.value
    val today = CheckInDate.today()
    lastDraftSeedDay = today
    val hasCurrentDayWeight = (overlaidCtx.today == null || overlaidCtx.today == today) &&
      overlaidCtx.todayWeightKg != null
    val datedWeights = sortedMapOf<String, Double>()
    if (!overlaidCtx.lastEntryDate.isNullOrBlank() && overlaidCtx.lastEntryDate <= today && overlaidCtx.lastWeightKg != null) {
      datedWeights[overlaidCtx.lastEntryDate] = overlaidCtx.lastWeightKg
    }
    if (!overlaidCtx.today.isNullOrBlank() && overlaidCtx.today < today && overlaidCtx.todayWeightKg != null) {
      datedWeights[overlaidCtx.today] = overlaidCtx.todayWeightKg
    }
    for (pt in overlaidHist) {
      if (pt.day.isNotBlank() && pt.day <= today) {
        datedWeights[pt.day] = pt.weightKg
      }
    }
    if (hasCurrentDayWeight) {
      datedWeights[today] = overlaidCtx.todayWeightKg!!
    }
    val fallbackLastWeightKg = if (overlaidCtx.lastEntryDate.isNullOrBlank() || overlaidCtx.lastEntryDate <= today) {
      overlaidCtx.lastWeightKg
    } else {
      null
    }
    val seedKg = if (hasCurrentDayWeight) {
      overlaidCtx.todayWeightKg
    } else {
      datedWeights.values.lastOrNull() ?: fallbackLastWeightKg
    }
    val activeRejection = rejectedWeightDraft?.takeIf {
      it.day == today && (effectiveOwner == null || it.ownerId == effectiveOwner)
    }
    if (!userEditedWeight) {
      val targetKg = activeRejection?.weightKg ?: seedKg
      if (targetKg != null) {
        _draftWeight.value = clampAndSnap(effectiveUnit.fromKg(targetKg), effectiveUnit)
      } else {
        _draftWeight.value = clampAndSnap(effectiveUnit.fromKg(75.0), effectiveUnit)
      }
    }

    val seedBf = resolveBodyFatSeed(overlaidCtx, overlaidHist, today)
    val targetBf = activeRejection?.bodyFatPercentage ?: seedBf
    if (targetBf != null) {
      _hasBodyFatSeed.value = true
      if (!userEditedBodyFat) {
        _draftBodyFat.value = clampBodyFat(targetBf)
      }
    } else if (!userEditedBodyFat) {
      _hasBodyFatSeed.value = false
      _draftBodyFat.value = 18.0
    }
  }

  fun handleAck(status: String) {
    _syncState.value = if (status == "failed") SyncState.FAILED else SyncState.SAVED
  }

  private fun persistPendingMedications() {
    try {
      val arr = JSONArray()
      for (m in pendingMedicationTaps) {
        val obj = JSONObject()
          .put("id", m.id)
          .put("doseId", m.doseId)
          .put("medicationId", m.medicationId)
          .put("scheduleId", m.scheduleId)
          .put("day", m.day)
          .put("taken", m.taken)
          .put("state", m.state.name)
          .put("ownerId", m.ownerId)
        if (m.baselineGeneratedAtMs != null) {
          obj.put("baselineGeneratedAtMs", m.baselineGeneratedAtMs)
        }
        if (m.baselineStatus != null) {
          obj.put("baselineStatus", m.baselineStatus.name)
        }
        if (m.hasSupersededInFlight) {
          obj.put("hasSupersededInFlight", true)
        }
        if (m.superseded) {
          obj.put("superseded", true)
        }
        arr.put(obj)
      }
      prefs.edit().putString("pending_med_taps", arr.toString()).apply()
    } catch (_: Throwable) {}
  }

  private fun persistPendingWeight() {
    try {
      val editor = prefs.edit()
      if (pendingWeightCheckIns.isEmpty()) {
        editor.remove("pending_weight_checkin")
      } else {
        val arr = JSONArray()
        for (cur in pendingWeightCheckIns) {
          val obj = JSONObject()
            .put("id", cur.id)
            .put("day", cur.day)
            .put("weightKg", cur.weightKg)
            .put("state", cur.state.name)
            .put("ownerId", cur.ownerId)
          if (cur.bodyFatPercentage != null) {
            obj.put("bodyFatPercentage", cur.bodyFatPercentage)
          }
          if (cur.baselineGeneratedAtMs != null) {
            obj.put("baselineGeneratedAtMs", cur.baselineGeneratedAtMs)
          }
          if (cur.baselineWeightKg != null) {
            obj.put("baselineWeightKg", cur.baselineWeightKg)
          }
          if (cur.baselineBodyFatPercentage != null) {
            obj.put("baselineBodyFatPercentage", cur.baselineBodyFatPercentage)
          }
          if (cur.hasSupersededInFlight) {
            obj.put("hasSupersededInFlight", true)
          }
          if (cur.superseded) {
            obj.put("superseded", true)
          }
          if (cur.inheritedBodyFatPercentage != null) {
            obj.put("inheritedBodyFatPercentage", cur.inheritedBodyFatPercentage)
          }
          arr.put(obj)
        }
        editor.putString("pending_weight_checkin", arr.toString())
      }
      if (failedWeightDays.isEmpty()) {
        editor.remove("failed_weight_days")
      } else {
        val failedArr = JSONArray()
        for (d in failedWeightDays) {
          failedArr.put(d)
        }
        editor.putString("failed_weight_days", failedArr.toString())
      }
      val rej = rejectedWeightDraft
      if (rej == null) {
        editor.remove("rejected_weight_draft")
      } else {
        val rejObj = JSONObject()
          .put("day", rej.day)
          .put("weightKg", rej.weightKg)
          .put("omittedBodyFat", rej.omittedBodyFat)
          .put("ownerId", rej.ownerId)
        if (rej.bodyFatPercentage != null) {
          rejObj.put("bodyFatPercentage", rej.bodyFatPercentage)
        }
        editor.putString("rejected_weight_draft", rejObj.toString())
      }
      editor.apply()
    } catch (_: Throwable) {}
  }

  private fun restorePersistedPendingEdits() {
    val persistedOwner = prefs.getString("context_owner_id", null)?.takeIf { it.isNotEmpty() }
    if (persistedOwner == null) {
      prefs.edit()
        .remove("pending_med_taps")
        .remove("pending_weight_checkin")
        .remove("failed_weight_days")
        .remove("rejected_weight_draft")
        .remove("pending_fast_ops")
        .remove("pending_fast_client_ids")
        .remove("unreconciled_direct_fast_owner")
        .remove("unreconciled_direct_fast_ids")
        .remove("unreconciled_direct_fast_watermark_ms")
        .remove("unreconciled_direct_med_overrides")
        .remove("unreconciled_direct_checkin_overrides")
        .remove("cancelled_water_tap_ids")
        .apply()
      return
    }
    val today = CheckInDate.today()
    try {
      val medRaw = prefs.getString("pending_med_taps", null)
      if (!medRaw.isNullOrBlank()) {
        val arr = JSONArray(medRaw)
        val meds = mutableListOf<PendingMedicationRecord>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val day = o.optString("day")
          val itemOwner = o.optString("ownerId", "")
          val state = try {
            SyncState.valueOf(o.optString("state", "QUEUED"))
          } catch (_: Throwable) {
            SyncState.QUEUED
          }
          if (day.isBlank() || itemOwner != persistedOwner || (day != today && state != SyncState.QUEUED)) continue
          val medBaseGenMs = if (o.has("baselineGeneratedAtMs") && !o.isNull("baselineGeneratedAtMs")) {
            o.optLong("baselineGeneratedAtMs")
          } else {
            null
          }
          val medBaseStatus = o.optStringOrNull("baselineStatus")?.let { rawSt ->
            try {
              MedicationDoseStatus.valueOf(rawSt)
            } catch (_: Throwable) {
              null
            }
          }
          meds.add(
            PendingMedicationRecord(
              id = o.optString("id"),
              doseId = o.optString("doseId"),
              medicationId = o.optString("medicationId"),
              scheduleId = o.optString("scheduleId"),
              day = day,
              taken = o.optBoolean("taken", true),
              state = state,
              ownerId = itemOwner,
              baselineGeneratedAtMs = medBaseGenMs,
              baselineStatus = medBaseStatus,
              hasSupersededInFlight = o.optBoolean("hasSupersededInFlight", false),
              superseded = o.optBoolean("superseded", false)
            )
          )
        }
        pendingMedicationTaps = meds
        if (meds.size != arr.length()) {
          persistPendingMedications()
        }
      }
    } catch (_: Throwable) {}
    try {
      val failedRaw = prefs.getString("failed_weight_days", null)
      if (!failedRaw.isNullOrBlank()) {
        val arr = JSONArray(failedRaw)
        val days = mutableSetOf<String>()
        for (i in 0 until arr.length()) {
          val d = arr.optString(i)
          if (d.isNotBlank()) days.add(d)
        }
        failedWeightDays = days
      }
    } catch (_: Throwable) {}
    try {
      val rejRaw = prefs.getString("rejected_weight_draft", null)
      if (!rejRaw.isNullOrBlank()) {
        val o = JSONObject(rejRaw)
        val day = o.optString("day")
        val itemOwner = o.optString("ownerId", "")
        val weightKg = o.optDouble("weightKg", 0.0)
        if (day == today && itemOwner == persistedOwner && weightKg > 0.0) {
          val bf = o.optDoubleOrNull("bodyFatPercentage")
          val omittedBf = o.optBoolean("omittedBodyFat", bf == null)
          rejectedWeightDraft = RejectedWeightDraft(
            day = day,
            weightKg = weightKg,
            bodyFatPercentage = bf,
            omittedBodyFat = omittedBf,
            ownerId = itemOwner
          )
        } else {
          prefs.edit().remove("rejected_weight_draft").apply()
        }
      }
    } catch (_: Throwable) {}
    try {
      val weightRaw = prefs.getString("pending_weight_checkin", null)
      if (!weightRaw.isNullOrBlank()) {
        val trimmed = weightRaw.trim()
        val rawItems = mutableListOf<JSONObject>()
        if (trimmed.startsWith("[")) {
          val arr = JSONArray(trimmed)
          for (i in 0 until arr.length()) {
            arr.optJSONObject(i)?.let { rawItems.add(it) }
          }
        } else {
          rawItems.add(JSONObject(trimmed))
        }
        val restored = mutableListOf<PendingWeightRecord>()
        for (o in rawItems) {
          val day = o.optString("day")
          val itemOwner = o.optString("ownerId", "")
          val weightKg = o.optDouble("weightKg", 0.0)
          val state = try {
            SyncState.valueOf(o.optString("state", "QUEUED"))
          } catch (_: Throwable) {
            SyncState.QUEUED
          }
          val retainable = state == SyncState.QUEUED || CheckInDate.daysBetween(day, today) <= 90
          if (day.isNotBlank() && itemOwner == persistedOwner && weightKg > 0.0 && retainable) {
            val baseGenMs = if (o.has("baselineGeneratedAtMs") && !o.isNull("baselineGeneratedAtMs")) {
              o.optLong("baselineGeneratedAtMs")
            } else {
              null
            }
            restored.add(
              PendingWeightRecord(
                id = o.optString("id"),
                day = day,
                weightKg = weightKg,
                bodyFatPercentage = o.optDoubleOrNull("bodyFatPercentage"),
                state = state,
                ownerId = itemOwner,
                baselineGeneratedAtMs = baseGenMs,
                baselineWeightKg = o.optDoubleOrNull("baselineWeightKg"),
                baselineBodyFatPercentage = o.optDoubleOrNull("baselineBodyFatPercentage"),
                hasSupersededInFlight = o.optBoolean("hasSupersededInFlight", false),
                superseded = o.optBoolean("superseded", false),
                inheritedBodyFatPercentage = o.optDoubleOrNull("inheritedBodyFatPercentage")
              )
            )
          }
        }
        pendingWeightCheckIns = restored
        if (restored.size != rawItems.size) {
          persistPendingWeight()
        }
      }
    } catch (_: Throwable) {}
    try {
      val fastOpsRaw = prefs.getString("pending_fast_ops", null)
      if (!fastOpsRaw.isNullOrBlank()) {
        val parsed = deserializePendingFastOps(fastOpsRaw, persistedOwner)
        var maxSeq = maxOf(fastOpOrderSeq.get(), parsed.maxOfOrNull { it.orderSeq } ?: 0L)
        val normalized = parsed.map { op ->
          if (op.orderSeq > 0L) {
            op
          } else {
            maxSeq += 1L
            op.copy(orderSeq = maxSeq)
          }
        }
        fastOpOrderSeq.set(maxSeq)
        pendingFastOps = normalized
        if (normalized.isEmpty()) {
          prefs.edit().remove("pending_fast_ops").apply()
        }
      }
      prefs.edit().remove("pending_fast_client_ids").apply()
    } catch (_: Throwable) {}
    try {
      val fastOwner = prefs.getString("unreconciled_direct_fast_owner", null).orEmpty()
      val fastIdsRaw = prefs.getString("unreconciled_direct_fast_ids", null)
      val fastWatermark = prefs.getLong("unreconciled_direct_fast_watermark_ms", 0L)
      if (fastOwner == persistedOwner && !fastIdsRaw.isNullOrBlank()) {
        val arr = JSONArray(fastIdsRaw)
        val restoredIds = LinkedHashSet<String>()
        for (i in 0 until arr.length()) {
          val id = arr.optString(i, "").trim()
          if (id.isNotEmpty()) restoredIds.add(id)
        }
        if (restoredIds.isNotEmpty()) {
          unreconciledDirectFastOwner = persistedOwner
          unreconciledDirectFastIds = restoredIds
          unreconciledDirectFastWatermarkMs = fastWatermark.coerceAtLeast(0L)
        }
      } else if (fastOwner.isNotEmpty() || !fastIdsRaw.isNullOrBlank() || fastWatermark != 0L) {
        prefs.edit()
          .remove("unreconciled_direct_fast_owner")
          .remove("unreconciled_direct_fast_ids")
          .remove("unreconciled_direct_fast_watermark_ms")
          .apply()
      }
    } catch (_: Throwable) {}
    try {
      val medOverridesRaw = prefs.getString("unreconciled_direct_med_overrides", null)
      val restoredMeds = deserializeUnreconciledDirectMedOverrides(medOverridesRaw, persistedOwner, today)
      unreconciledDirectMedOverrides = restoredMeds
      if (medOverridesRaw != null && restoredMeds.isEmpty()) {
        prefs.edit().remove("unreconciled_direct_med_overrides").apply()
      }
    } catch (_: Throwable) {}
    try {
      val checkInOverridesRaw = prefs.getString("unreconciled_direct_checkin_overrides", null)
      val restoredCheckIns = deserializeUnreconciledDirectCheckInOverrides(checkInOverridesRaw, persistedOwner)
      unreconciledDirectCheckInOverrides = restoredCheckIns
      if (checkInOverridesRaw != null && restoredCheckIns.isEmpty()) {
        prefs.edit().remove("unreconciled_direct_checkin_overrides").apply()
      }
    } catch (_: Throwable) {}
    try {
      val cancelledRaw = prefs.getString("cancelled_water_tap_ids", null)
      if (!cancelledRaw.isNullOrBlank()) {
        val arr = JSONArray(cancelledRaw)
        synchronized(cancelledWaterTapIds) {
          cancelledWaterTapIds.clear()
          for (i in 0 until arr.length()) {
            val id = arr.optString(i, "").trim()
            if (id.isNotEmpty()) cancelledWaterTapIds.add(id)
          }
          while (cancelledWaterTapIds.size > 100) {
            val iter = cancelledWaterTapIds.iterator()
            if (iter.hasNext()) {
              iter.next()
              iter.remove()
            } else {
              break
            }
          }
        }
      }
    } catch (_: Throwable) {}
    recomputeWeightSyncState()
  }

  private fun persistUnreconciledDirectMedOverrides() {
    try {
      val ed = prefs.edit()
      if (unreconciledDirectMedOverrides.isEmpty()) {
        ed.remove("unreconciled_direct_med_overrides")
      } else {
        ed.putString("unreconciled_direct_med_overrides", serializeUnreconciledDirectMedOverrides(unreconciledDirectMedOverrides))
      }
      ed.apply()
    } catch (_: Throwable) {}
  }

  private fun persistUnreconciledDirectCheckInOverrides() {
    try {
      val ed = prefs.edit()
      if (unreconciledDirectCheckInOverrides.isEmpty()) {
        ed.remove("unreconciled_direct_checkin_overrides")
      } else {
        ed.putString("unreconciled_direct_checkin_overrides", serializeUnreconciledDirectCheckInOverrides(unreconciledDirectCheckInOverrides))
      }
      ed.apply()
    } catch (_: Throwable) {}
  }

  private fun persistUnreconciledDirectFast() {
    try {
      val ed = prefs.edit()
      if (unreconciledDirectFastOwner.isEmpty() || unreconciledDirectFastIds.isEmpty()) {
        ed.remove("unreconciled_direct_fast_owner")
          .remove("unreconciled_direct_fast_ids")
          .remove("unreconciled_direct_fast_watermark_ms")
      } else {
        val arr = JSONArray()
        for (id in unreconciledDirectFastIds) {
          arr.put(id)
        }
        ed.putString("unreconciled_direct_fast_owner", unreconciledDirectFastOwner)
          .putString("unreconciled_direct_fast_ids", arr.toString())
          .putLong("unreconciled_direct_fast_watermark_ms", unreconciledDirectFastWatermarkMs)
      }
      ed.apply()
    } catch (_: Throwable) {}
  }

  private fun persistPendingFastOps() {
    try {
      val editor = prefs.edit()
      writePendingFastOpsToEditor(editor)
      editor.apply()
    } catch (_: Throwable) {}
  }

  private fun persistUnreconciledDirectWater() {
    try {
      val ed = prefs.edit()
      if (
        unreconciledDirectWaterDay.isEmpty() ||
        (unreconciledDirectWaterIds.isEmpty() && deferredAckedWaterTapIds.isEmpty())
      ) {
        ed.remove("unreconciled_direct_water_day")
          .remove("unreconciled_direct_water_ids")
          .remove("deferred_acked_water_tap_ids")
      } else {
        ed.putString("unreconciled_direct_water_day", unreconciledDirectWaterDay)
        if (unreconciledDirectWaterIds.isEmpty()) {
          ed.remove("unreconciled_direct_water_ids")
        } else {
          val arr = JSONArray()
          for (id in unreconciledDirectWaterIds) {
            arr.put(id)
          }
          ed.putString("unreconciled_direct_water_ids", arr.toString())
        }
        if (deferredAckedWaterTapIds.isEmpty()) {
          ed.remove("deferred_acked_water_tap_ids")
        } else {
          val defArr = JSONArray()
          for (id in deferredAckedWaterTapIds) {
            defArr.put(id)
          }
          ed.putString("deferred_acked_water_tap_ids", defArr.toString())
        }
      }
      ed.apply()
    } catch (_: Throwable) {}
  }

  private fun persistPendingWater() {
    try {
      val tapsArr = JSONArray()
      for (t in _pendingWaterTaps.value) {
        val o = JSONObject()
          .put("id", t.id)
          .put("volumeMl", t.volumeMl)
          .put("containerId", t.containerId)
          .put("containerName", t.containerName)
          .put("createdAtMs", t.createdAtMs)
          .put("day", t.day)
          .put("state", t.state.name)
          .put("ownerId", t.ownerId)
          .put("logConfirmed", t.logConfirmed)
        waterConsumedBaseline[t.id]?.let { o.put("baselineMl", it) }
        tapsArr.put(o)
      }
      val delArr = JSONArray()
      for (d in _pendingWaterDeletes.value) {
        delArr.put(
          JSONObject()
            .put("id", d.id)
            .put("entryId", d.entryId)
            .put("volumeMl", d.volumeMl)
            .put("createdAtMs", d.createdAtMs)
            .put("day", d.day)
            .put("state", d.state.name)
            .put("ownerId", d.ownerId)
        )
      }
      prefs.edit()
        .putString("pending_water_taps", tapsArr.toString())
        .putString("pending_water_deletes", delArr.toString())
        .apply()
    } catch (_: Throwable) {}
  }

  private fun restorePersistedPendingWater() {
    val persistedOwner = prefs.getString("context_owner_id", null)?.takeIf { it.isNotEmpty() }
    if (persistedOwner == null) {
      prefs.edit()
        .remove("pending_water_taps")
        .remove("pending_water_deletes")
        .remove("unreconciled_direct_water_day")
        .remove("unreconciled_direct_water_ids")
        .remove("deferred_acked_water_tap_ids")
        .apply()
      return
    }
    val today = CheckInDate.today()
    try {
      val unreconciledDay = prefs.getString("unreconciled_direct_water_day", null).orEmpty()
      val unreconciledRaw = prefs.getString("unreconciled_direct_water_ids", null)
      val deferredRaw = prefs.getString("deferred_acked_water_tap_ids", null)
      if (unreconciledDay == today && (!unreconciledRaw.isNullOrBlank() || !deferredRaw.isNullOrBlank())) {
        val restoredIds = LinkedHashSet<String>()
        if (!unreconciledRaw.isNullOrBlank()) {
          val arr = JSONArray(unreconciledRaw)
          for (i in 0 until arr.length()) {
            val id = arr.optString(i, "").trim()
            if (id.isNotEmpty()) restoredIds.add(id)
          }
        }
        val restoredDeferred = LinkedHashSet<String>()
        if (!deferredRaw.isNullOrBlank()) {
          val arr = JSONArray(deferredRaw)
          for (i in 0 until arr.length()) {
            val id = arr.optString(i, "").trim()
            if (id.isNotEmpty()) restoredDeferred.add(id)
          }
        }
        if (restoredIds.isNotEmpty() || restoredDeferred.isNotEmpty()) {
          unreconciledDirectWaterDay = today
          unreconciledDirectWaterIds = restoredIds
          deferredAckedWaterTapIds = restoredDeferred
        }
      } else if (unreconciledDay.isNotEmpty() || !unreconciledRaw.isNullOrBlank() || !deferredRaw.isNullOrBlank()) {
        prefs.edit()
          .remove("unreconciled_direct_water_day")
          .remove("unreconciled_direct_water_ids")
          .remove("deferred_acked_water_tap_ids")
          .apply()
      }
    } catch (_: Throwable) {}
    try {
      val tapsRaw = prefs.getString("pending_water_taps", null)
      if (!tapsRaw.isNullOrBlank()) {
        val arr = JSONArray(tapsRaw)
        val taps = mutableListOf<PendingWaterTap>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val day = o.optString("day")
          val itemOwner = o.optString("ownerId", "")
          if (day != today || itemOwner != persistedOwner) continue
          val state = try {
            SyncState.valueOf(o.optString("state", "QUEUED"))
          } catch (_: Throwable) {
            SyncState.QUEUED
          }
          val tapId = o.optString("id")
          o.optDoubleOrNull("baselineMl")?.let { waterConsumedBaseline[tapId] = it }
          taps.add(
            PendingWaterTap(
              id = tapId,
              volumeMl = o.optDouble("volumeMl", 0.0),
              containerId = o.optInt("containerId", 0),
              containerName = o.optString("containerName", ""),
              createdAtMs = o.optLong("createdAtMs", System.currentTimeMillis()),
              day = day,
              state = state,
              ownerId = itemOwner,
              logConfirmed = o.optBoolean("logConfirmed", false)
            )
          )
        }
        _pendingWaterTaps.value = taps
      }
      val delRaw = prefs.getString("pending_water_deletes", null)
      if (!delRaw.isNullOrBlank()) {
        val arr = JSONArray(delRaw)
        val dels = mutableListOf<PendingWaterDelete>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val day = o.optString("day")
          val itemOwner = o.optString("ownerId", "")
          if (day != today || itemOwner != persistedOwner) continue
          val state = try {
            SyncState.valueOf(o.optString("state", "QUEUED"))
          } catch (_: Throwable) {
            SyncState.QUEUED
          }
          dels.add(
            PendingWaterDelete(
              id = o.optString("id"),
              entryId = o.optString("entryId"),
              volumeMl = o.optDouble("volumeMl", 0.0),
              createdAtMs = o.optLong("createdAtMs", System.currentTimeMillis()),
              day = day,
              state = state,
              ownerId = itemOwner
            )
          )
        }
        _pendingWaterDeletes.value = dels
      }
    } catch (_: Throwable) {}
  }

  private fun restorePersistedContext() {
    val persistedOwner = prefs.getString("context_owner_id", null)?.takeIf { it.isNotEmpty() } ?: run {
      prefs.edit().remove("last_context_json").apply()
      return
    }
    val raw = prefs.getString("last_context_json", null) ?: return
    try {
      val json = JSONObject(raw)
      if (json.optStringOrNull("workoutServerId") != persistedOwner) {
        clearAccountState(newOwnerId = null)
        return
      }
      val savedCtxGen = prefs.getLong("last_context_generation", 0L)
      val jsonCtxGen = json.optLong("contextGeneration", 0L)
      val restoredGen = maxOf(savedCtxGen, jsonCtxGen)
      val revokedGen = WearServerCredentialsStore.revocationBarrierGeneration(context)
      if (
        WearServerCredentialsStore.hasPendingRevocationBarrier(context) ||
        WearServerCredentialsStore.isPersistedContextRevoked(revokedGen, restoredGen)
      ) {
        clearAccountState(newOwnerId = null)
        return
      }
      confirmedOwnerId = persistedOwner
      if (restoredGen > 0L) {
        acceptedContextGeneration.set(restoredGen)
      }
      val savedCtxSeq = prefs.getLong("last_context_seq", 0L)
      val jsonCtxSeq = json.optLong("contextSeq", 0L)
      val restoredSeq = when {
        jsonCtxGen > savedCtxGen -> jsonCtxSeq
        savedCtxGen > jsonCtxGen -> savedCtxSeq
        else -> maxOf(savedCtxSeq, jsonCtxSeq)
      }
      if (restoredSeq > 0L) {
        acceptedContextSeq.set(restoredSeq)
      }
      applyRemoteContextJson(json, rawJson = null)
    } catch (_: Throwable) {}
  }

  private fun clampAndSnap(value: Double, unit: WeightUnit): Double {
    val minV = if (unit == WeightUnit.KG) 20.0 else 44.0
    val maxV = if (unit == WeightUnit.KG) 300.0 else 660.0
    val clamped = max(minV, min(maxV, value))
    return (clamped * 10.0).roundToInt() / 10.0
  }

  private fun clampBodyFat(value: Double): Double {
    val clamped = max(2.0, min(65.0, value))
    return (clamped * 10.0).roundToInt() / 10.0
  }

  companion object {
    internal const val MAX_PENDING_FAST_OPS = 12

    internal fun canEnqueuePendingFastOp(
      existing: List<PendingFastOp>,
      ownerId: String,
      clientId: String
    ): Boolean {
      if (ownerId.isBlank() || clientId.isBlank()) return false
      if (existing.any { it.clientId == clientId }) return true
      return existing.count { it.ownerId == ownerId } < MAX_PENDING_FAST_OPS
    }

    internal fun recordPendingFastOp(
      existing: List<PendingFastOp>,
      op: PendingFastOp
    ): List<PendingFastOp> {
      if (!canEnqueuePendingFastOp(existing, op.ownerId, op.clientId)) return existing
      return existing.filterNot { it.clientId == op.clientId } + op
    }

    internal fun settlePendingFastOp(
      existing: List<PendingFastOp>,
      clientId: String
    ): List<PendingFastOp> =
      if (clientId.isBlank()) existing else existing.filterNot { it.clientId == clientId }

    internal fun hasPendingFastStartBefore(
      pendingOps: List<PendingFastOp>,
      ownerId: String,
      endClientId: String
    ): Boolean {
      if (ownerId.isBlank()) return false
      val endIdx = if (endClientId.isNotBlank()) {
        pendingOps.indexOfFirst { it.clientId == endClientId && it.ownerId == ownerId }
      } else {
        -1
      }
      val preceding = if (endIdx >= 0) pendingOps.subList(0, endIdx) else pendingOps
      return preceding.any { it.ownerId == ownerId && it.kind == "fastStart" }
    }

    internal fun hasEarlierUnsettledFastOp(
      pendingOps: List<PendingFastOp>,
      ownerId: String,
      clientId: String
    ): Boolean {
      if (ownerId.isBlank()) return false
      val ownerOps = pendingOps.filter { it.ownerId == ownerId }
      if (ownerOps.isEmpty()) return false
      if (clientId.isBlank()) return true
      val idx = ownerOps.indexOfFirst { it.clientId == clientId }
      return if (idx >= 0) idx > 0 else true
    }

    internal fun selectDispatchablePendingFastOps(
      pendingOps: List<PendingFastOp>,
      ownerId: String,
      isInFlight: (String) -> Boolean = { false }
    ): List<PendingFastOp> {
      if (ownerId.isBlank()) return emptyList()
      val head = pendingOps.firstOrNull { it.ownerId == ownerId } ?: return emptyList()
      return if (isInFlight(head.clientId)) emptyList() else listOf(head)
    }

    internal fun applyFastOpOutcome(
      state: FastSyncOutcomeState,
      opOrderSeq: Long,
      ok: Boolean
    ): FastSyncOutcomeState {
      val seq = opOrderSeq.coerceAtLeast(1L)
      return if (ok) {
        val nextSucceeded = maxOf(state.highestSucceededOrderSeq, seq)
        state.copy(
          failedOrderSeq = if (state.failedOrderSeq <= nextSucceeded) 0L else state.failedOrderSeq,
          highestSucceededOrderSeq = nextSucceeded
        )
      } else {
        if (seq <= state.highestSucceededOrderSeq) {
          state
        } else {
          state.copy(failedOrderSeq = maxOf(state.failedOrderSeq, seq))
        }
      }
    }

    internal fun resolveFastForAck(
      currentBaseFast: WatchFast?,
      matchedOp: PendingFastOp?,
      ok: Boolean,
      fastKnown: Boolean,
      settledFast: WatchFast?
    ): Pair<WatchFast?, Boolean> = when {
      matchedOp == null -> currentBaseFast to false
      ok && fastKnown -> settledFast to true
      ok -> matchedOp.toOptimisticWatchFast() to true
      else -> currentBaseFast to false
    }

    internal fun resolveBodyFatSeed(
      overlaidCtx: WatchContext,
      overlaidHist: List<HistoryPoint>,
      today: String
    ): Double? {
      val hasCurrentDayBf = (overlaidCtx.today == null || overlaidCtx.today == today) &&
        overlaidCtx.todayBodyFatPercentage != null
      val datedBfs = sortedMapOf<String, Double>()
      for (pt in overlaidCtx.bodyFatHistory) {
        if (pt.day.isNotBlank() && pt.day <= today && pt.bodyFatPercentage != null) {
          datedBfs[pt.day] = pt.bodyFatPercentage
        }
      }
      for (pt in overlaidHist) {
        if (pt.day.isNotBlank() && pt.day <= today && pt.bodyFatPercentage != null) {
          datedBfs[pt.day] = pt.bodyFatPercentage
        }
      }
      if (!overlaidCtx.today.isNullOrBlank() && overlaidCtx.today < today && overlaidCtx.todayBodyFatPercentage != null) {
        datedBfs[overlaidCtx.today] = overlaidCtx.todayBodyFatPercentage
      }
      if (hasCurrentDayBf) {
        datedBfs[today] = overlaidCtx.todayBodyFatPercentage!!
      }
      val fallbackLastBf = if (overlaidCtx.lastEntryDate.isNullOrBlank() || overlaidCtx.lastEntryDate <= today) {
        overlaidCtx.lastBodyFatPercentage
      } else {
        null
      }
      return if (hasCurrentDayBf) {
        overlaidCtx.todayBodyFatPercentage
      } else {
        datedBfs.values.lastOrNull() ?: fallbackLastBf
      }
    }

    internal fun buildPendingFastOutboundPayload(op: PendingFastOp): JSONObject? = when (op.kind) {
      "fastStart" -> OutboundPayloads.fastStart(
        presetId = op.presetId?.takeIf { it.isNotBlank() } ?: "16-8",
        clientId = op.clientId,
        ownerId = op.ownerId,
        startedAtMs = op.startedAtMs.takeIf { it > 0L } ?: System.currentTimeMillis()
      )
      "fastEnd" -> OutboundPayloads.fastEnd(
        clientId = op.clientId,
        ownerId = op.ownerId,
        startedAtMs = op.startedAtMs.takeIf { it > 0L },
        fastId = op.fastId?.takeIf { it.isNotBlank() },
        endedAtMs = op.endedAtMs.takeIf { it > 0L } ?: System.currentTimeMillis()
      )
      else -> null
    }

    internal fun serializePendingFastOps(ops: List<PendingFastOp>): String {
      val arr = JSONArray()
      for (op in ops) {
        val o = JSONObject()
          .put("clientId", op.clientId)
          .put("ownerId", op.ownerId)
          .put("kind", op.kind)
          .put("startedAtMs", op.startedAtMs)
          .put("endedAtMs", op.endedAtMs)
        if (op.orderSeq > 0L) o.put("orderSeq", op.orderSeq)
        op.presetId?.takeIf { it.isNotBlank() }?.let { o.put("presetId", it) }
        op.hours?.let { o.put("hours", it) }
        op.fastId?.takeIf { it.isNotBlank() }?.let { o.put("fastId", it) }
        arr.put(o)
      }
      return arr.toString()
    }

    internal fun deserializePendingFastOps(raw: String?, expectedOwnerId: String): List<PendingFastOp> {
      if (raw.isNullOrBlank() || expectedOwnerId.isBlank()) return emptyList()
      return try {
        val arr = JSONArray(raw)
        val restored = mutableListOf<PendingFastOp>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val clientId = o.optString("clientId", "").trim()
          val ownerId = o.optString("ownerId", "").trim()
          val kind = o.optString("kind", "").trim()
          if (
            clientId.isEmpty() ||
            ownerId != expectedOwnerId ||
            (kind != "fastStart" && kind != "fastEnd")
          ) {
            continue
          }
          val op = PendingFastOp(
            clientId = clientId,
            ownerId = ownerId,
            kind = kind,
            presetId = o.optStringOrNull("presetId")?.takeIf { it.isNotBlank() },
            hours = o.optDoubleOrNull("hours"),
            startedAtMs = o.optLong("startedAtMs", 0L),
            fastId = o.optStringOrNull("fastId")?.takeIf { it.isNotBlank() },
            endedAtMs = o.optLong("endedAtMs", 0L),
            orderSeq = o.optLong("orderSeq", 0L)
          )
          restored.removeAll { it.clientId == clientId }
          restored.add(op)
        }
        restored
      } catch (_: Throwable) {
        emptyList()
      }
    }

    internal fun resolveFastForLiveRefresh(
      currentFast: WatchFast?,
      snapshot: DirectLiveSnapshot,
      pendingFastOps: List<PendingFastOp>,
      ownerId: String? = snapshot.ownerId,
      fastingOff: Boolean = false
    ): Pair<WatchFast?, Boolean> {
      val hasPendingForOwner = pendingFastOps.any { ownerId == null || it.ownerId == ownerId }
      // While fasting is off a refresh that was already on its way does not bring a fast back.
      val shouldApply = snapshot.fastKnown && !hasPendingForOwner && !fastingOff
      return (if (shouldApply) snapshot.fast else currentFast) to shouldApply
    }

    internal fun settleConfirmedWaterTap(
      existingTaps: List<PendingWaterTap>,
      baselines: MutableMap<String, Double>,
      confirmedTapId: String
    ): Pair<List<PendingWaterTap>, Boolean> {
      baselines.remove(confirmedTapId)
      val filtered = existingTaps.filterNot { it.id == confirmedTapId }
      return filtered to (filtered.size != existingTaps.size)
    }

    internal fun markWaterTapLogConfirmed(
      existingTaps: List<PendingWaterTap>,
      tapId: String
    ): Pair<List<PendingWaterTap>, Boolean> {
      if (tapId.isBlank()) return existingTaps to false
      var changed = false
      val updated = existingTaps.map { tap ->
        if (tap.id == tapId && !tap.logConfirmed) {
          changed = true
          tap.copy(logConfirmed = true)
        } else {
          tap
        }
      }
      return updated to changed
    }

    internal fun resolveFastSyncState(
      ownerPendingCount: Int,
      fastSyncFailed: Boolean
    ): SyncState = when {
      fastSyncFailed -> SyncState.FAILED
      ownerPendingCount > 0 -> SyncState.QUEUED
      else -> SyncState.SAVED
    }

    internal fun applyRefreshedContainersToBaseContext(
      baseCtx: WatchContext,
      refreshedContainers: List<WaterContainer>?
    ): WatchContext =
      if (refreshedContainers != null) baseCtx.copy(waterContainers = refreshedContainers) else baseCtx

    internal fun shouldForceWaterRefreshAfterDirectOutcome(
      matchesToday: Boolean,
      outcome: DirectWriteOutcome.Applied
    ): Boolean =
      matchesToday &&
        outcome.syncedDomain == "water" &&
        (outcome.waterMl == null || (outcome.deletedWaterEntryId == null && outcome.waterLog == null))

    internal fun settleLogConfirmedWaterTapsOnRefresh(
      existingTaps: List<PendingWaterTap>,
      baselines: MutableMap<String, Double>,
      day: String,
      hasAuthoritativeWaterMl: Boolean
    ): Pair<List<PendingWaterTap>, Boolean> {
      if (!hasAuthoritativeWaterMl) return existingTaps to false
      val remaining = existingTaps.filter { tap ->
        val shouldSettle = tap.day == day && tap.state == SyncState.SAVED && tap.logConfirmed
        if (shouldSettle) {
          baselines.remove(tap.id)
        }
        !shouldSettle
      }
      return remaining to (remaining.size != existingTaps.size)
    }

    internal fun shouldSettleSavedTapByBaseline(
      tap: PendingWaterTap,
      baselineMl: Double?,
      serverMl: Double
    ): Boolean =
      tap.state == SyncState.SAVED &&
        !tap.logConfirmed &&
        baselineMl != null &&
        serverMl >= baselineMl + tap.volumeMl * 0.5

    internal fun filterPendingWaterLogTaps(taps: List<PendingWaterTap>): List<PendingWaterTap> =
      taps.filter { it.state != SyncState.FAILED && !it.logConfirmed }

    internal fun recordUnreconciledDirectWaterId(
      currentDay: String,
      currentIds: Set<String>,
      today: String,
      clientId: String
    ): Pair<String, Set<String>> {
      if (today.isBlank() || clientId.isBlank()) return currentDay to currentIds
      val base = if (currentDay == today) currentIds.toMutableList() else mutableListOf()
      base.remove(clientId)
      base.add(clientId)
      val bounded = LinkedHashSet(base.takeLast(40))
      return today to bounded
    }

    internal fun settleDirectWaterTapsForOutcome(
      existingTaps: List<PendingWaterTap>,
      baselines: MutableMap<String, Double>,
      day: String,
      outcome: DirectWriteOutcome.Applied
    ): Pair<List<PendingWaterTap>, Boolean> {
      var taps = existingTaps
      var anyChanged = false
      if (outcome.confirmedWaterTapId != null) {
        val (next, changed) = settleConfirmedWaterTap(taps, baselines, outcome.confirmedWaterTapId)
        taps = next
        anyChanged = anyChanged || changed
      } else if (outcome.logConfirmedWaterTapId != null) {
        val (next, changed) = markWaterTapLogConfirmed(taps, outcome.logConfirmedWaterTapId)
        taps = next
        anyChanged = anyChanged || changed
      }
      if (outcome.waterMl != null) {
        val (next, changed) = settleLogConfirmedWaterTapsOnRefresh(
          existingTaps = taps,
          baselines = baselines,
          day = day,
          hasAuthoritativeWaterMl = true
        )
        taps = next
        anyChanged = anyChanged || changed
      }
      return taps to anyChanged
    }

    internal fun resolveWaterConsumedMlAfterDirectOutcome(
      prev: WaterSnapshot?,
      outcome: DirectWriteOutcome.Applied
    ): Double {
      if (outcome.waterMl != null) return outcome.waterMl
      val prevMl = prev?.consumedMl ?: 0.0
      val deletedId = outcome.deletedWaterEntryId
      if (!deletedId.isNullOrEmpty() && prev != null) {
        val deletedVol = prev.log.firstOrNull { it.id == deletedId }?.volumeMl
        if (deletedVol != null && deletedVol > 0.0) {
          return max(0.0, prevMl - deletedVol)
        }
      }
      return prevMl
    }

    internal fun combineWaterLogNewestFirst(
      pendingNewestFirst: List<WaterLogEntry>,
      baseNewestFirst: List<WaterLogEntry>
    ): List<WaterLogEntry> {
      data class IndexedWaterEntry(
        val entry: WaterLogEntry,
        val isPending: Boolean,
        val originalIndex: Int
      )
      val combined = ArrayList<IndexedWaterEntry>(pendingNewestFirst.size + baseNewestFirst.size)
      pendingNewestFirst.forEachIndexed { idx, e -> combined.add(IndexedWaterEntry(e, true, idx)) }
      baseNewestFirst.forEachIndexed { idx, e -> combined.add(IndexedWaterEntry(e, false, idx)) }
      val anyTimedBase = baseNewestFirst.any { (it.loggedAtMs ?: 0L) > 0L }
      if (!anyTimedBase) {
        return combined.map { it.entry }
      }
      return combined.sortedWith { a, b ->
        val ta = a.entry.loggedAtMs?.takeIf { it > 0L }
        val tb = b.entry.loggedAtMs?.takeIf { it > 0L }
        when {
          ta != null && tb != null -> {
            val cmp = tb.compareTo(ta)
            if (cmp != 0) cmp else a.originalIndex.compareTo(b.originalIndex)
          }
          ta != null && tb == null -> -1
          ta == null && tb != null -> 1
          a.isPending != b.isPending -> if (a.isPending) -1 else 1
          else -> a.originalIndex.compareTo(b.originalIndex)
        }
      }.map { it.entry }
    }

    internal fun selectLatestWaterEntryForUndo(entriesNewestFirst: List<WaterLogEntry>): WaterLogEntry? =
      entriesNewestFirst.firstOrNull()

    internal fun computeRefreshWindowStartDay(snapshotDay: String, windowDays: Int = 14): String {
      return try {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val parsed = fmt.parse(snapshotDay) ?: return snapshotDay
        val cal = Calendar.getInstance().apply {
          time = parsed
          add(Calendar.DAY_OF_YEAR, -(windowDays - 1).coerceAtLeast(0))
        }
        fmt.format(cal.time)
      } catch (_: Throwable) {
        snapshotDay
      }
    }

    internal data class ResolvedLastMetrics(
      val lastWeightKg: Double?,
      val lastEntryDate: String?,
      val lastBodyFatPercentage: Double?,
      val lastBodyFatDate: String? = null
    )

    internal fun resolveLastMetricsAfterDirectRefresh(
      snapshotDay: String,
      todayBodyFatPercentage: Double?,
      mergedHistory: List<HistoryPoint>,
      mergedBodyFatHistory: List<HistoryPoint>,
      prevHistory: List<HistoryPoint>,
      prevBodyFatHistory: List<HistoryPoint>,
      prevLastWeightKg: Double?,
      prevLastEntryDate: String?,
      prevLastBodyFatPercentage: Double?,
      prevLastBodyFatDate: String? = null,
      prevToday: String? = null,
      prevTodayBodyFatPercentage: Double? = null,
      windowDays: Int = 14
    ): ResolvedLastMetrics {
      val refreshStartDay = computeRefreshWindowStartDay(snapshotDay, windowDays)

      val sortedWeightPoints = mergedHistory
        .filter { it.day.isNotBlank() && it.weightKg > 0.0 }
        .sortedBy { it.day }
      val priorMergedWeight = sortedWeightPoints.lastOrNull { it.day < snapshotDay }
      val todayMergedWeight = sortedWeightPoints.lastOrNull { it.day == snapshotDay }

      val validOlderPrevWeight = prevLastWeightKg?.takeIf { it > 0.0 } != null &&
        !prevLastEntryDate.isNullOrBlank() &&
        prevLastEntryDate < refreshStartDay

      val chosenWeightPoint: Pair<Double, String>? = when {
        priorMergedWeight != null -> {
          if (validOlderPrevWeight && prevLastEntryDate!! > priorMergedWeight.day) {
            prevLastWeightKg!! to prevLastEntryDate
          } else {
            priorMergedWeight.weightKg to priorMergedWeight.day
          }
        }
        validOlderPrevWeight -> prevLastWeightKg!! to prevLastEntryDate!!
        todayMergedWeight != null -> todayMergedWeight.weightKg to todayMergedWeight.day
        else -> null
      }

      val bfByDay = sortedMapOf<String, Double>()
      for (pt in mergedHistory) {
        val bf = pt.bodyFatPercentage?.takeIf { it > 0.0 } ?: continue
        if (pt.day.isNotBlank()) bfByDay[pt.day] = bf
      }
      for (pt in mergedBodyFatHistory) {
        val bf = pt.bodyFatPercentage?.takeIf { it > 0.0 } ?: continue
        if (pt.day.isNotBlank()) bfByDay[pt.day] = bf
      }
      val priorMergedBfEntry = bfByDay.entries.lastOrNull { it.key < snapshotDay }
      val todayMergedBf = bfByDay[snapshotDay] ?: todayBodyFatPercentage?.takeIf { it > 0.0 }

      val prevBfInWindow = prevBodyFatHistory.any { it.day >= refreshStartDay && (it.bodyFatPercentage ?: 0.0) > 0.0 } ||
        prevHistory.any { it.day >= refreshStartDay && (it.bodyFatPercentage ?: 0.0) > 0.0 } ||
        (!prevToday.isNullOrBlank() && prevToday >= refreshStartDay && (prevTodayBodyFatPercentage ?: 0.0) > 0.0)
      val prevWeightDateHasNoBf = !prevLastEntryDate.isNullOrBlank() &&
        prevHistory.any { it.day == prevLastEntryDate && it.bodyFatPercentage == null }
      val prevExplicitBfDate = prevLastBodyFatDate?.takeIf { it.isNotBlank() }
      val prevBfDateKnownOlder = if (prevExplicitBfDate != null) {
        prevExplicitBfDate < refreshStartDay && !prevBfInWindow
      } else {
        !prevBfInWindow && (
          (!prevLastEntryDate.isNullOrBlank() && prevLastEntryDate < refreshStartDay) ||
            prevWeightDateHasNoBf
          )
      }
      val validOlderPrevBf = prevLastBodyFatPercentage?.takeIf { it > 0.0 } != null && prevBfDateKnownOlder

      val (chosenBodyFat, chosenBodyFatDate) = when {
        priorMergedBfEntry != null -> priorMergedBfEntry.value to priorMergedBfEntry.key
        validOlderPrevBf -> prevLastBodyFatPercentage to (
          prevExplicitBfDate?.takeIf { it < refreshStartDay }
            ?: prevLastEntryDate?.takeIf { it < refreshStartDay && !prevWeightDateHasNoBf }
          )
        todayMergedBf != null -> todayMergedBf to snapshotDay
        else -> null to null
      }

      return ResolvedLastMetrics(
        lastWeightKg = chosenWeightPoint?.first,
        lastEntryDate = chosenWeightPoint?.second,
        lastBodyFatPercentage = chosenBodyFat,
        lastBodyFatDate = chosenBodyFatDate
      )
    }

    internal fun resolveUnreconciledDirectFastWatermarkAfterRefresh(
      unreconciledOwner: String,
      unreconciledIds: Set<String>,
      currentWatermarkMs: Long,
      refreshOwnerId: String,
      refreshedFast: WatchFast?
    ): Long {
      if (unreconciledOwner != refreshOwnerId || unreconciledIds.isEmpty()) return currentWatermarkMs
      val refreshedStart = refreshedFast?.startedAtMs ?: 0L
      return maxOf(currentWatermarkMs, refreshedStart)
    }

    internal fun mergeDirectRefreshHistory(
      existing: List<HistoryPoint>,
      refreshed: List<HistoryPoint>,
      snapshotDay: String,
      windowDays: Int = 14
    ): List<HistoryPoint> {
      val refreshStartDay = computeRefreshWindowStartDay(snapshotDay, windowDays)
      val byDay = sortedMapOf<String, HistoryPoint>()
      for (pt in existing) {
        if (pt.day.isNotBlank() && pt.day < refreshStartDay) {
          byDay[pt.day] = pt
        }
      }
      for (pt in refreshed) {
        if (pt.day.isNotBlank()) {
          byDay[pt.day] = pt
        }
      }
      return byDay.values.toList()
    }

    internal data class WaterReconciliationResult(
      val remainingIds: Set<String>,
      val effectiveWater: WaterSnapshot?,
      val preservedLocalDirectWater: Boolean,
      val deferredAckedIds: Set<String> = emptySet(),
      val settledIds: Set<String> = emptySet()
    )

    internal fun reconcileIncomingPhoneWater(
      today: String,
      unreconciledIds: Set<String>,
      unreconciledDay: String,
      currentLocalWater: WaterSnapshot?,
      incomingPhoneWater: WaterSnapshot?,
      incomingAckedClientIds: List<String>,
      deferredAckedIds: Set<String> = emptySet()
    ): WaterReconciliationResult {
      val activeUnreconciled = if (unreconciledDay == today) unreconciledIds else emptySet()
      val activeDeferred = if (unreconciledDay == today) deferredAckedIds else emptySet()
      val localTodayWater = currentLocalWater?.takeIf { it.day == today }
      val phoneTodayWater = incomingPhoneWater?.takeIf { it.day == today }
      if (phoneTodayWater == null && activeUnreconciled.isNotEmpty() && localTodayWater != null) {
        return WaterReconciliationResult(
          remainingIds = activeUnreconciled,
          effectiveWater = localTodayWater,
          preservedLocalDirectWater = true,
          deferredAckedIds = activeDeferred,
          settledIds = emptySet()
        )
      }
      val ackedSet = incomingAckedClientIds.toSet()
      val newlyAcked = activeUnreconciled intersect ackedSet
      val remaining = activeUnreconciled - ackedSet
      val allAckedSoFar = LinkedHashSet<String>().apply {
        addAll(activeDeferred)
        addAll(newlyAcked)
      }
      if (remaining.isNotEmpty() && localTodayWater != null) {
        val merged = localTodayWater.copy(
          fromFoodMl = phoneTodayWater?.fromFoodMl ?: localTodayWater.fromFoodMl
        )
        return WaterReconciliationResult(
          remainingIds = remaining,
          effectiveWater = merged,
          preservedLocalDirectWater = true,
          deferredAckedIds = allAckedSoFar,
          settledIds = emptySet()
        )
      }
      if (phoneTodayWater == null) {
        return WaterReconciliationResult(
          remainingIds = remaining,
          effectiveWater = null,
          preservedLocalDirectWater = false,
          deferredAckedIds = allAckedSoFar,
          settledIds = emptySet()
        )
      }
      return WaterReconciliationResult(
        remainingIds = remaining,
        effectiveWater = phoneTodayWater,
        preservedLocalDirectWater = false,
        deferredAckedIds = emptySet(),
        settledIds = allAckedSoFar
      )
    }

    internal fun recordUnreconciledDirectFastId(
      currentOwner: String,
      currentIds: Set<String>,
      ownerId: String,
      clientId: String
    ): Pair<String, Set<String>> {
      if (ownerId.isBlank() || clientId.isBlank()) return currentOwner to currentIds
      val base = if (currentOwner == ownerId) currentIds.toMutableList() else mutableListOf()
      base.remove(clientId)
      base.add(clientId)
      val bounded = LinkedHashSet(base.takeLast(40))
      return ownerId to bounded
    }

    internal data class FastReconciliationResult(
      val remainingIds: Set<String>,
      val effectiveFast: WatchFast?,
      val preservedLocalDirectFast: Boolean
    )

    internal fun reconcileIncomingPhoneFast(
      ownerId: String?,
      unreconciledIds: Set<String>,
      unreconciledOwner: String,
      unreconciledStartedAtWatermarkMs: Long = 0L,
      currentLocalBaseFast: WatchFast?,
      incomingPhoneFast: WatchFast?,
      incomingFastKnown: Boolean,
      incomingAckedClientIds: List<String>
    ): FastReconciliationResult {
      val activeUnreconciled = if (!ownerId.isNullOrEmpty() && unreconciledOwner == ownerId) {
        unreconciledIds
      } else {
        emptySet()
      }
      if (activeUnreconciled.isEmpty()) {
        return FastReconciliationResult(
          remainingIds = emptySet(),
          effectiveFast = if (incomingFastKnown) incomingPhoneFast else currentLocalBaseFast,
          preservedLocalDirectFast = false
        )
      }
      if (!incomingFastKnown) {
        return FastReconciliationResult(
          remainingIds = activeUnreconciled,
          effectiveFast = currentLocalBaseFast,
          preservedLocalDirectFast = true
        )
      }
      val minNewerStartMs = maxOf(currentLocalBaseFast?.startedAtMs ?: 0L, unreconciledStartedAtWatermarkMs)
      val phoneHasStrictlyNewerFast = incomingPhoneFast != null &&
        minNewerStartMs > 0L &&
        incomingPhoneFast.startedAtMs > minNewerStartMs + 1_000L
      if (phoneHasStrictlyNewerFast) {
        return FastReconciliationResult(
          remainingIds = emptySet(),
          effectiveFast = incomingPhoneFast,
          preservedLocalDirectFast = false
        )
      }
      val ackedSet = incomingAckedClientIds.toSet()
      val remaining = activeUnreconciled - ackedSet
      if (remaining.isNotEmpty()) {
        return FastReconciliationResult(
          remainingIds = remaining,
          effectiveFast = currentLocalBaseFast,
          preservedLocalDirectFast = true
        )
      }
      return FastReconciliationResult(
        remainingIds = emptySet(),
        effectiveFast = incomingPhoneFast,
        preservedLocalDirectFast = false
      )
    }

    internal fun applyPreservedFastToContextJson(rawJson: String, fast: WatchFast?): String {
      return try {
        val obj = JSONObject(rawJson)
        obj.put("fastKnown", true)
        if (fast != null) {
          val fastObj = JSONObject().put("startedAt", fast.startedAtMs)
          fast.targetEndAtMs?.let { fastObj.put("targetEndAt", it) }
          fast.label?.let { fastObj.put("label", it) }
          fast.id?.takeIf { it.isNotEmpty() }?.let { fastObj.put("id", it) }
          obj.put("fast", fastObj)
        } else {
          obj.put("fast", JSONObject.NULL)
        }
        obj.toString()
      } catch (_: Throwable) {
        rawJson
      }
    }

    internal fun applyPreservedWaterToContextJson(rawJson: String, water: WaterSnapshot): String {
      return try {
        val obj = JSONObject(rawJson)
        obj.put("waterConsumedMl", water.consumedMl)
        if (water.fromFoodMl != null) {
          obj.put("waterFromFoodMl", water.fromFoodMl)
        }
        val logArr = JSONArray()
        for (entry in water.log) {
          logArr.put(
            JSONObject()
              .put("id", entry.id)
              .put("name", entry.name)
              .put("volumeMl", entry.volumeMl)
              .put("time", entry.time)
              .apply {
                if (entry.loggedAtMs != null && entry.loggedAtMs > 0L) {
                  put("loggedAtMs", entry.loggedAtMs)
                }
              }
          )
        }
        obj.put("waterLog", logArr)
        obj.toString()
      } catch (_: Throwable) {
        rawJson
      }
    }

    internal fun serializeUnreconciledDirectMedOverrides(
      overrides: Map<String, UnreconciledDirectMedicationOverride>
    ): String {
      val arr = JSONArray()
      for (ov in overrides.values) {
        arr.put(
          JSONObject()
            .put("clientId", ov.clientId)
            .put("ownerId", ov.ownerId)
            .put("day", ov.day)
            .put("doseId", ov.doseId)
            .put("status", ov.status.rawValue)
        )
      }
      return arr.toString()
    }

    internal fun deserializeUnreconciledDirectMedOverrides(
      raw: String?,
      ownerId: String,
      today: String
    ): Map<String, UnreconciledDirectMedicationOverride> {
      if (raw.isNullOrBlank() || ownerId.isBlank() || today.isBlank()) return emptyMap()
      return try {
        val arr = JSONArray(raw)
        val out = LinkedHashMap<String, UnreconciledDirectMedicationOverride>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val itemOwner = o.optString("ownerId", "").trim()
          val day = o.optString("day", "").trim()
          val clientId = o.optString("clientId", "").trim()
          val doseId = o.optString("doseId", "").trim()
          val status = MedicationDoseStatus.fromRaw(o.optString("status", "")) ?: continue
          if (itemOwner == ownerId && day == today && clientId.isNotEmpty() && doseId.isNotEmpty()) {
            out[doseId] = UnreconciledDirectMedicationOverride(clientId, itemOwner, day, doseId, status)
          }
        }
        out
      } catch (_: Throwable) {
        emptyMap()
      }
    }

    internal fun recordUnreconciledDirectMedicationOverride(
      existing: Map<String, UnreconciledDirectMedicationOverride>,
      ownerId: String,
      day: String,
      clientId: String,
      doseId: String,
      status: MedicationDoseStatus
    ): Map<String, UnreconciledDirectMedicationOverride> {
      if (ownerId.isBlank() || day.isBlank() || clientId.isBlank() || doseId.isBlank()) return existing
      val filtered = LinkedHashMap<String, UnreconciledDirectMedicationOverride>()
      for ((k, v) in existing) {
        if (v.ownerId == ownerId && v.day == day && k != doseId) {
          filtered[k] = v
        }
      }
      filtered[doseId] = UnreconciledDirectMedicationOverride(clientId, ownerId, day, doseId, status)
      return if (filtered.size > 40) {
        LinkedHashMap(filtered.entries.toList().takeLast(40).associate { it.key to it.value })
      } else {
        filtered
      }
    }

    internal data class MedicationReconciliationResult(
      val remaining: Map<String, UnreconciledDirectMedicationOverride>,
      val effectiveMedications: MedicationSnapshot?,
      val preservedLocalDirectMedications: Boolean
    )

    internal fun reconcileIncomingPhoneMedications(
      ownerId: String?,
      today: String,
      unreconciled: Map<String, UnreconciledDirectMedicationOverride>,
      currentLocalMedications: MedicationSnapshot?,
      incomingPhoneMedications: MedicationSnapshot?,
      incomingAckedClientIds: List<String>
    ): MedicationReconciliationResult {
      if (ownerId.isNullOrEmpty() || today.isBlank()) {
        return MedicationReconciliationResult(emptyMap(), incomingPhoneMedications, false)
      }
      val acked = incomingAckedClientIds.toSet()
      val remaining = LinkedHashMap<String, UnreconciledDirectMedicationOverride>()
      for ((doseId, ov) in unreconciled) {
        if (ov.ownerId == ownerId && ov.day == today && ov.clientId !in acked) {
          remaining[doseId] = ov
        }
      }
      if (remaining.isEmpty()) {
        return MedicationReconciliationResult(emptyMap(), incomingPhoneMedications, false)
      }
      val base = incomingPhoneMedications?.takeIf { it.day == today }
        ?: currentLocalMedications?.takeIf { it.day == today }
        ?: return MedicationReconciliationResult(remaining, incomingPhoneMedications, false)
      var changed = false
      val mergedDoses = base.doses.map { dose ->
        val ov = remaining[dose.id]
        if (ov != null && dose.status != ov.status) {
          changed = true
          dose.copy(status = ov.status)
        } else {
          dose
        }
      }
      val effective = base.copy(doses = mergedDoses)
      val preserved = changed || (incomingPhoneMedications?.day != today && currentLocalMedications?.day == today)
      return MedicationReconciliationResult(remaining, effective, preserved)
    }

    internal fun applyPreservedMedicationsToContextJson(rawJson: String, medications: MedicationSnapshot): String {
      return try {
        val obj = JSONObject(rawJson)
        val medsOut = JSONArray()
        for (dose in medications.doses) {
          medsOut.put(
            JSONObject()
              .put("id", dose.id)
              .put("medicationId", dose.medicationId)
              .put("scheduleId", dose.scheduleId)
              .put("name", dose.name)
              .put("detail", dose.detail)
              .put("time", dose.time)
              .put("status", dose.status.rawValue)
          )
        }
        obj.put("medications", medsOut)
        obj.toString()
      } catch (_: Throwable) {
        rawJson
      }
    }

    internal fun serializeUnreconciledDirectCheckInOverrides(
      overrides: Map<String, UnreconciledDirectCheckInOverride>
    ): String {
      val arr = JSONArray()
      for (ov in overrides.values) {
        val item = JSONObject()
          .put("clientId", ov.clientId)
          .put("ownerId", ov.ownerId)
          .put("day", ov.day)
          .put("weightKg", ov.weightKg)
        if (ov.bodyFatPercentage != null) {
          item.put("bodyFatPercentage", ov.bodyFatPercentage)
        }
        arr.put(item)
      }
      return arr.toString()
    }

    internal fun deserializeUnreconciledDirectCheckInOverrides(
      raw: String?,
      ownerId: String
    ): Map<String, UnreconciledDirectCheckInOverride> {
      if (raw.isNullOrBlank() || ownerId.isBlank()) return emptyMap()
      return try {
        val arr = JSONArray(raw)
        val out = LinkedHashMap<String, UnreconciledDirectCheckInOverride>()
        for (i in 0 until arr.length()) {
          val o = arr.optJSONObject(i) ?: continue
          val itemOwner = o.optString("ownerId", "").trim()
          val day = o.optString("day", "").trim()
          val clientId = o.optString("clientId", "").trim()
          val weightKg = o.optDoubleOrNull("weightKg") ?: 0.0
          val bf = o.optDoubleOrNull("bodyFatPercentage")?.takeIf { it > 0.0 }
          if (itemOwner == ownerId && day.isNotEmpty() && clientId.isNotEmpty() && weightKg > 0.0) {
            out[day] = UnreconciledDirectCheckInOverride(clientId, itemOwner, day, weightKg, bf)
          }
        }
        out
      } catch (_: Throwable) {
        emptyMap()
      }
    }

    internal fun recordUnreconciledDirectCheckInOverride(
      existing: Map<String, UnreconciledDirectCheckInOverride>,
      ownerId: String,
      day: String,
      clientId: String,
      weightKg: Double,
      bodyFatPercentage: Double?
    ): Map<String, UnreconciledDirectCheckInOverride> {
      if (ownerId.isBlank() || day.isBlank() || clientId.isBlank() || weightKg <= 0.0) return existing
      val priorSameDayBf = existing[day]?.takeIf { it.ownerId == ownerId }?.bodyFatPercentage
      val filtered = LinkedHashMap<String, UnreconciledDirectCheckInOverride>()
      for ((k, v) in existing) {
        if (v.ownerId == ownerId && k != day) {
          filtered[k] = v
        }
      }
      filtered[day] = UnreconciledDirectCheckInOverride(
        clientId = clientId,
        ownerId = ownerId,
        day = day,
        weightKg = weightKg,
        bodyFatPercentage = bodyFatPercentage ?: priorSameDayBf
      )
      return if (filtered.size > 40) {
        LinkedHashMap(filtered.entries.toList().takeLast(40).associate { it.key to it.value })
      } else {
        filtered
      }
    }

    internal data class CheckInReconciliationResult(
      val remaining: Map<String, UnreconciledDirectCheckInOverride>,
      val effectiveContext: WatchContext,
      val preservedLocalDirectCheckIns: Boolean
    )

    internal fun reconcileIncomingPhoneCheckIns(
      ownerId: String?,
      today: String,
      unreconciled: Map<String, UnreconciledDirectCheckInOverride>,
      incomingCtx: WatchContext,
      incomingAckedClientIds: List<String>
    ): CheckInReconciliationResult {
      if (ownerId.isNullOrEmpty()) {
        return CheckInReconciliationResult(emptyMap(), incomingCtx, false)
      }
      val acked = incomingAckedClientIds.toSet()
      val remaining = LinkedHashMap<String, UnreconciledDirectCheckInOverride>()
      for ((day, ov) in unreconciled) {
        if (ov.ownerId == ownerId && ov.clientId !in acked) {
          remaining[day] = ov
        }
      }
      if (remaining.isEmpty()) {
        return CheckInReconciliationResult(emptyMap(), incomingCtx, false)
      }
      val historyByDay = sortedMapOf<String, HistoryPoint>()
      for (pt in incomingCtx.history) {
        if (pt.day.isNotBlank()) historyByDay[pt.day] = pt
      }
      val bfByDay = sortedMapOf<String, HistoryPoint>()
      for (pt in incomingCtx.bodyFatHistory) {
        if (pt.day.isNotBlank() && pt.bodyFatPercentage != null) bfByDay[pt.day] = pt
      }
      var nextTodayWeight = incomingCtx.todayWeightKg
      var nextTodayBf = incomingCtx.todayBodyFatPercentage
      var nextLastWeight = incomingCtx.lastWeightKg
      var nextLastEntryDate = incomingCtx.lastEntryDate
      var nextLastBf = incomingCtx.lastBodyFatPercentage
      var nextLastBfDate = incomingCtx.lastBodyFatDate
      val effectiveToday = incomingCtx.today?.takeIf { it.isNotBlank() } ?: today

      for (ov in remaining.values.sortedBy { it.day }) {
        val existingDayBf = historyByDay[ov.day]?.bodyFatPercentage ?: bfByDay[ov.day]?.bodyFatPercentage
        val resolvedBf = ov.bodyFatPercentage
          ?: existingDayBf
          ?: (if (ov.day == effectiveToday) nextTodayBf else null)
        historyByDay[ov.day] = HistoryPoint(ov.day, ov.weightKg, resolvedBf)
        if (resolvedBf != null) {
          bfByDay[ov.day] = HistoryPoint(ov.day, ov.weightKg, resolvedBf)
        }
        if (ov.day == effectiveToday) {
          nextTodayWeight = ov.weightKg
          if (resolvedBf != null) {
            nextTodayBf = resolvedBf
          }
        } else if (ov.day < effectiveToday) {
          if (nextLastEntryDate.isNullOrBlank() || ov.day >= nextLastEntryDate) {
            nextLastEntryDate = ov.day
            nextLastWeight = ov.weightKg
          }
          if (resolvedBf != null && (nextLastBfDate.isNullOrBlank() || ov.day >= nextLastBfDate)) {
            nextLastBf = resolvedBf
            nextLastBfDate = ov.day
          }
        }
      }

      val effective = incomingCtx.copy(
        todayWeightKg = nextTodayWeight,
        todayBodyFatPercentage = nextTodayBf,
        lastWeightKg = nextLastWeight,
        lastEntryDate = nextLastEntryDate,
        lastBodyFatPercentage = nextLastBf,
        lastBodyFatDate = nextLastBfDate,
        history = historyByDay.values.toList(),
        bodyFatHistory = bfByDay.values.toList()
      )
      return CheckInReconciliationResult(remaining, effective, preservedLocalDirectCheckIns = true)
    }

    internal fun applyPreservedCheckInsToContextJson(rawJson: String, ctx: WatchContext): String {
      return try {
        val obj = JSONObject(rawJson)
        if (ctx.todayWeightKg != null) obj.put("todayWeightKg", ctx.todayWeightKg)
        if (ctx.todayBodyFatPercentage != null) obj.put("todayBodyFatPercentage", ctx.todayBodyFatPercentage)
        if (ctx.lastWeightKg != null) obj.put("lastWeightKg", ctx.lastWeightKg)
        if (!ctx.lastEntryDate.isNullOrBlank()) obj.put("lastEntryDate", ctx.lastEntryDate)
        if (ctx.lastBodyFatPercentage != null) obj.put("lastBodyFatPercentage", ctx.lastBodyFatPercentage)
        if (!ctx.lastBodyFatDate.isNullOrBlank()) obj.put("lastBodyFatDate", ctx.lastBodyFatDate)
        val histArr = JSONArray()
        for (pt in ctx.history) {
          val item = JSONObject().put("day", pt.day).put("weightKg", pt.weightKg)
          if (pt.bodyFatPercentage != null) item.put("bodyFatPercentage", pt.bodyFatPercentage)
          histArr.put(item)
        }
        obj.put("history", histArr)
        val bfArr = JSONArray()
        for (pt in ctx.bodyFatHistory) {
          val bf = pt.bodyFatPercentage ?: continue
          val item = JSONObject().put("day", pt.day).put("bodyFatPercentage", bf)
          if (pt.weightKg > 0.0) item.put("weightKg", pt.weightKg)
          bfArr.put(item)
        }
        obj.put("bodyFatHistory", bfArr)
        obj.toString()
      } catch (_: Throwable) {
        rawJson
      }
    }

    internal fun applyDirectOutcomeToBaseState(
      baseCtx: WatchContext,
      baseHist: List<HistoryPoint>,
      clientId: String,
      outcome: DirectWriteOutcome.Applied,
      today: String
    ): Pair<WatchContext, List<HistoryPoint>> {
      val isCheckIn = outcome.syncedDomain == "checkIn"
      val validCheckIn = isCheckIn && !outcome.entryDate.isNullOrBlank() && outcome.weightKg != null && outcome.weightKg > 0.0
      val nextAcked = if (clientId.isNotEmpty() && (!isCheckIn || validCheckIn)) {
        (baseCtx.ackedClientIds + clientId).distinct().takeLast(40)
      } else {
        baseCtx.ackedClientIds
      }
      if (!validCheckIn) {
        return baseCtx.copy(ackedClientIds = nextAcked) to baseHist
      }
      val entryDate = outcome.entryDate!!
      val weightKg = outcome.weightKg!!
      val matchesToday = entryDate == today
      val sameBaseCtxDay = baseCtx.today == entryDate
      val byDay = sortedMapOf<String, HistoryPoint>()
      for (pt in baseHist) {
        if (pt.day.isNotBlank()) {
          byDay[pt.day] = pt
        }
      }
      val existingDayBf = byDay[entryDate]?.bodyFatPercentage
      val resolvedBf = outcome.bodyFatPercentage
        ?: existingDayBf
        ?: (if (sameBaseCtxDay) baseCtx.todayBodyFatPercentage else null)
      byDay[entryDate] = HistoryPoint(
        day = entryDate,
        weightKg = weightKg,
        bodyFatPercentage = resolvedBf
      )
      val nextHistory = byDay.values.toList()
      val priorCtxDay = baseCtx.today?.takeIf { matchesToday && it.isNotBlank() && it < today }
      val priorTodayWeight = if (priorCtxDay != null) baseCtx.todayWeightKg?.takeIf { it > 0.0 } else null
      val priorTodayBf = if (priorCtxDay != null) baseCtx.todayBodyFatPercentage?.takeIf { it > 0.0 } else null
      val nextBodyFatHistory = if (resolvedBf != null || priorTodayBf != null) {
        val bfMap = sortedMapOf<String, HistoryPoint>()
        for (pt in baseCtx.bodyFatHistory) {
          if (pt.day.isNotBlank() && pt.bodyFatPercentage != null) {
            bfMap[pt.day] = pt
          }
        }
        if (priorCtxDay != null && priorTodayBf != null && !bfMap.containsKey(priorCtxDay)) {
          bfMap[priorCtxDay] = HistoryPoint(
            day = priorCtxDay,
            weightKg = priorTodayWeight ?: byDay[priorCtxDay]?.weightKg ?: 0.0,
            bodyFatPercentage = priorTodayBf
          )
        }
        if (resolvedBf != null) {
          bfMap[entryDate] = HistoryPoint(day = entryDate, weightKg = weightKg, bodyFatPercentage = resolvedBf)
        }
        bfMap.values.toList()
      } else {
        baseCtx.bodyFatHistory
      }
      val nextCtx = if (matchesToday) {
        val shouldRollPriorWeight = priorCtxDay != null &&
          priorTodayWeight != null &&
          (baseCtx.lastEntryDate.isNullOrBlank() || priorCtxDay >= baseCtx.lastEntryDate)
        val rolledLastEntryDate = if (shouldRollPriorWeight) priorCtxDay else baseCtx.lastEntryDate
        val rolledLastWeightKg = if (shouldRollPriorWeight) priorTodayWeight else baseCtx.lastWeightKg
        val shouldRollPriorBf = priorCtxDay != null &&
          priorTodayBf != null &&
          (baseCtx.lastBodyFatDate.isNullOrBlank() || priorCtxDay >= baseCtx.lastBodyFatDate)
        val rolledLastBf = if (shouldRollPriorBf) priorTodayBf else baseCtx.lastBodyFatPercentage
        val rolledLastBfDate = if (shouldRollPriorBf) priorCtxDay else baseCtx.lastBodyFatDate
        baseCtx.copy(
          today = today,
          todayWeightKg = weightKg,
          todayBodyFatPercentage = resolvedBf,
          lastEntryDate = rolledLastEntryDate,
          lastWeightKg = rolledLastWeightKg,
          lastBodyFatPercentage = rolledLastBf,
          lastBodyFatDate = rolledLastBfDate,
          history = nextHistory,
          bodyFatHistory = nextBodyFatHistory,
          ackedClientIds = nextAcked
        )
      } else if (entryDate < today) {
        val updateLastWeight = baseCtx.lastEntryDate.isNullOrBlank() || entryDate >= baseCtx.lastEntryDate
        val updateLastBf = resolvedBf != null &&
          (baseCtx.lastBodyFatDate.isNullOrBlank() || entryDate >= baseCtx.lastBodyFatDate)
        baseCtx.copy(
          lastEntryDate = if (updateLastWeight) entryDate else baseCtx.lastEntryDate,
          lastWeightKg = if (updateLastWeight) weightKg else baseCtx.lastWeightKg,
          lastBodyFatPercentage = if (updateLastBf) resolvedBf else baseCtx.lastBodyFatPercentage,
          lastBodyFatDate = if (updateLastBf) entryDate else baseCtx.lastBodyFatDate,
          history = nextHistory,
          bodyFatHistory = nextBodyFatHistory,
          ackedClientIds = nextAcked
        )
      } else {
        baseCtx.copy(
          history = nextHistory,
          bodyFatHistory = nextBodyFatHistory,
          ackedClientIds = nextAcked
        )
      }
      return nextCtx to nextHistory
    }

    internal fun patchContextJsonObject(
      obj: JSONObject,
      ackedClientId: String?,
      entryDate: String? = null,
      localToday: String = CheckInDate.today(),
      hasCheckIn: Boolean = false,
      checkInWeightKg: Double? = null,
      checkInBodyFat: Double? = null,
      waterConsumedMl: Double? = null,
      waterLog: List<WaterLogEntry>? = null,
      deletedWaterEntryId: String? = null,
      medicationDoseId: String? = null,
      medicationStatus: MedicationDoseStatus? = null,
      medicationStatuses: Map<String, MedicationDoseStatus>? = null,
      refreshedMedications: MedicationSnapshot? = null,
      fastUpdated: Boolean = false,
      fast: WatchFast? = null,
      bodyFatHistory: List<HistoryPoint>? = null,
      refreshedSnapshot: DirectLiveSnapshot? = null
    ) {
      val hasWaterWrite = waterConsumedMl != null || waterLog != null || deletedWaterEntryId != null
      val validCurrentDayCheckIn = hasCheckIn &&
        checkInWeightKg != null &&
        checkInWeightKg > 0.0 &&
        !entryDate.isNullOrBlank() &&
        entryDate == localToday
      val existingToday = obj.optString("today", "")
      val prevTodayBfBeforeRollover = obj.optDoubleOrNull("todayBodyFatPercentage")?.takeIf { it > 0.0 }
      val refreshTargetDay = refreshedSnapshot?.day?.takeIf { it.isNotBlank() }
      val targetDay = refreshTargetDay
        ?: entryDate?.takeIf { (hasWaterWrite || validCurrentDayCheckIn) && it.isNotBlank() }
      val shouldRebaseDay = if (refreshTargetDay != null) {
        existingToday.isEmpty() || refreshTargetDay != existingToday
      } else {
        targetDay != null && (existingToday.isEmpty() || targetDay > existingToday)
      }
      if (shouldRebaseDay && targetDay != null) {
        if (existingToday.isNotEmpty() && targetDay > existingToday) {
          val existingLastDate = obj.optString("lastEntryDate", "")
          val existingLastBfDate = obj.optString("lastBodyFatDate", "")
          val prevTodayWeight = obj.optDoubleOrNull("todayWeightKg")?.takeIf { it > 0.0 }
          val prevTodayBf = obj.optDoubleOrNull("todayBodyFatPercentage")?.takeIf { it > 0.0 }
          if (prevTodayWeight != null && (existingLastDate.isEmpty() || existingToday >= existingLastDate)) {
            obj.put("lastWeightKg", prevTodayWeight)
            obj.put("lastEntryDate", existingToday)
          }
          if (prevTodayBf != null && (existingLastBfDate.isEmpty() || existingToday >= existingLastBfDate)) {
            obj.put("lastBodyFatPercentage", prevTodayBf)
            obj.put("lastBodyFatDate", existingToday)
          }
          if (prevTodayBf != null) {
            val existingBfHist = obj.optJSONArray("bodyFatHistory")
            val updatedBfHist = JSONArray()
            var hasExistingDay = false
            if (existingBfHist != null) {
              for (i in 0 until existingBfHist.length()) {
                val pt = existingBfHist.optJSONObject(i) ?: continue
                if (pt.optString("day", "") == existingToday) {
                  hasExistingDay = true
                }
                updatedBfHist.put(pt)
              }
            }
            if (!hasExistingDay) {
              val priorBfPoint = JSONObject()
                .put("day", existingToday)
                .put("bodyFatPercentage", prevTodayBf)
              if (prevTodayWeight != null) {
                priorBfPoint.put("weightKg", prevTodayWeight)
              }
              updatedBfHist.put(priorBfPoint)
              obj.put("bodyFatHistory", updatedBfHist)
            }
          }
        }
        obj.remove("todayWeightKg")
        obj.remove("todayBodyFatPercentage")
        obj.remove("waterConsumedMl")
        obj.remove("waterFromFoodMl")
        obj.remove("waterLog")
        obj.remove("caloriesConsumed")
        obj.remove("caloriesBurned")
        obj.remove("caloriesRemaining")
        obj.remove("calorieGoalProgress")
        obj.remove("carbsConsumed")
        obj.remove("carbsGoal")
        obj.remove("carbsGoalProgress")
        obj.remove("fatConsumed")
        obj.remove("fatGoal")
        obj.remove("fatGoalProgress")
        obj.remove("proteinConsumed")
        obj.remove("proteinGoal")
        obj.remove("proteinGoalProgress")
        obj.remove("goalNutrients")
        obj.remove("medications")
        obj.remove("scheduledWorkouts")
        obj.remove("steps")
        obj.remove("sleep")
        obj.remove("exerciseSummary")
        obj.put("today", targetDay)
      }
      if (refreshedSnapshot?.waterContainers != null) {
        val containersArr = JSONArray()
        for (c in refreshedSnapshot.waterContainers) {
          containersArr.put(
            JSONObject()
              .put("id", c.id)
              .put("name", c.name)
              .put("servingVolumeMl", c.servingVolumeMl)
              .put("unit", c.unit)
              .put("isPrimary", c.isPrimary)
              .put("isQuickAdd", c.isQuickAdd)
          )
        }
        obj.put("containers", containersArr)
        obj.put("waterContainers", containersArr)
      }
      if (refreshedSnapshot?.history != null) {
        obj.put("today", refreshedSnapshot.day)
        if (refreshedSnapshot.todayWeightKg != null) {
          obj.put("todayWeightKg", refreshedSnapshot.todayWeightKg)
        } else {
          obj.remove("todayWeightKg")
        }
        if (refreshedSnapshot.todayBodyFatPercentage != null) {
          obj.put("todayBodyFatPercentage", refreshedSnapshot.todayBodyFatPercentage)
        } else {
          obj.remove("todayBodyFatPercentage")
        }
        val existingHistArr = obj.optJSONArray("history")
        val existingHistPts = mutableListOf<HistoryPoint>()
        if (existingHistArr != null) {
          for (i in 0 until existingHistArr.length()) {
            val pt = existingHistArr.optJSONObject(i) ?: continue
            val day = pt.optStringOrNull("day") ?: continue
            val w = pt.optDoubleOrNull("weightKg") ?: continue
            existingHistPts.add(HistoryPoint(day, w, pt.optDoubleOrNull("bodyFatPercentage")))
          }
        }
        val existingBfArr = obj.optJSONArray("bodyFatHistory")
        val existingBfPts = mutableListOf<HistoryPoint>()
        if (existingBfArr != null) {
          for (i in 0 until existingBfArr.length()) {
            val pt = existingBfArr.optJSONObject(i) ?: continue
            val day = pt.optStringOrNull("day") ?: continue
            val bfVal = pt.optDoubleOrNull("bodyFatPercentage")?.takeIf { it > 0.0 } ?: continue
            existingBfPts.add(HistoryPoint(day, pt.optDoubleOrNull("weightKg") ?: 0.0, bfVal))
          }
        }
        val mergedHistory = mergeDirectRefreshHistory(
          existing = existingHistPts,
          refreshed = refreshedSnapshot.history,
          snapshotDay = refreshedSnapshot.day
        )
        val mergedBfForLast = (bodyFatHistory ?: refreshedSnapshot.bodyFatHistory)?.let { refreshedBf ->
          mergeDirectRefreshHistory(
            existing = existingBfPts,
            refreshed = refreshedBf,
            snapshotDay = refreshedSnapshot.day
          )
        } ?: existingBfPts
        val resolvedLast = resolveLastMetricsAfterDirectRefresh(
          snapshotDay = refreshedSnapshot.day,
          todayBodyFatPercentage = refreshedSnapshot.todayBodyFatPercentage,
          mergedHistory = mergedHistory,
          mergedBodyFatHistory = mergedBfForLast,
          prevHistory = existingHistPts,
          prevBodyFatHistory = existingBfPts,
          prevLastWeightKg = obj.optDoubleOrNull("lastWeightKg"),
          prevLastEntryDate = obj.optStringOrNull("lastEntryDate"),
          prevLastBodyFatPercentage = obj.optDoubleOrNull("lastBodyFatPercentage"),
          prevLastBodyFatDate = obj.optStringOrNull("lastBodyFatDate"),
          prevToday = existingToday.takeIf { it.isNotBlank() },
          prevTodayBodyFatPercentage = prevTodayBfBeforeRollover
        )
        if (resolvedLast.lastWeightKg != null) {
          obj.put("lastWeightKg", resolvedLast.lastWeightKg)
        } else {
          obj.remove("lastWeightKg")
        }
        if (resolvedLast.lastBodyFatPercentage != null) {
          obj.put("lastBodyFatPercentage", resolvedLast.lastBodyFatPercentage)
        } else {
          obj.remove("lastBodyFatPercentage")
        }
        if (resolvedLast.lastBodyFatDate != null) {
          obj.put("lastBodyFatDate", resolvedLast.lastBodyFatDate)
        } else {
          obj.remove("lastBodyFatDate")
        }
        if (resolvedLast.lastEntryDate != null) {
          obj.put("lastEntryDate", resolvedLast.lastEntryDate)
        } else {
          obj.remove("lastEntryDate")
        }
        val histArr = JSONArray()
        for (pt in mergedHistory) {
          val item = JSONObject()
            .put("day", pt.day)
            .put("weightKg", pt.weightKg)
          if (pt.bodyFatPercentage != null) {
            item.put("bodyFatPercentage", pt.bodyFatPercentage)
          }
          histArr.put(item)
        }
        obj.put("history", histArr)
      }
      val dateMatches = entryDate != null && obj.optString("today", "") == entryDate
      val validCheckIn = !entryDate.isNullOrBlank() && checkInWeightKg != null && checkInWeightKg > 0.0
      val allowAckAppend = if (hasCheckIn) {
        validCheckIn
      } else {
        true
      }
      if (hasCheckIn && validCheckIn) {
        if (dateMatches) {
          obj.put("todayWeightKg", checkInWeightKg)
          if (checkInBodyFat != null) {
            obj.put("todayBodyFatPercentage", checkInBodyFat)
          }
        }
        val existingHistory = obj.optJSONArray("history")
        val updatedHistory = JSONArray()
        var preservedSameDayBf: Double? = null
        if (existingHistory != null) {
          for (i in 0 until existingHistory.length()) {
            val pt = existingHistory.optJSONObject(i) ?: continue
            if (pt.optString("day", "") == entryDate) {
              preservedSameDayBf = pt.optDoubleOrNull("bodyFatPercentage")
            } else {
              updatedHistory.put(pt)
            }
          }
        }
        val resolvedBf = checkInBodyFat
          ?: preservedSameDayBf
          ?: (if (dateMatches) obj.optDoubleOrNull("todayBodyFatPercentage") else null)
        if (!dateMatches && (existingToday.isEmpty() || entryDate < existingToday)) {
          val existingLastDate = obj.optString("lastEntryDate", "")
          if (existingLastDate.isEmpty() || entryDate >= existingLastDate) {
            obj.put("lastWeightKg", checkInWeightKg)
            obj.put("lastEntryDate", entryDate)
          }
          if (resolvedBf != null) {
            val existingLastBfDate = obj.optString("lastBodyFatDate", "")
            if (existingLastBfDate.isEmpty() || entryDate >= existingLastBfDate) {
              obj.put("lastBodyFatPercentage", resolvedBf)
              obj.put("lastBodyFatDate", entryDate)
            }
          }
        }
        val todayEntry = JSONObject()
          .put("day", entryDate)
          .put("weightKg", checkInWeightKg)
        if (resolvedBf != null) {
          todayEntry.put("bodyFatPercentage", resolvedBf)
        }
        updatedHistory.put(todayEntry)
        obj.put("history", updatedHistory)
        if (resolvedBf != null) {
          val existingBfHist = obj.optJSONArray("bodyFatHistory")
          val updatedBfHist = JSONArray()
          if (existingBfHist != null) {
            for (i in 0 until existingBfHist.length()) {
              val pt = existingBfHist.optJSONObject(i) ?: continue
              if (pt.optString("day", "") != entryDate) {
                updatedBfHist.put(pt)
              }
            }
          }
          updatedBfHist.put(
            JSONObject()
              .put("day", entryDate)
              .put("weightKg", checkInWeightKg)
              .put("bodyFatPercentage", resolvedBf)
          )
          obj.put("bodyFatHistory", updatedBfHist)
        }
      }
      if (ackedClientId != null && allowAckAppend) {
        val existingAcked = obj.optJSONArray("ackedClientIds")
        val deduped = ArrayList<String>()
        if (existingAcked != null) {
          for (i in 0 until existingAcked.length()) {
            val id = existingAcked.optString(i, "")
            if (id.isNotEmpty() && id != ackedClientId && !deduped.contains(id)) {
              deduped.add(id)
            }
          }
        }
        deduped.add(ackedClientId)
        val bounded = deduped.takeLast(40)
        obj.put("ackedClientIds", JSONArray(bounded))
      }
      if (dateMatches && waterConsumedMl != null) {
        obj.put("waterConsumedMl", waterConsumedMl)
      }
      if (dateMatches) {
        if (deletedWaterEntryId != null && waterConsumedMl == null) {
          val existingLogForVol = obj.optJSONArray("waterLog")
          var deletedVol: Double? = null
          if (existingLogForVol != null) {
            for (i in 0 until existingLogForVol.length()) {
              val item = existingLogForVol.optJSONObject(i) ?: continue
              if (item.optString("id", "") == deletedWaterEntryId) {
                deletedVol = item.optDoubleOrNull("volumeMl")
                break
              }
            }
          }
          if (deletedVol != null && deletedVol > 0.0 && obj.has("waterConsumedMl")) {
            val existingMl = obj.optDoubleOrNull("waterConsumedMl") ?: 0.0
            obj.put("waterConsumedMl", max(0.0, existingMl - deletedVol))
          }
        }
        if (waterLog != null) {
          val logArr = JSONArray()
          for (entry in waterLog) {
            logArr.put(
              JSONObject()
                .put("id", entry.id)
                .put("name", entry.name)
                .put("volumeMl", entry.volumeMl)
                .put("time", entry.time)
                .apply {
                  if (entry.loggedAtMs != null && entry.loggedAtMs > 0L) {
                    put("loggedAtMs", entry.loggedAtMs)
                  }
                }
            )
          }
          obj.put("waterLog", logArr)
          if (!obj.has("waterConsumedMl")) {
            obj.put("waterConsumedMl", 0.0)
          }
        } else if (deletedWaterEntryId != null) {
          val existingLog = obj.optJSONArray("waterLog")
          if (existingLog != null) {
            val pruned = JSONArray()
            for (i in 0 until existingLog.length()) {
              val item = existingLog.optJSONObject(i) ?: continue
              if (item.optString("id", "") != deletedWaterEntryId) {
                pruned.put(item)
              }
            }
            obj.put("waterLog", pruned)
          }
        }
      }
      if (dateMatches && refreshedMedications != null && refreshedMedications.day == entryDate) {
        val medsOut = JSONArray()
        for (dose in refreshedMedications.doses) {
          medsOut.put(
            JSONObject()
              .put("id", dose.id)
              .put("medicationId", dose.medicationId)
              .put("scheduleId", dose.scheduleId)
              .put("name", dose.name)
              .put("detail", dose.detail)
              .put("time", dose.time)
              .put("status", dose.status.rawValue)
          )
        }
        obj.put("medications", medsOut)
      }
      if (dateMatches && refreshedSnapshot != null && refreshedSnapshot.day == entryDate) {
        refreshedSnapshot.waterGoalMl?.takeIf { it > 0.0 }?.let { obj.put("waterGoalMl", it) }
        refreshedSnapshot.waterFromFoodMl?.let { obj.put("waterFromFoodMl", it) }
        refreshedSnapshot.nutrition?.takeIf { it.day == entryDate }?.let { n ->
          obj.put("caloriesConsumed", n.caloriesConsumed)
          obj.put("caloriesBurned", n.caloriesBurned)
          obj.put("caloriesRemaining", n.caloriesRemaining)
          obj.put("calorieGoalProgress", n.calorieProgress)
          obj.put("carbsConsumed", n.carbs.consumed)
          obj.put("carbsGoal", n.carbs.goal)
          obj.put("carbsGoalProgress", n.carbs.progress)
          obj.put("fatConsumed", n.fat.consumed)
          obj.put("fatGoal", n.fat.goal)
          obj.put("fatGoalProgress", n.fat.progress)
          obj.put("proteinConsumed", n.protein.consumed)
          obj.put("proteinGoal", n.protein.goal)
          obj.put("proteinGoalProgress", n.protein.progress)
          n.rows?.let { rows ->
            val rowsArr = JSONArray()
            for (r in rows) {
              val rObj = JSONObject()
                .put("key", r.key)
                .put("label", r.label)
                .put("unit", r.unit)
                .put("consumed", r.consumed)
                .put("progress", r.progress)
              if (r.goal != null) {
                rObj.put("goal", r.goal)
              }
              rowsArr.put(rObj)
            }
            obj.put("goalNutrients", rowsArr)
          }
        }
        refreshedSnapshot.exerciseSummary?.takeIf { it.day == entryDate }?.let { ex ->
          val sessionsArr = JSONArray()
          for (s in ex.sessions) {
            sessionsArr.put(
              JSONObject()
                .put("name", s.name)
                .put("durationMinutes", s.durationMinutes)
                .put("calories", s.calories)
            )
          }
          obj.put(
            "exerciseSummary",
            JSONObject()
              .put("day", ex.day)
              .put("minutes", ex.minutes)
              .put("minutesGoal", ex.minutesGoal)
              .put("calories", ex.calories)
              .put("caloriesGoal", ex.caloriesGoal)
              .put("sessionCount", ex.sessionCount)
              .put("sessions", sessionsArr)
          )
        }
        refreshedSnapshot.steps?.takeIf { it.day == entryDate }?.let { st ->
          obj.put(
            "steps",
            JSONObject()
              .put("day", st.day)
              .put("count", st.count)
          )
        }
        refreshedSnapshot.stepGoal?.takeIf { it > 0 }?.let { obj.put("stepGoal", it) }
      }
      val medsArr = obj.optJSONArray("medications")
      if (dateMatches && medsArr != null && (medicationDoseId != null || medicationStatuses != null)) {
        for (i in 0 until medsArr.length()) {
          val doseObj = medsArr.optJSONObject(i) ?: continue
          val dId = doseObj.optString("id", "")
          if (medicationDoseId != null && medicationStatus != null && dId == medicationDoseId) {
            doseObj.put("status", medicationStatus.rawValue)
          } else if (medicationStatuses != null) {
            medicationStatuses[dId]?.let { doseObj.put("status", it.rawValue) }
          }
        }
      }
      if (fastUpdated) {
        obj.put("fastKnown", true)
        if (fast != null) {
          val fastObj = JSONObject().put("startedAt", fast.startedAtMs)
          fast.targetEndAtMs?.let { fastObj.put("targetEndAt", it) }
          fast.label?.let { fastObj.put("label", it) }
          fast.id?.takeIf { it.isNotEmpty() }?.let { fastObj.put("id", it) }
          obj.put("fast", fastObj)
        } else {
          obj.put("fast", JSONObject.NULL)
        }
      }
      if (bodyFatHistory != null) {
        val resolvedBfHistory = if (refreshedSnapshot != null) {
          val existingBfArr = obj.optJSONArray("bodyFatHistory")
          val existingBfPts = mutableListOf<HistoryPoint>()
          if (existingBfArr != null) {
            for (i in 0 until existingBfArr.length()) {
              val pt = existingBfArr.optJSONObject(i) ?: continue
              val day = pt.optStringOrNull("day") ?: continue
              val bfVal = pt.optDoubleOrNull("bodyFatPercentage")?.takeIf { it > 0.0 } ?: continue
              existingBfPts.add(HistoryPoint(day, pt.optDoubleOrNull("weightKg") ?: 0.0, bfVal))
            }
          }
          mergeDirectRefreshHistory(
            existing = existingBfPts,
            refreshed = bodyFatHistory,
            snapshotDay = refreshedSnapshot.day
          )
        } else {
          bodyFatHistory
        }
        val bfArr = JSONArray()
        for (pt in resolvedBfHistory) {
          val bf = pt.bodyFatPercentage ?: continue
          val item = JSONObject()
            .put("day", pt.day)
            .put("bodyFatPercentage", bf)
          if (pt.weightKg > 0.0) {
            item.put("weightKg", pt.weightKg)
          }
          bfArr.put(item)
        }
        obj.put("bodyFatHistory", bfArr)
      }
    }
    internal fun resolveEnabledPage(preferred: WatchPage, enabled: List<WatchPage>): WatchPage =
      if (enabled.contains(preferred)) {
        preferred
      } else {
        enabled.firstOrNull() ?: WatchPage.GOALS
      }

    internal fun resolveExercisePage(enabled: List<WatchPage>): WatchPage = when {
      enabled.contains(WatchPage.WORKOUT) -> WatchPage.WORKOUT
      enabled.contains(WatchPage.STEPS) -> WatchPage.STEPS
      else -> enabled.firstOrNull() ?: WatchPage.GOALS
    }

    internal fun resolveWeightPage(enabled: List<WatchPage>): WatchPage = when {
      enabled.contains(WatchPage.ENTRY) -> WatchPage.ENTRY
      enabled.contains(WatchPage.TREND) -> WatchPage.TREND
      else -> enabled.firstOrNull() ?: WatchPage.GOALS
    }

    internal fun resolveNavigationPage(preferred: WatchPage, enabled: List<WatchPage>): WatchPage = when (preferred) {
      WatchPage.WORKOUT -> resolveExercisePage(enabled)
      WatchPage.ENTRY -> resolveWeightPage(enabled)
      else -> resolveEnabledPage(preferred, enabled)
    }

    internal fun shouldReseedWeightDraft(
      lastDraftSeedDay: String,
      today: String,
      rejectedExpired: Boolean
    ): Boolean = rejectedExpired || lastDraftSeedDay != today

    internal data class ResolvedLastReading(
      val weightKg: Double?,
      val bodyFatPercentage: Double?,
      val entryDate: String?
    )

    internal fun resolveLastReadingAfterOverlay(
      baseWatchContext: WatchContext,
      history: List<HistoryPoint>,
      today: String,
      hasTodayOverlay: Boolean
    ): ResolvedLastReading {
      val priorDatedEntries = sortedMapOf<String, HistoryPoint>()
      if (!baseWatchContext.lastEntryDate.isNullOrBlank() &&
        baseWatchContext.lastEntryDate < today &&
        baseWatchContext.lastWeightKg != null
      ) {
        priorDatedEntries[baseWatchContext.lastEntryDate] = HistoryPoint(
          day = baseWatchContext.lastEntryDate,
          weightKg = baseWatchContext.lastWeightKg,
          bodyFatPercentage = baseWatchContext.lastBodyFatPercentage
        )
      }
      if (!baseWatchContext.today.isNullOrBlank() &&
        baseWatchContext.today < today &&
        baseWatchContext.todayWeightKg != null
      ) {
        val existingBf = priorDatedEntries[baseWatchContext.today]?.bodyFatPercentage
        priorDatedEntries[baseWatchContext.today] = HistoryPoint(
          day = baseWatchContext.today,
          weightKg = baseWatchContext.todayWeightKg,
          bodyFatPercentage = baseWatchContext.todayBodyFatPercentage ?: existingBf
        )
      }
      for (pt in history) {
        if (pt.day.isNotBlank() && pt.day < today) {
          val existingBf = priorDatedEntries[pt.day]?.bodyFatPercentage
          priorDatedEntries[pt.day] = if (pt.bodyFatPercentage != null || existingBf == null) {
            pt
          } else {
            pt.copy(bodyFatPercentage = existingBf)
          }
        }
      }
      val newestPrior = priorDatedEntries.values.lastOrNull()
      val priorBf = resolvePriorBodyFatPercentage(baseWatchContext, history, today)
        ?: newestPrior?.bodyFatPercentage
      val preserveBaseTodayLast = !hasTodayOverlay &&
        baseWatchContext.lastEntryDate == today &&
        baseWatchContext.lastWeightKg != null
      if (preserveBaseTodayLast) {
        return ResolvedLastReading(
          weightKg = baseWatchContext.lastWeightKg,
          bodyFatPercentage = baseWatchContext.lastBodyFatPercentage ?: priorBf,
          entryDate = baseWatchContext.lastEntryDate
        )
      }
      val fallbackLastWeightKg = if (baseWatchContext.lastEntryDate.isNullOrBlank() || baseWatchContext.lastEntryDate <= today) {
        baseWatchContext.lastWeightKg
      } else {
        null
      }
      val fallbackLastBf = if (baseWatchContext.lastEntryDate.isNullOrBlank() || baseWatchContext.lastEntryDate <= today) {
        baseWatchContext.lastBodyFatPercentage
      } else {
        null
      }
      val fallbackLastEntryDate = baseWatchContext.lastEntryDate?.takeIf { it.isNotBlank() && it <= today }
      return ResolvedLastReading(
        weightKg = newestPrior?.weightKg ?: fallbackLastWeightKg,
        bodyFatPercentage = priorBf ?: fallbackLastBf,
        entryDate = newestPrior?.day ?: fallbackLastEntryDate
      )
    }

    internal fun resolvePriorBodyFatPercentage(
      baseWatchContext: WatchContext,
      history: List<HistoryPoint>,
      today: String
    ): Double? {
      val datedBodyFat = sortedMapOf<String, Double>()
      val ctxLastDay = baseWatchContext.lastEntryDate?.takeIf { it.isNotBlank() && it < today }
      if (ctxLastDay != null && baseWatchContext.lastBodyFatPercentage != null) {
        datedBodyFat[ctxLastDay] = baseWatchContext.lastBodyFatPercentage
      }
      val ctxDay = baseWatchContext.today?.takeIf { it.isNotBlank() && it < today }
      if (ctxDay != null && baseWatchContext.todayBodyFatPercentage != null) {
        datedBodyFat[ctxDay] = baseWatchContext.todayBodyFatPercentage
      }
      for (pt in baseWatchContext.bodyFatHistory) {
        if (pt.day.isNotBlank() && pt.day < today && pt.bodyFatPercentage != null) {
          datedBodyFat[pt.day] = pt.bodyFatPercentage
        }
      }
      for (pt in history) {
        if (pt.day.isNotBlank() && pt.day < today && pt.bodyFatPercentage != null) {
          datedBodyFat[pt.day] = pt.bodyFatPercentage
        }
      }
      return datedBodyFat.values.lastOrNull()
    }

    internal data class MedicationAckOutcome(
      val records: List<PendingMedicationRecord>,
      val matchedRecord: PendingMedicationRecord?,
      val clearFailureForDose: Boolean,
      val markFailedForDose: Boolean
    )

    internal fun appendQueuedMedicationRecord(
      existing: List<PendingMedicationRecord>,
      next: PendingMedicationRecord
    ): List<PendingMedicationRecord> {
      val marked = existing.map { rec ->
        if (rec.day == next.day && rec.doseId == next.doseId && rec.state == SyncState.QUEUED && !rec.superseded) {
          rec.copy(superseded = true)
        } else {
          rec
        }
      }
      val sameDoseSuperseded = marked.filter {
        it.day == next.day && it.doseId == next.doseId && it.state == SyncState.QUEUED && it.superseded
      }
      val dropIds = if (sameDoseSuperseded.size > 4) {
        sameDoseSuperseded.take(sameDoseSuperseded.size - 4).map { it.id }.toSet()
      } else {
        emptySet()
      }
      return marked.filterNot { dropIds.contains(it.id) } + next
    }

    internal fun applyMedicationAcknowledgement(
      existing: List<PendingMedicationRecord>,
      clientId: String,
      ok: Boolean
    ): MedicationAckOutcome {
      val idx = existing.indexOfFirst { it.id == clientId }
      if (idx < 0) {
        return MedicationAckOutcome(existing, matchedRecord = null, clearFailureForDose = false, markFailedForDose = false)
      }
      val list = existing.toMutableList()
      val rec = list[idx]
      val hasNewerForDose = (idx + 1 until list.size).any {
        list[it].day == rec.day && list[it].doseId == rec.doseId
      }
      return if (ok) {
        val wasSaved = rec.state == SyncState.SAVED
        val hasNewerSaved = (idx + 1 until list.size).any {
          list[it].day == rec.day && list[it].doseId == rec.doseId && list[it].state == SyncState.SAVED
        }
        if (hasNewerSaved) {
          list.removeAt(idx)
        } else {
          val accepted = rec.copy(state = SyncState.SAVED, superseded = false)
          list[idx] = accepted
          for (i in idx - 1 downTo 0) {
            if (list[i].day == accepted.day && list[i].doseId == accepted.doseId) {
              list.removeAt(i)
            }
          }
        }
        MedicationAckOutcome(
          records = list,
          matchedRecord = rec,
          clearFailureForDose = !wasSaved && !rec.superseded && !hasNewerForDose,
          markFailedForDose = false
        )
      } else {
        list.removeAt(idx)
        MedicationAckOutcome(
          records = list,
          matchedRecord = rec,
          clearFailureForDose = false,
          markFailedForDose = !rec.superseded && !hasNewerForDose
        )
      }
    }

    internal fun effectiveMedicationRecordsByDose(
      retained: List<PendingMedicationRecord>,
      day: String
    ): Map<String, PendingMedicationRecord> =
      retained
        .filter { it.day == day && !(it.state == SyncState.QUEUED && it.superseded) }
        .sortedBy { if (it.state == SyncState.SAVED) 0 else 1 }
        .associateBy { it.doseId }

    internal data class WeightAckOutcome(
      val records: List<PendingWeightRecord>,
      val matched: PendingWeightRecord?,
      val clearFailureForDay: Boolean,
      val markFailedForDay: Boolean
    )

    internal fun appendQueuedWeightRecord(
      existing: List<PendingWeightRecord>,
      next: PendingWeightRecord
    ): List<PendingWeightRecord> {
      val marked = existing.map { rec ->
        if (rec.day == next.day && rec.state == SyncState.QUEUED && !rec.superseded) {
          rec.copy(superseded = true)
        } else {
          rec
        }
      }
      val sameDaySuperseded = marked.filter { it.day == next.day && it.state == SyncState.QUEUED && it.superseded }
      val dropIds = if (sameDaySuperseded.size > 4) {
        sameDaySuperseded.take(sameDaySuperseded.size - 4).map { it.id }.toSet()
      } else {
        emptySet()
      }
      return marked.filterNot { dropIds.contains(it.id) } + next
    }

    internal fun applyWeightAcknowledgement(
      existing: List<PendingWeightRecord>,
      clientId: String,
      ok: Boolean
    ): WeightAckOutcome {
      val idx = existing.indexOfFirst { it.id == clientId }
      if (idx < 0) {
        return WeightAckOutcome(existing, null, clearFailureForDay = false, markFailedForDay = false)
      }
      val list = existing.toMutableList()
      val rec = list[idx]
      val hasNewerForDay = (idx + 1 until list.size).any { list[it].day == rec.day }
      return if (ok) {
        val wasSaved = rec.state == SyncState.SAVED
        val newerSavedRel = (idx + 1 until list.size).indexOfFirst {
          list[it].day == rec.day && list[it].state == SyncState.SAVED
        }
        if (newerSavedRel >= 0) {
          val newerSavedIdx = idx + 1 + newerSavedRel
          val newer = list[newerSavedIdx]
          val candidateBf = rec.bodyFatPercentage ?: rec.inheritedBodyFatPercentage
          if (newer.bodyFatPercentage == null && newer.inheritedBodyFatPercentage == null && candidateBf != null) {
            list[newerSavedIdx] = newer.copy(inheritedBodyFatPercentage = candidateBf)
          }
          list.removeAt(idx)
        } else {
          val priorSavedBf = list.subList(0, idx)
            .lastOrNull { it.day == rec.day && it.state == SyncState.SAVED }
            ?.let { it.bodyFatPercentage ?: it.inheritedBodyFatPercentage }
          val inheritedBf = if (rec.bodyFatPercentage == null) {
            rec.inheritedBodyFatPercentage ?: priorSavedBf
          } else {
            null
          }
          val accepted = rec.copy(
            state = SyncState.SAVED,
            superseded = false,
            inheritedBodyFatPercentage = inheritedBf
          )
          list[idx] = accepted
          for (i in idx - 1 downTo 0) {
            if (list[i].day == accepted.day) {
              list.removeAt(i)
            }
          }
        }
        WeightAckOutcome(
          records = list,
          matched = rec,
          clearFailureForDay = !wasSaved && !rec.superseded && !hasNewerForDay,
          markFailedForDay = false
        )
      } else {
        list.removeAt(idx)
        WeightAckOutcome(
          records = list,
          matched = rec,
          clearFailureForDay = false,
          markFailedForDay = !rec.superseded && !hasNewerForDay
        )
      }
    }

    internal fun orderWeightOverlayRecords(
      unsettled: List<PendingWeightRecord>
    ): List<PendingWeightRecord> =
      unsettled
        .filterNot { it.state == SyncState.QUEUED && it.superseded }
        .sortedWith(
          compareBy<PendingWeightRecord> { it.day }
            .thenBy { if (it.state == SyncState.SAVED) 0 else 1 }
        )

    internal fun isQueuedMedicationRecordSettled(
      rec: PendingMedicationRecord,
      watchCtx: WatchContext,
      snap: MedicationSnapshot?
    ): Boolean {
      if (watchCtx.ackedClientIds.contains(rec.id)) return true
      if (rec.hasSupersededInFlight) return false
      if (snap == null || rec.day != snap.day) return false
      val serverDose = snap.doses.firstOrNull { it.id == rec.doseId } ?: return false
      val expected = if (rec.taken) MedicationDoseStatus.TAKEN else MedicationDoseStatus.PENDING
      val baseStatus = rec.baselineStatus ?: return false
      return serverDose.status != baseStatus && serverDose.status == expected
    }

    internal fun isSavedMedicationRecordSettled(
      rec: PendingMedicationRecord,
      watchCtx: WatchContext,
      snap: MedicationSnapshot?
    ): Boolean {
      if (watchCtx.ackedClientIds.contains(rec.id)) {
        return true
      }
      if (rec.hasSupersededInFlight) {
        return false
      }
      if (snap != null && rec.day == snap.day) {
        val serverDose = snap.doses.firstOrNull { it.id == rec.doseId } ?: return true
        val expected = if (rec.taken) MedicationDoseStatus.TAKEN else MedicationDoseStatus.PENDING
        if (serverDose.status == expected) {
          return true
        }
      }
      return false
    }

    internal fun isQueuedWeightRecordSettled(
      rec: PendingWeightRecord,
      watchCtx: WatchContext,
      history: List<HistoryPoint>
    ): Boolean {
      if (watchCtx.ackedClientIds.contains(rec.id)) return true
      if (rec.hasSupersededInFlight) return false
      val checkUnit = watchCtx.effectiveWeightUnit
      val expectedBf = rec.bodyFatPercentage ?: rec.inheritedBodyFatPercentage
      fun matchesServer(wKg: Double, bf: Double?): Boolean {
        val wMatch = abs(checkUnit.displayedFromKg(wKg) - checkUnit.displayedFromKg(rec.weightKg)) < 0.05
        val bfMatch = expectedBf == null ||
          (bf != null && abs(bf - expectedBf) < 0.05)
        return wMatch && bfMatch
      }
      val histPt = history.lastOrNull { it.day == rec.day } ?: return false
      if (!matchesServer(histPt.weightKg, histPt.bodyFatPercentage)) return false
      if (watchCtx.today == rec.day) {
        val ctxWeight = watchCtx.todayWeightKg ?: return false
        if (!matchesServer(ctxWeight, watchCtx.todayBodyFatPercentage)) return false
      } else if (watchCtx.lastEntryDate == rec.day && watchCtx.lastWeightKg != null) {
        if (!matchesServer(watchCtx.lastWeightKg, watchCtx.lastBodyFatPercentage)) return false
      }
      val curSnapDayWeight = if (watchCtx.today == rec.day) {
        watchCtx.todayWeightKg ?: histPt.weightKg
      } else {
        histPt.weightKg
      }
      val curSnapDayBf = if (watchCtx.today == rec.day) {
        watchCtx.todayBodyFatPercentage ?: histPt.bodyFatPercentage
      } else {
        histPt.bodyFatPercentage
      }
      val weightChangedFromBaseline = when {
        rec.baselineWeightKg == null -> true
        else -> abs(checkUnit.displayedFromKg(curSnapDayWeight) - checkUnit.displayedFromKg(rec.baselineWeightKg)) >= 0.05
      }
      val bfChangedFromBaseline = when {
        rec.bodyFatPercentage == null -> false
        rec.baselineBodyFatPercentage == null -> true
        curSnapDayBf == null -> false
        else -> abs(curSnapDayBf - rec.baselineBodyFatPercentage) >= 0.05
      }
      return weightChangedFromBaseline || bfChangedFromBaseline
    }

    internal fun isSavedWeightRecordSettled(
      rec: PendingWeightRecord,
      watchCtx: WatchContext,
      history: List<HistoryPoint>
    ): Boolean {
      if (watchCtx.ackedClientIds.contains(rec.id)) {
        return true
      }
      if (rec.hasSupersededInFlight) {
        return false
      }
      val checkUnit = watchCtx.effectiveWeightUnit
      val expectedBf = rec.bodyFatPercentage ?: rec.inheritedBodyFatPercentage
      fun matchesServer(wKg: Double, bf: Double?): Boolean {
        val wMatch = abs(checkUnit.displayedFromKg(wKg) - checkUnit.displayedFromKg(rec.weightKg)) < 0.05
        val bfMatch = expectedBf == null ||
          (bf != null && abs(bf - expectedBf) < 0.05)
        return wMatch && bfMatch
      }
      val histPt = history.lastOrNull { it.day == rec.day }
      return if (watchCtx.today == rec.day) {
        watchCtx.todayWeightKg != null &&
          matchesServer(watchCtx.todayWeightKg, watchCtx.todayBodyFatPercentage) &&
          (histPt == null || matchesServer(histPt.weightKg, histPt.bodyFatPercentage))
      } else {
        histPt != null &&
          matchesServer(histPt.weightKg, histPt.bodyFatPercentage) &&
          (watchCtx.lastEntryDate != rec.day ||
            watchCtx.lastWeightKg == null ||
            matchesServer(watchCtx.lastWeightKg, watchCtx.lastBodyFatPercentage))
      }
    }
  }
}

class WorkoutSessionStore(private val context: Context) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

  var session: WearSessionTransport? = null
  var sensors: WatchSensorsController? = null
  var checkInStore: CheckInStore? = null
  var demoStore: ExerciseDemoStore? = null

  val directWorkoutConflicts: StateFlow<List<WearSessionManager.DirectWorkoutConflict>>
    get() = session?.directWorkoutConflicts ?: EMPTY_DIRECT_WORKOUT_CONFLICTS

  suspend fun inspectDirectWorkoutConflictServerState(
    conflict: WearSessionManager.DirectWorkoutConflict
  ): WearDirectApiClient.WorkoutConflictServerInspection =
    session?.inspectDirectWorkoutConflictServerState(conflict)
      ?: WearDirectApiClient.WorkoutConflictServerInspection.Unavailable

  fun retryDirectWorkoutConflict(opId: String, reviewedRevision: Int? = null): Boolean =
    session?.retryDirectWorkoutConflict(opId, reviewedRevision) ?: false

  fun dismissDirectWorkoutConflict(opId: String): Boolean =
    session?.dismissDirectWorkoutConflict(opId) ?: false

  data class PendingRpeCompletion(
    val step: WorkoutStep,
    val values: SetValues,
    val durationSeconds: Int?,
    val completedAtMs: Long
  )

  private val _phase = MutableStateFlow(Phase.IDLE)
  val phase: StateFlow<Phase> = _phase.asStateFlow()

  private val _localFinishStatus = MutableStateFlow(LocalFinishStatus.NONE)
  val localFinishStatus: StateFlow<LocalFinishStatus> = _localFinishStatus.asStateFlow()

  private val _plan = MutableStateFlow<ActiveWorkoutPlan?>(null)
  val plan: StateFlow<ActiveWorkoutPlan?> = _plan.asStateFlow()

  private val _steps = MutableStateFlow<List<WorkoutStep>>(emptyList())
  val steps: StateFlow<List<WorkoutStep>> = _steps.asStateFlow()

  private val _stepIndex = MutableStateFlow(0)
  val stepIndex: StateFlow<Int> = _stepIndex.asStateFlow()

  private val _draftReps = MutableStateFlow(10)
  val draftReps: StateFlow<Int> = _draftReps.asStateFlow()

  private val _draftWeight = MutableStateFlow(20.0)
  val draftWeight: StateFlow<Double> = _draftWeight.asStateFlow()

  private val _draftDurationSeconds = MutableStateFlow(30)
  val draftDurationSeconds: StateFlow<Int> = _draftDurationSeconds.asStateFlow()

  private val _draftDistanceKm = MutableStateFlow(0.05)
  val draftDistanceKm: StateFlow<Double> = _draftDistanceKm.asStateFlow()

  private val _draftRpe = MutableStateFlow<Double?>(null)
  val draftRpe: StateFlow<Double?> = _draftRpe.asStateFlow()

  private val _restRemainingSeconds = MutableStateFlow(0)
  val restRemainingSeconds: StateFlow<Int> = _restRemainingSeconds.asStateFlow()

  private val _restDurationSeconds = MutableStateFlow(0)
  val restDurationSeconds: StateFlow<Int> = _restDurationSeconds.asStateFlow()

  private val _restEndsAtMs = MutableStateFlow<Long?>(null)
  val restEndsAtMsFlow: StateFlow<Long?> = _restEndsAtMs.asStateFlow()

  private val _restPausedRemaining = MutableStateFlow<Int?>(null)
  val restPausedRemaining: StateFlow<Int?> = _restPausedRemaining.asStateFlow()

  private val _elapsedSeconds = MutableStateFlow(0)
  val elapsedSeconds: StateFlow<Int> = _elapsedSeconds.asStateFlow()
  /** The elapsed seconds at which the step on screen became current. */
  private val _partStartSeconds = MutableStateFlow(0)
  val partStartSeconds: StateFlow<Int> = _partStartSeconds.asStateFlow()

  private val _workoutStartedAtMs = MutableStateFlow<Long?>(null)
  val workoutStartedAtMs: StateFlow<Long?> = _workoutStartedAtMs.asStateFlow()

  private val _capRemainingSeconds = MutableStateFlow<Int?>(null)
  val capRemainingSeconds: StateFlow<Int?> = _capRemainingSeconds.asStateFlow()

  private val _setTimerRunning = MutableStateFlow(false)
  val setTimerRunning: StateFlow<Boolean> = _setTimerRunning.asStateFlow()

  private val _setTimerElapsedSeconds = MutableStateFlow(0)
  val setTimerElapsedSeconds: StateFlow<Int> = _setTimerElapsedSeconds.asStateFlow()

  private val _activePrBanner = MutableStateFlow<String?>(null)
  val activePrBanner: StateFlow<String?> = _activePrBanner.asStateFlow()

  private val _prBannerExercise = MutableStateFlow<String?>(null)
  val prBannerExercise: StateFlow<String?> = _prBannerExercise.asStateFlow()

  private val _prBannerSetId = MutableStateFlow<String?>(null)
  val prBannerSetId: StateFlow<String?> = _prBannerSetId.asStateFlow()

  private val _currentHeartRate = MutableStateFlow<Double?>(null)
  val currentHeartRate: StateFlow<Double?> = _currentHeartRate.asStateFlow()

  private val _averageHeartRate = MutableStateFlow<Double?>(null)
  val averageHeartRate: StateFlow<Double?> = _averageHeartRate.asStateFlow()

  private val _activeCalories = MutableStateFlow(0.0)
  val activeCalories: StateFlow<Double> = _activeCalories.asStateFlow()

  private val _completedSetsCount = MutableStateFlow(0)
  val completedSetsCount: StateFlow<Int> = _completedSetsCount.asStateFlow()

  private val _completedSetIds = MutableStateFlow<Set<String>>(emptySet())
  val completedSetIdsFlow: StateFlow<Set<String>> = _completedSetIds.asStateFlow()

  private val _loggedSetOrder = MutableStateFlow<List<String>>(emptyList())
  val loggedSetOrder: StateFlow<List<String>> = _loggedSetOrder.asStateFlow()

  private val _setValues = MutableStateFlow<Map<String, SetValues>>(emptyMap())
  val setValuesFlow: StateFlow<Map<String, SetValues>> = _setValues.asStateFlow()

  private val _getReadySetId = MutableStateFlow<String?>(null)
  val getReadySetId: StateFlow<String?> = _getReadySetId.asStateFlow()

  private val _getReadyEndsAtMs = MutableStateFlow<Long?>(null)
  val getReadyEndsAtMs: StateFlow<Long?> = _getReadyEndsAtMs.asStateFlow()

  private val _holdSetId = MutableStateFlow<String?>(null)
  val holdSetId: StateFlow<String?> = _holdSetId.asStateFlow()

  private val _holdEndsAtMs = MutableStateFlow<Long?>(null)
  val holdEndsAtMs: StateFlow<Long?> = _holdEndsAtMs.asStateFlow()

  private val _holdTotalSeconds = MutableStateFlow(0)
  val holdTotalSeconds: StateFlow<Int> = _holdTotalSeconds.asStateFlow()

  private val _holdFinishedSetId = MutableStateFlow<String?>(null)
  val holdFinishedSetId: StateFlow<String?> = _holdFinishedSetId.asStateFlow()

  private val _stopwatchSetId = MutableStateFlow<String?>(null)
  val stopwatchSetId: StateFlow<String?> = _stopwatchSetId.asStateFlow()

  private val _stopwatchStartedAtMs = MutableStateFlow<Long?>(null)
  val stopwatchStartedAtMs: StateFlow<Long?> = _stopwatchStartedAtMs.asStateFlow()

  private val _stopwatchStoppedSeconds = MutableStateFlow<Map<String, Int>>(emptyMap())
  val stopwatchStoppedSeconds: StateFlow<Map<String, Int>> = _stopwatchStoppedSeconds.asStateFlow()

  private val pendingRpeQueue = ArrayDeque<PendingRpeCompletion>()
  private val _pendingRpe = MutableStateFlow<PendingRpeCompletion?>(null)
  val pendingRpe: StateFlow<PendingRpeCompletion?> = _pendingRpe.asStateFlow()

  private val _completedSummary = MutableStateFlow<WorkoutSummary?>(null)
  val completedSummary: StateFlow<WorkoutSummary?> = _completedSummary.asStateFlow()

  private val _startingPresetId = MutableStateFlow<String?>(null)
  val startingPresetId: StateFlow<String?> = _startingPresetId.asStateFlow()

  private val _startErrorMessage = MutableStateFlow<String?>(null)
  val startErrorMessage: StateFlow<String?> = _startErrorMessage.asStateFlow()

  private val restCues = CountdownCues(scope)
  private val holdCues = CountdownCues(scope)
  private val getReadyCues = CountdownCues(scope)

  private var startedAtMs: Long = 0L
  private var restEndsAtMs: Long = 0L
  private var restSkippedAtMs: Long? = null
  private var lastPhoneRest: PhoneRest? = null
  private var activeSetTimerStartMs: Long? = null
  private var holdStartedAtMs: Long? = null
  private var getReadyHoldSeconds: Int = 0
  private var getReadyGeneration: Int = 0
  private var totalVolumeKg: Double = 0.0
  private var planModifiedOnWatch: Boolean = false
  private var tickerJob: Job? = null
  private var restTimerJob: Job? = null
  private var setTimerJob: Job? = null
  private var getReadyJob: Job? = null
  private var holdTimerJob: Job? = null
  private var prBannerJob: Job? = null
  private var startTimeoutJob: Job? = null
  private val presetStartRequestSeq = AtomicLong(0L)
  private val completedSetIds = mutableSetOf<String>()
  private val wristLoggedSetIds = mutableSetOf<String>()
  private val phoneConfirmedSetIds = mutableSetOf<String>()
  private val pendingUnlogs = mutableSetOf<String>()
  private val unconfirmedCompletions = LinkedHashMap<String, CompletedSet>()
  private val latestArmedAtBySession = java.util.concurrent.ConcurrentHashMap<String, Long>()
  private var targetRevision: Double = Double.NEGATIVE_INFINITY
  private var targetOverrides: Map<String, SetValues> = emptyMap()
  private val celebratedPrSetIds = mutableSetOf<String>()
  private val hrReadings = mutableListOf<Double>()
  private val telemetryAccumulator = WatchExerciseTelemetryAccumulator()
  private val deferredTelemetryPrefs by lazy {
    context.getSharedPreferences("sparky_wear_deferred_telemetry", Context.MODE_PRIVATE)
  }
  private val pendingFinishTelemetryPrefs by lazy {
    context.getSharedPreferences("sparky_wear_pending_finish_telemetry", Context.MODE_PRIVATE)
  }
  private val deferredResolutionPlansPrefs by lazy {
    context.getSharedPreferences("sparky_wear_deferred_plans", Context.MODE_PRIVATE)
  }
  private val deferredWatchTelemetry by lazy {
    DeferredWatchTelemetryStore(
      loadPersisted = { deferredTelemetryPrefs.getString("entries_v1", null) },
      savePersisted = { raw ->
        commitPrefsStringOrRollback(deferredTelemetryPrefs, "entries_v1", raw)
      },
      hydrateOnInit = false
    )
  }
  internal data class PendingResolutionPlan(
    val sessionId: String,
    val ownerId: String,
    val accountGen: Long,
    val exercises: List<PlannedExercise>,
    val seq: Long = 0L,
    val supportsWatchAddEntryId: Boolean = false
  )

  private data class PendingLocalFinish(
    val captureToken: Long,
    val sessionId: String,
    val workoutName: String,
    val accountGen: Long,
    val ownerId: String,
    val snapshot: PendingFinishTelemetryStore.Snapshot,
    val duration: Int,
    val completedSetsCount: Int,
    val volumeKg: Double,
    val avgHr: Double?,
    val maxHr: Double?,
    val kcal: Double?,
    val newView: Boolean,
    val askPreset: Boolean,
    val inFlight: Boolean
  )

  private val pendingFinishTelemetry by lazy {
    PendingFinishTelemetryStore(
      loadPersisted = { pendingFinishTelemetryPrefs.getString("pending_finish_v1", null) },
      savePersisted = { raw ->
        commitPrefsStringOrRollback(pendingFinishTelemetryPrefs, "pending_finish_v1", raw)
      },
      hydrateOnInit = false
    )
  }
  private val directTelemetryIoMutex = Mutex()
  private var directTelemetryRetryJob: Job? = null
  private var directTelemetryRetryAttempts: Int = 0
  private var pendingLocalFinish: PendingLocalFinish? = null
  @Volatile private var pendingLocalFinishRef: Pair<String, Long>? = null
  private val isLocalFinishPending: Boolean
    get() = pendingLocalFinish != null || pendingLocalFinishRef != null
  private val pendingDeferredResolutionPlans = LinkedHashMap<String, PendingResolutionPlan>()
  private var pendingDeferredPlansHydrated: Boolean = false
  private var pendingDeferredPlansDirty: Boolean = false
  private val deferredPlanSeqCounter = AtomicLong(0L)
  private val latestDeferredPlanSeqBySession = LinkedHashMap<String, Long>()
  private val answeredPresetUpdateSessions = LinkedHashSet<String>()
  private var restTelemetryExerciseEntryId: String? = null
  private var pendingPhoneCompletedExerciseId: String? = null
  private var pendingPhoneCompletedSetId: String? = null
  private var activeRestStartedAtMs: Long? = null
  private var sessionStartMonoMs: Long = 0L
  private var sessionWallMinusMonoMs: Long? = null
  private var latchedPauseWallMs: Long? = null
  private var latchedPauseMonoMs: Long? = null
  private var lastAppliedSensorPauseCutoffMonoMs: Long? = null
  private val localExerciseBaselineServerIds = HashMap<String, Set<String>>()
  private val unresolvedWatchAddedExercises = LinkedHashMap<String, PlannedExercise>()
  private val reconciledServerIds = HashSet<String>()

  enum class Phase {
    IDLE, ACTIVE_SET, REST, RPE_PROMPT, ASKING_PRESET_UPDATE, COMPLETED
  }

  enum class LocalFinishStatus {
    NONE, SAVING, FAILED
  }

  val currentStep: WorkoutStep?
    get() = _steps.value.getOrNull(_stepIndex.value)

  private fun activeTelemetryExerciseEntryId(): String? =
    resolveActiveTelemetryExerciseEntryId(
      isResting = _phase.value == Phase.REST,
      restExerciseEntryId = restTelemetryExerciseEntryId,
      currentStepExerciseEntryId = currentStep?.exerciseEntryId,
      lastLoggedExerciseEntryId = _loggedSetOrder.value.lastOrNull()?.let { lastSetId ->
        _steps.value.firstOrNull { it.setId == lastSetId }?.exerciseEntryId
      },
      fallbackExerciseEntryId = _steps.value.lastOrNull()?.exerciseEntryId
    )

  private fun resolvePausedAtMonoMs(
    pausedAtWallMs: Long?,
    monoNowMs: Long = SystemClock.elapsedRealtime(),
    wallNowMs: Long = System.currentTimeMillis()
  ): Long? {
    if (pausedAtWallMs == null) {
      latchedPauseWallMs = null
      latchedPauseMonoMs = null
      return null
    }
    val prevWall = latchedPauseWallMs
    val prevMono = latchedPauseMonoMs
    if (prevWall != null && prevMono != null && pausedAtWallMs == prevWall) {
      return prevMono
    }
    val resolution = resolveMonotonicPauseCutoff(
      wallPausedAtMs = pausedAtWallMs,
      wallNowMs = wallNowMs,
      monoNowMs = monoNowMs,
      sessionWallMinusMonoMs = sessionWallMinusMonoMs,
      sessionStartMonoMs = sessionStartMonoMs
    )
    if (resolution.shouldLatch) {
      latchedPauseWallMs = pausedAtWallMs
      latchedPauseMonoMs = resolution.monotonicCutoffMs
    }
    return resolution.monotonicCutoffMs
  }

  private fun applySensorPause(paused: Boolean, pausedAtMonoMs: Long?) {
    if (!paused) {
      lastAppliedSensorPauseCutoffMonoMs = null
      sensors?.setWorkoutPaused(
        owner = WorkoutSensorOwner.WORKOUT_SESSION,
        paused = false,
        pausedAtMonoMs = null
      )
      return
    }
    val prevCutoff = lastAppliedSensorPauseCutoffMonoMs
    val effectiveCutoff = when {
      pausedAtMonoMs == null -> prevCutoff
      prevCutoff == null -> pausedAtMonoMs
      else -> min(prevCutoff, pausedAtMonoMs)
    }
    lastAppliedSensorPauseCutoffMonoMs = effectiveCutoff
    sensors?.setWorkoutPaused(
      owner = WorkoutSensorOwner.WORKOUT_SESSION,
      paused = true,
      pausedAtMonoMs = effectiveCutoff
    )
  }

  private fun syncRecoveredSensorPauseCutoff(isPaused: Boolean, pausedAtMonoMs: Long?) {
    if (!isPaused || pausedAtMonoMs == null) return
    val prevCutoff = lastAppliedSensorPauseCutoffMonoMs
    if (prevCutoff == null || pausedAtMonoMs < prevCutoff) {
      applySensorPause(paused = true, pausedAtMonoMs = pausedAtMonoMs)
    }
  }

  private fun observeTelemetryStep(nowMs: Long = SystemClock.elapsedRealtime()) {
    val curPlan = _plan.value ?: return
    if (!isWorkoutActive || isLocalFinishPending) return
    val activeEntryId = activeTelemetryExerciseEntryId()
    val isPaused = curPlan.pausedAtMs != null
    val pausedAtMonoMs = resolvePausedAtMonoMs(curPlan.pausedAtMs, monoNowMs = nowMs)
    syncRecoveredSensorPauseCutoff(isPaused = isPaused, pausedAtMonoMs = pausedAtMonoMs)
    sensors?.notifyActiveExerciseChanged(
      WorkoutSensorOwner.WORKOUT_SESSION,
      activeEntryId ?: "workout",
      nowMs
    )
    telemetryAccumulator.onActiveExerciseObserved(
      exerciseEntryId = activeEntryId,
      nowMs = nowMs,
      isPaused = isPaused,
      pausedAtMs = pausedAtMonoMs
    )
  }

  /** keepPart: the same set moved to another place, so its clock runs on. */
  private fun setStepIndex(
    index: Int,
    nowMs: Long = SystemClock.elapsedRealtime(),
    keepPart: Boolean = false
  ) {
    if (keepPart) {
      // The baseline stays with the set.
    } else if (index == 0) {
      _partStartSeconds.value = 0
    } else if (index != _stepIndex.value) {
      _partStartSeconds.value = _elapsedSeconds.value
    }
    _stepIndex.value = index
    observeTelemetryStep(nowMs)
  }

  private fun reconcileWatchAddedExercises(
    prevPlan: ActiveWorkoutPlan?,
    nextPlan: ActiveWorkoutPlan
  ) {
    if (prevPlan != null) {
      for (ex in prevPlan.exercises) {
        if (ex.exerciseEntryId.startsWith("watch_ex_")) {
          unresolvedWatchAddedExercises.putIfAbsent(ex.exerciseEntryId, ex)
        }
      }
    }
    if (prevPlan == null && unresolvedWatchAddedExercises.isEmpty()) return
    val combinedPrev = LinkedHashMap<String, PlannedExercise>()
    if (prevPlan != null) {
      for (ex in prevPlan.exercises) {
        combinedPrev[ex.exerciseEntryId] = ex
      }
    }
    for ((localId, ex) in unresolvedWatchAddedExercises) {
      combinedPrev.putIfAbsent(localId, ex)
    }
    val matches = reconcileRemovedWatchExercises(
      prevExercises = combinedPrev.values.toList(),
      nextExercises = nextPlan.exercises,
      baselineServerIdsByLocal = localExerciseBaselineServerIds,
      alreadyMatchedServerIds = reconciledServerIds,
      strictWatchAddCorrelation = nextPlan.supportsWatchAddEntryId
    )
    for ((localId, serverId) in matches) {
      telemetryAccumulator.reconcileExerciseEntryId(localId, serverId)
      if (restTelemetryExerciseEntryId == localId) {
        restTelemetryExerciseEntryId = serverId
      }
      if (pendingPhoneCompletedExerciseId == localId) {
        pendingPhoneCompletedExerciseId = serverId
      }
      localExerciseBaselineServerIds.remove(localId)
      unresolvedWatchAddedExercises.remove(localId)
      reconciledServerIds.add(serverId)
    }
  }

  private fun scheduleDirectTelemetryRetryLocked() {
    val idx = min(directTelemetryRetryAttempts, DIRECT_TELEMETRY_RETRY_DELAYS_MS.lastIndex)
    val delayMs = DIRECT_TELEMETRY_RETRY_DELAYS_MS[idx]
    directTelemetryRetryAttempts += 1
    directTelemetryRetryJob?.cancel()
    directTelemetryRetryJob = scope.launch(Dispatchers.IO) {
      delay(delayMs)
      directTelemetryIoMutex.withLock {
        flushPendingDirectFinishTelemetryLocked()
      }
    }
  }

  private fun ensurePendingDeferredPlansHydratedLocked() {
    if (pendingDeferredPlansHydrated) return
    pendingDeferredPlansHydrated = true
    val restored = deserializePendingResolutionPlans(
      deferredResolutionPlansPrefs.getString(KEY_PENDING_DEFERRED_PLANS, null)
    )
    for ((sid, plan) in restored) {
      if (!pendingDeferredResolutionPlans.containsKey(sid)) {
        // Rebase hydrated plan seq to 0L so the first fresh plan in the new
        // process (`seq = 1L`) is never rejected behind a prior process's seq.
        pendingDeferredResolutionPlans[sid] = rebaseHydratedResolutionPlan(plan)
        latestDeferredPlanSeqBySession.putIfAbsent(sid, 0L)
      }
    }
    while (pendingDeferredResolutionPlans.size > MAX_PENDING_RESOLUTION_PLANS) {
      val oldestKey = pendingDeferredResolutionPlans.keys.firstOrNull() ?: break
      pendingDeferredResolutionPlans.remove(oldestKey)
    }
  }

  private fun persistPendingDeferredPlansLocked(): Boolean {
    val encoded = serializePendingResolutionPlans(pendingDeferredResolutionPlans)
    val ok = commitPrefsStringOrRollback(
      deferredResolutionPlansPrefs,
      KEY_PENDING_DEFERRED_PLANS,
      encoded
    )
    pendingDeferredPlansDirty = !ok
    return ok
  }

  private suspend fun flushPendingDirectFinishTelemetryLocked() {
    pendingFinishTelemetry.ensureHydrated()
    deferredWatchTelemetry.ensureHydrated()
    ensurePendingDeferredPlansHydratedLocked()
    val currentGen = checkInStore?.currentAccountGeneration() ?: 0L
    val activeOwner = checkInStore?.activeOwnerId()?.trim().orEmpty()
    val ownerFilter = activeOwner.takeIf { it.isNotEmpty() }
    pendingFinishTelemetry.pruneRetired(currentGen, ownerFilter)
    // Prune stale retired deferred entries before retrying `retain(...)` so retired sessions
    // loaded after restart do not permanently occupy bounded deferred slots.
    deferredWatchTelemetry.pruneStaleForActiveAccount(currentGen, ownerFilter)
    if (pendingFinishTelemetry.hasDirtyPersistence()) {
      pendingFinishTelemetry.retryPersistence()
    }
    if (deferredWatchTelemetry.hasDirtyPersistence()) {
      deferredWatchTelemetry.retryPersistence()
    }
    val waitingRef = pendingLocalFinishRef
    if (waitingRef != null && pendingFinishTelemetry.isDurablyPersisted(waitingRef.first)) {
      scope.launch {
        completePendingLocalFinishIfMatching(
          captureToken = waitingRef.second,
          snapshotId = waitingRef.first
        )
      }
    }
    val prunedPlans = pendingDeferredResolutionPlans.entries.removeIf { (_, plan) ->
      plan.accountGen < currentGen ||
        (plan.accountGen == currentGen &&
          activeOwner.isNotEmpty() &&
          plan.ownerId.isNotEmpty() &&
          plan.ownerId != activeOwner)
    }
    if (prunedPlans || pendingDeferredPlansDirty) {
      persistPendingDeferredPlansLocked()
    }
    fun isSnapshotStillActive(snap: PendingFinishTelemetryStore.Snapshot): Boolean {
      if (!pendingFinishTelemetry.contains(snap.snapshotId)) return false
      val liveGen = checkInStore?.currentAccountGeneration() ?: 0L
      if (snap.accountGen != liveGen) return false
      val liveOwner = checkInStore?.activeOwnerId()?.trim().orEmpty()
      if (liveOwner.isNotEmpty() && snap.ownerId.isNotEmpty() && snap.ownerId != liveOwner) {
        return false
      }
      return true
    }
    val transport = session
    val blockedDeferredSessionIds = HashSet<String>()
    for (snapshot in pendingFinishTelemetry.listDurable()) {
      if (!isSnapshotStillActive(snapshot)) continue
      val targetOwner = snapshot.ownerId.ifEmpty { activeOwner }
      if (snapshot.remainingSummaries.isNotEmpty() && transport != null && targetOwner.isNotEmpty()) {
        val acceptedIds = transport.submitDirectWatchTelemetry(
          batches = snapshot.remainingSummaries,
          expectedOwnerId = targetOwner,
          expectedAccountGen = snapshot.accountGen
        )
        if (acceptedIds.isNotEmpty() && pendingFinishTelemetry.contains(snapshot.snapshotId)) {
          pendingFinishTelemetry.markSummariesAccepted(snapshot.snapshotId, acceptedIds)
        }
      }
      if (!isSnapshotStillActive(snapshot)) continue
      if (snapshot.unresolved.isNotEmpty() && !snapshot.unresolvedRetained) {
        val retainedOk = deferredWatchTelemetry.retain(
          sessionId = snapshot.sessionId,
          planExercises = snapshot.planExercises,
          unresolved = snapshot.unresolved,
          baselineServerIdsByLocal = snapshot.baselineServerIdsByLocal,
          alreadyMatchedServerIds = snapshot.alreadyMatchedServerIds,
          ownerId = snapshot.ownerId,
          accountGen = snapshot.accountGen
        )
        if (retainedOk) {
          if (!pendingFinishTelemetry.contains(snapshot.snapshotId)) {
            deferredWatchTelemetry.removeSession(snapshot.sessionId)
            continue
          }
          val markedOk = pendingFinishTelemetry.markUnresolvedRetained(snapshot.snapshotId)
          if (!markedOk) {
            blockedDeferredSessionIds.add(snapshot.sessionId)
          }
        }
      }
      if (!isSnapshotStillActive(snapshot)) continue
      val stop = snapshot.stopIntent
      if (stop != null && transport != null && targetOwner.isNotEmpty()) {
        val stopPayload = OutboundPayloads.workoutStop(
          sessionId = snapshot.sessionId,
          completedSets = stop.completedSets,
          ownerId = targetOwner,
          allowDetachedSync = true,
          finishedAtMs = stop.finishedAtMs,
          elapsedSeconds = stop.elapsedSeconds,
          clientId = stop.stopClientId
        )
        val stopAccepted = transport.submitDirectWorkoutStop(
          payload = stopPayload,
          expectedOwnerId = targetOwner,
          expectedAccountGen = snapshot.accountGen
        )
        if (stopAccepted) {
          if (pendingFinishTelemetry.contains(snapshot.snapshotId)) {
            pendingFinishTelemetry.markStopDispatched(snapshot.snapshotId)
          }
        }
      }
    }
    resolvePendingDeferredPlansLocked(
      currentGen = currentGen,
      activeOwner = activeOwner,
      transport = transport,
      blockedDeferredSessionIds = blockedDeferredSessionIds
    )
    // Replay any already-frozen persisted planned batches even if `pendingDeferredResolutionPlans`
    // is empty after a process restart, while still respecting uncommitted finish-side handoffs.
    if (!pendingFinishTelemetry.hasDirtyPersistence() && transport != null && activeOwner.isNotEmpty()) {
      val persistedPlans = deferredWatchTelemetry.listPersistedPlannedResolutions(
        ownerId = ownerFilter,
        accountGen = currentGen
      )
      for ((plannedSessionId, persistedPlan) in persistedPlans) {
        if (plannedSessionId in blockedDeferredSessionIds) continue
        val hasUnretainedFinish = pendingFinishTelemetry.listAll().any { snap ->
          snap.sessionId == plannedSessionId &&
            snap.accountGen == currentGen &&
            (activeOwner.isEmpty() || snap.ownerId.isEmpty() || snap.ownerId == activeOwner) &&
            !snap.unresolvedRetained &&
            snap.unresolved.isNotEmpty()
        }
        if (hasUnretainedFinish) continue
        val acceptedIds = transport.submitDirectWatchTelemetry(
          batches = persistedPlan.batches,
          expectedOwnerId = persistedPlan.ownerId.ifEmpty { activeOwner },
          expectedAccountGen = persistedPlan.accountGen
        )
        if (acceptedIds.isNotEmpty()) {
          deferredWatchTelemetry.commitResolution(
            sessionId = plannedSessionId,
            planned = persistedPlan,
            acceptedClientIds = acceptedIds
          )
        }
      }
    }
    if (
      !pendingFinishTelemetry.isEmpty() ||
      pendingFinishTelemetry.hasDirtyPersistence() ||
      deferredWatchTelemetry.hasDirtyPersistence() ||
      deferredWatchTelemetry.hasPersistedPlannedBatches() ||
      pendingDeferredResolutionPlans.isNotEmpty() ||
      pendingDeferredPlansDirty
    ) {
      scheduleDirectTelemetryRetryLocked()
    } else {
      directTelemetryRetryAttempts = 0
      directTelemetryRetryJob?.cancel()
      directTelemetryRetryJob = null
    }
  }

  private suspend fun resolvePendingDeferredPlansLocked(
    currentGen: Long,
    activeOwner: String,
    transport: WearSessionTransport?,
    blockedDeferredSessionIds: Set<String> = emptySet()
  ) {
    if (pendingDeferredResolutionPlans.isEmpty()) return
    val ownerFilter = activeOwner.takeIf { it.isNotEmpty() }
    var plansModified = false
    fun hasUnretainedFinishSnapshot(targetSessionId: String): Boolean =
      pendingFinishTelemetry.listAll().any { snap ->
        snap.sessionId == targetSessionId &&
          snap.accountGen == currentGen &&
          (activeOwner.isEmpty() || snap.ownerId.isEmpty() || snap.ownerId == activeOwner) &&
          !snap.unresolvedRetained &&
          snap.unresolved.isNotEmpty()
      }
    for ((sessionId, plan) in pendingDeferredResolutionPlans.entries.toList()) {
      if (plan.accountGen != currentGen) continue
      if (activeOwner.isNotEmpty() && plan.ownerId.isNotEmpty() && plan.ownerId != activeOwner) {
        pendingDeferredResolutionPlans.remove(sessionId)
        plansModified = true
        continue
      }
      var keepPlanForRetry = false
      val finishDirty = pendingFinishTelemetry.hasDirtyPersistence()
      val hasUnretainedFinish = hasUnretainedFinishSnapshot(plan.sessionId)
      val blockDeferredPlanForSession =
        finishDirty ||
          plan.sessionId in blockedDeferredSessionIds ||
          hasUnretainedFinish
      if (blockDeferredPlanForSession) {
        if (
          finishDirty ||
          plan.sessionId in blockedDeferredSessionIds ||
          deferredWatchTelemetry.hasPending(plan.sessionId)
        ) {
          keepPlanForRetry = true
        }
      } else {
        val planned = deferredWatchTelemetry.planResolution(
          sessionId = plan.sessionId,
          nextExercises = plan.exercises,
          ownerId = ownerFilter,
          accountGen = currentGen,
          strictWatchAddCorrelation = plan.supportsWatchAddEntryId
        )
        if (planned.persistenceFailed) {
          keepPlanForRetry = true
        }
        if (planned.batches.isNotEmpty()) {
          if (transport != null && activeOwner.isNotEmpty()) {
            val acceptedIds = transport.submitDirectWatchTelemetry(
              batches = planned.batches,
              expectedOwnerId = planned.ownerId.ifEmpty { activeOwner },
              expectedAccountGen = planned.accountGen
            )
            val commitOk = deferredWatchTelemetry.commitResolution(
              sessionId = plan.sessionId,
              planned = planned,
              acceptedClientIds = acceptedIds
            )
            if (!commitOk || acceptedIds.size < planned.batches.size) {
              keepPlanForRetry = true
            }
          } else {
            keepPlanForRetry = true
          }
        }
      }
      // Fallback if `retain` still failed to commit to SharedPreferences for this session
      // while the plan update already carries the server UUIDs (only when finish persistence is
      // clean and this session has no deferred entries waiting on finish-side retirement).
      if (
        !finishDirty &&
        plan.sessionId !in blockedDeferredSessionIds &&
        !deferredWatchTelemetry.hasPending(plan.sessionId)
      ) {
        val nextIds = plan.exercises.map { it.exerciseEntryId }.toSet()
        for (snapshot in pendingFinishTelemetry.listDurable()) {
          if (!pendingFinishTelemetry.contains(snapshot.snapshotId)) continue
          if (snapshot.sessionId != plan.sessionId || snapshot.unresolvedRetained || snapshot.unresolved.isEmpty()) {
            continue
          }
          if (snapshot.accountGen != currentGen) continue
          if (activeOwner.isNotEmpty() && snapshot.ownerId.isNotEmpty() && snapshot.ownerId != activeOwner) {
            continue
          }
          val namesById = snapshot.planExercises.associate { it.exerciseEntryId to it.name }
          val exerciseIdsById = snapshot.planExercises.associate { it.exerciseEntryId to it.exerciseId }
          val fallbackServerIds = snapshot.planExercises
            .map { it.exerciseEntryId }
            .filter { WatchTelemetryPayloadBuilder.isValidUuid(it) }
            .toSet()
          val unresolvedByLocal = snapshot.unresolved.associateBy { it.localExerciseEntryId }
          val removedLocal = snapshot.unresolved
            .filter { !nextIds.contains(it.localExerciseEntryId) }
            .map {
              ReconciliationExerciseCandidate(
                entryId = it.localExerciseEntryId,
                name = namesById[it.localExerciseEntryId] ?: "",
                exerciseId = exerciseIdsById[it.localExerciseEntryId]
              )
            }
          if (removedLocal.isEmpty()) continue
          val baselines = removedLocal.associate { candidate ->
            candidate.entryId to ((snapshot.baselineServerIdsByLocal[candidate.entryId] ?: fallbackServerIds) + snapshot.alreadyMatchedServerIds)
          }
          val candidateServer = plan.exercises
            .filter { ex ->
              WatchTelemetryPayloadBuilder.isValidUuid(ex.exerciseEntryId) &&
                !snapshot.alreadyMatchedServerIds.contains(ex.exerciseEntryId) &&
                baselines.values.any { base -> !base.contains(ex.exerciseEntryId) }
            }
            .map { ReconciliationExerciseCandidate(it.exerciseEntryId, it.name, it.exerciseId) }
          val matches = matchReconciledWatchExercisesByIdentity(
            prevLocal = removedLocal,
            candidateServer = candidateServer,
            baselineServerIdsByLocal = baselines,
            strictWatchAddCorrelation = plan.supportsWatchAddEntryId
          )
          if (matches.isEmpty()) continue
          val directBatches = matches.mapNotNull { (localId, serverId) ->
            val item = unresolvedByLocal[localId] ?: return@mapNotNull null
            HeartRateBatch(
              clientId = item.clientId,
              sessionId = snapshot.sessionId,
              exerciseEntryId = serverId,
              samples = item.samples,
              activeEnergyKcal = item.activeEnergyKcal,
              durationMinutes = item.durationMinutes,
              allowDetachedSync = true,
              ownerId = snapshot.ownerId.takeIf { it.isNotEmpty() }
            ) to serverId
          }
          if (directBatches.isEmpty()) continue
          if (!pendingFinishTelemetry.contains(snapshot.snapshotId)) continue
          if (transport != null && activeOwner.isNotEmpty()) {
            val acceptedIds = transport.submitDirectWatchTelemetry(
              batches = directBatches.map { it.first },
              expectedOwnerId = snapshot.ownerId.ifEmpty { activeOwner },
              expectedAccountGen = snapshot.accountGen
            )
            if (acceptedIds.isNotEmpty() && pendingFinishTelemetry.contains(snapshot.snapshotId)) {
              val matchedIds = directBatches
                .filter { it.first.clientId in acceptedIds }
                .mapTo(HashSet()) { it.second }
              val markedDirectOk = pendingFinishTelemetry.markUnresolvedDirectlyAccepted(
                snapshotId = snapshot.snapshotId,
                acceptedClientIds = acceptedIds,
                matchedServerIds = matchedIds
              )
              if (!markedDirectOk) {
                keepPlanForRetry = true
              }
            }
            if (acceptedIds.size < directBatches.size) {
              keepPlanForRetry = true
            }
          } else {
            keepPlanForRetry = true
          }
        }
      }
      if (hasUnretainedFinishSnapshot(plan.sessionId)) {
        keepPlanForRetry = true
      }
      if (!keepPlanForRetry) {
        pendingDeferredResolutionPlans.remove(sessionId)
        plansModified = true
      }
    }
    if (plansModified) {
      persistPendingDeferredPlansLocked()
    }
  }

  fun retryPendingDirectTelemetry() {
    scope.launch(Dispatchers.IO) {
      directTelemetryIoMutex.withLock {
        directTelemetryRetryAttempts = 0
        flushPendingDirectFinishTelemetryLocked()
      }
    }
  }

  private fun resolveDeferredWatchTelemetry(incoming: ActiveWorkoutPlan) {
    val capturedGen = checkInStore?.currentAccountGeneration() ?: 0L
    val capturedOwner = checkInStore?.activeOwnerId()?.trim().orEmpty()
    val planSeq = deferredPlanSeqCounter.incrementAndGet()
    scope.launch(Dispatchers.IO) {
      directTelemetryIoMutex.withLock {
        val currentGen = checkInStore?.currentAccountGeneration() ?: 0L
        val activeOwner = checkInStore?.activeOwnerId()?.trim().orEmpty()
        if (capturedGen != currentGen) return@withLock
        if (capturedOwner.isNotEmpty() && activeOwner.isNotEmpty() && capturedOwner != activeOwner) {
          return@withLock
        }
        val latestSeq = latestDeferredPlanSeqBySession[incoming.sessionId] ?: 0L
        if (planSeq < latestSeq) {
          return@withLock
        }
        latestDeferredPlanSeqBySession[incoming.sessionId] = planSeq
        while (latestDeferredPlanSeqBySession.size > MAX_PENDING_RESOLUTION_PLANS * 4) {
          val oldestKey = latestDeferredPlanSeqBySession.keys.firstOrNull() ?: break
          latestDeferredPlanSeqBySession.remove(oldestKey)
        }
        pendingFinishTelemetry.ensureHydrated()
        deferredWatchTelemetry.ensureHydrated()
        ensurePendingDeferredPlansHydratedLocked()
        val hasPendingForSession = deferredWatchTelemetry.hasPending(incoming.sessionId) ||
          pendingFinishTelemetry.listAll().any {
            it.sessionId == incoming.sessionId && !it.unresolvedRetained && it.unresolved.isNotEmpty()
          }
        if (hasPendingForSession) {
          val existingSeq = pendingDeferredResolutionPlans[incoming.sessionId]?.seq ?: 0L
          if (planSeq >= existingSeq) {
            pendingDeferredResolutionPlans[incoming.sessionId] = PendingResolutionPlan(
              sessionId = incoming.sessionId,
              ownerId = capturedOwner.ifEmpty { activeOwner },
              accountGen = capturedGen,
              exercises = incoming.exercises,
              seq = planSeq,
              supportsWatchAddEntryId = incoming.supportsWatchAddEntryId
            )
            while (pendingDeferredResolutionPlans.size > MAX_PENDING_RESOLUTION_PLANS) {
              val oldestKey = pendingDeferredResolutionPlans.keys.firstOrNull() ?: break
              pendingDeferredResolutionPlans.remove(oldestKey)
            }
            persistPendingDeferredPlansLocked()
            directTelemetryRetryAttempts = 0
          }
        }
        if (
          hasPendingForSession ||
          !pendingFinishTelemetry.isEmpty() ||
          pendingFinishTelemetry.hasDirtyPersistence() ||
          deferredWatchTelemetry.hasDirtyPersistence() ||
          deferredWatchTelemetry.hasPersistedPlannedBatches() ||
          pendingDeferredResolutionPlans.isNotEmpty() ||
          pendingDeferredPlansDirty
        ) {
          flushPendingDirectFinishTelemetryLocked()
        }
      }
    }
  }

  val isWorkoutActive: Boolean
    get() = _phase.value != Phase.IDLE && _phase.value != Phase.COMPLETED && _phase.value != Phase.ASKING_PRESET_UPDATE

  val isResting: Boolean
    get() = _phase.value == Phase.REST

  val weightUnit: WeightUnit
    get() = checkInStore?.unit?.value ?: WeightUnit.KG

  val usesMiles: Boolean
    get() = checkInStore?.watchContext?.value?.distanceUnit == "mi"

  /**
   * What an open number sheet must still match when it saves: the set and the units, read live,
   * because the phone can change any of them before the sheet is drawn again.
   */
  fun sheetTarget(setId: String? = currentStep?.setId): Triple<String?, WeightUnit, Boolean> =
    Triple(setId, weightUnit, usesMiles)

  private fun usesNewWorkoutView(): Boolean =
    checkInStore?.watchContext?.value?.effectiveNewWorkout == true

  private fun countdownSeconds(): Int =
    if (usesNewWorkoutView()) {
      checkInStore?.watchContext?.value?.effectiveWorkoutCountdown ?: 0
    } else {
      0
    }

  private fun holdCountdownEnabled(): Boolean =
    checkInStore?.watchContext?.value?.effectiveHoldCountdown != false

  fun activeDemoKeys(): Set<String> =
    _plan.value?.exercises?.mapNotNull { it.imageKey }?.toSet().orEmpty()

  fun isCompleted(step: WorkoutStep): Boolean = completedSetIds.contains(step.setId)

  val loggedSteps: List<WorkoutStep>
    get() {
      val byId = _steps.value.associateBy { it.setId }
      return _loggedSetOrder.value.mapNotNull { byId[it] }
    }

  val upcomingExercises: List<WorkoutStep>
    get() {
      val cur = currentStep
      val currentId = cur?.exerciseEntryId
      val currentRun = cur?.supersetRun
      val seen = HashSet<String>()
      val startIdx = min(_stepIndex.value, _steps.value.size)
      return _steps.value.drop(startIdx).filter { step ->
        step.exerciseEntryId != currentId &&
          (currentRun == null || step.supersetRun != currentRun) &&
          !isCompleted(step) &&
          seen.add(step.exerciseEntryId)
      }
    }

  fun exercisePosition(step: WorkoutStep): Pair<Int, Int> {
    var blocks = 0
    var mine = 0
    var prevRun: Int? = null
    for (ex in _plan.value?.exercises.orEmpty()) {
      if (ex.supersetRun == null || ex.supersetRun != prevRun) blocks += 1
      prevRun = ex.supersetRun
      if (ex.exerciseEntryId == step.exerciseEntryId) mine = blocks
    }
    return max(mine, 1) to max(blocks, 1)
  }

  fun supersetBadge(step: WorkoutStep): String? {
    val run = step.supersetRun ?: return null
    val members = ActiveWorkoutPlan.adjacentSupersetRuns(_plan.value?.exercises.orEmpty())
      .firstOrNull { group -> group.any { it.exerciseEntryId == step.exerciseEntryId } }
      ?: return null
    val place = members.indexOfFirst { it.exerciseEntryId == step.exerciseEntryId }
    if (place < 0) return null
    val letter = ('A'.code + abs(run) % 26).toChar()
    return "$letter${place + 1}"
  }

  fun supersetPartnerNext(step: WorkoutStep): String? {
    val all = _steps.value
    val idx = all.indexOfFirst { it.setId == step.setId }
    if (idx < 0 || idx + 1 >= all.size) return null
    val run = step.supersetRun ?: return null
    val next = all[idx + 1]
    if (next.supersetRun != run || next.exerciseEntryId == step.exerciseEntryId) return null
    return supersetBadge(next)
  }

  fun completedSetCount(exerciseEntryId: String): Int =
    _steps.value.count { it.exerciseEntryId == exerciseEntryId && isCompleted(it) }

  fun isExerciseComplete(exercise: PlannedExercise): Boolean =
    exercise.sets.isNotEmpty() && exercise.sets.all { completedSetIds.contains(it.setId) }

  fun restAfterCurrentSet(): Int {
    val step = currentStep ?: return 0
    val all = _steps.value
    val nextIdx = RestRule.nextIndex(
      afterLogging = _stepIndex.value,
      isDone = all.map { isCompleted(it) }
    ) ?: return 0
    return RestRule.restAfter(step.toRestStepFacts(), all[nextIdx].toRestStepFacts())
  }

  // ---- Counted reps (#2758) ----

  private val _suggestedReps = MutableStateFlow<Map<String, Int>>(emptyMap())
  val suggestedRepsFlow: StateFlow<Map<String, Int>> = _suggestedReps.asStateFlow()
  /** Sets whose reps the phone changed after arming; the wrist leaves them. */
  private val phoneRepsSetIds = mutableSetOf<String>()

  /** The set whose wrist movement is being read now, or null. */
  private val _countingSetId = MutableStateFlow<String?>(null)
  val countingSetIdFlow: StateFlow<String?> = _countingSetId.asStateFlow()

  fun setCountingSetId(setId: String?) {
    _countingSetId.value = setId
  }

  fun isWorkoutPaused(): Boolean = _plan.value?.pausedAtMs != null

  /** Drops a count that no longer covers the whole set. */
  fun clearSuggestedReps(setId: String) {
    if (!_suggestedReps.value.containsKey(setId)) return
    _suggestedReps.value = _suggestedReps.value - setId
    val step = currentStep?.takeIf { it.setId == setId } ?: return
    _draftReps.value = (step.targetReps ?: 10.0).roundToInt()
  }

  /**
   * The set whose reps the watch should be counting now: the open one, when the
   * phone asked for counting and nobody has typed a number yet.
   */
  fun repCountingSetId(): String? {
    if (_phase.value != Phase.ACTIVE_SET) return null
    val step = currentStep ?: return null
    if (step.timed || step.carry || isCompleted(step)) return null
    if (_setValues.value[step.setId]?.reps != null) return null
    val exercise = _plan.value?.exercises?.firstOrNull { it.exerciseEntryId == step.exerciseEntryId }
    return if (exercise?.countReps == true) step.setId else null
  }

  /** The set to record and its movement: a swapped exercise is a new one. */
  fun repCountingSetIds(): Flow<Pair<String, String>?> =
    combine(
      combine(_phase, _steps, _stepIndex, _completedSetIds, _setValues) { _, _, _, _, _ -> },
      _plan
    ) { _, _ -> repRecordingSetId()?.let { it to currentStep?.exerciseName.orEmpty() } }
      .distinctUntilChanged()

  /**
   * The set to record now. Unlike counting, this includes the rest before it,
   * so reps begun early are not lost.
   */
  fun repRecordingSetId(): String? {
    if (_phase.value != Phase.ACTIVE_SET && _phase.value != Phase.REST) return null
    val step = currentStep ?: return null
    if (step.timed || step.carry || isCompleted(step)) return null
    val exercise = _plan.value?.exercises?.firstOrNull { it.exerciseEntryId == step.exerciseEntryId }
    return if (exercise?.countReps == true) step.setId else null
  }

  /** A counted number for the open set. It is only a suggestion: a typed number wins. */
  fun suggestReps(reps: Int, setId: String) {
    if (isLocalFinishPending || repCountingSetId() != setId || setId in phoneRepsSetIds) return
    val planned = currentStep?.targetReps
    if (planned != null && planned > 0 && reps > planned * 2 + 2) return
    _suggestedReps.value = _suggestedReps.value + (setId to reps)
    _draftReps.value = reps
  }

  /** True while the wrist is listening for this set and no number is typed. */
  fun isCountingReps(countingSetId: String?, setId: String): Boolean =
    countingSetId == setId && _setValues.value[setId]?.reps == null && setId !in phoneRepsSetIds

  fun isRepsSuggested(setId: String): Boolean =
    _setValues.value[setId]?.reps == null && _suggestedReps.value.containsKey(setId)

  fun valuesFor(step: WorkoutStep): SetValues {
    val override = _setValues.value[step.setId]
    return SetValues(
      weightKg = override?.weightKg ?: step.targetWeightKg,
      reps = override?.reps ?: _suggestedReps.value[step.setId]?.toDouble() ?: step.targetReps,
      durationSec = override?.durationSec ?: step.targetDurationSec,
      previousDurationSec = override?.previousDurationSec ?: step.previousDurationSec,
      distanceKm = override?.distanceKm ?: step.targetDistanceKm
    )
  }

  fun setValue(
    setId: String,
    weightKg: Double? = null,
    reps: Double? = null,
    distanceKm: Double? = null,
    notifyPhone: Boolean = true
  ) {
    if (isLocalFinishPending) return
    val prev = _setValues.value[setId] ?: SetValues()
    val updated = prev.copy(
      weightKg = weightKg ?: prev.weightKg,
      reps = reps ?: prev.reps,
      distanceKm = distanceKm ?: prev.distanceKm
    )
    _setValues.value = _setValues.value + (setId to updated)
    if (currentStep?.setId == setId) {
      weightKg?.let { _draftWeight.value = weightUnit.displayedFromKg(it) }
      reps?.let { _draftReps.value = it.roundToInt() }
      distanceKm?.let { _draftDistanceKm.value = it }
    }
    if (completedSetIds.contains(setId)) {
      recalculateTotalVolume()
      unconfirmedCompletions[setId]?.let { existing ->
        unconfirmedCompletions[setId] = existing.copy(
          weightKg = weightKg ?: existing.weightKg,
          reps = reps ?: existing.reps,
          distanceKm = distanceKm ?: existing.distanceKm
        )
      }
    }
    if (notifyPhone && (weightKg != null || reps != null || distanceKm != null)) {
      val curPlan = _plan.value ?: return
      session?.sendMessageOrQueue(
        OutboundPayloads.workoutEdit(
          sessionId = curPlan.sessionId,
          clientId = UUID.randomUUID().toString(),
          action = WorkoutEditAction.SetValuesEdit(
            setId = setId,
            weightKg = weightKg,
            reps = reps,
            distanceKm = distanceKm,
            atMs = System.currentTimeMillis(),
            armedAtMs = curPlan.armedAtMs
          )
        ),
        "workoutEdit"
      )
    }
  }

  private fun recalculateTotalVolume() {
    var vol = 0.0
    for (step in _steps.value) {
      if (!completedSetIds.contains(step.setId) || step.timed) continue
      val v = valuesFor(step)
      val w = v.weightKg
      val r = v.reps
      if (w != null && w > 0.0 && r != null && r > 0.0) {
        vol += w * r
      }
    }
    totalVolumeKg = vol
  }

  fun requestStartPreset(presetId: String) {
    if (_startingPresetId.value != null) return
    val requestToken = presetStartRequestSeq.incrementAndGet()
    _startingPresetId.value = presetId
    _startErrorMessage.value = null
    startTimeoutJob?.cancel()
    val serverId = checkInStore?.activeOwnerId()
    session?.sendWorkoutStartRequest(
      OutboundPayloads.workoutStartRequest(presetId, serverId)
    ) { delivered ->
      scope.launch {
        if (
          !delivered &&
          shouldApplyPresetStartResult(
            requestToken = requestToken,
            currentToken = presetStartRequestSeq.get(),
            activeStartingPresetId = _startingPresetId.value,
            expectedPresetId = presetId
          )
        ) {
          _startingPresetId.value = null
          _startErrorMessage.value = context.getString(R.string.workout_error_phone_unreachable)
          Haptics.failure()
        }
      }
    }
    startTimeoutJob = scope.launch {
      delay(12000)
      if (
        shouldApplyPresetStartResult(
          requestToken = requestToken,
          currentToken = presetStartRequestSeq.get(),
          activeStartingPresetId = _startingPresetId.value,
          expectedPresetId = presetId
        ) && _phase.value == Phase.IDLE
      ) {
        _startingPresetId.value = null
        _startErrorMessage.value = context.getString(R.string.workout_error_start_failed)
        Haptics.failure()
      }
    }
  }

  fun clearStartError() {
    _startErrorMessage.value = null
  }

  private fun recordSessionArmedAt(sessionId: String, armedAtMs: Long) {
    if (sessionId.isBlank()) return
    if (latestArmedAtBySession.size >= 32 && !latestArmedAtBySession.containsKey(sessionId)) {
      latestArmedAtBySession.clear()
    }
    latestArmedAtBySession[sessionId] = armedAtMs
  }

  internal fun currentArmedAtMs(sessionId: String): Long? {
    if (sessionId.isBlank()) return null
    val active = _plan.value
    if (active != null && active.sessionId == sessionId && active.armedAtMs != null) {
      return active.armedAtMs
    }
    return latestArmedAtBySession[sessionId]
  }

  fun startOrUpdatePlan(incoming: ActiveWorkoutPlan) {
    presetStartRequestSeq.incrementAndGet()
    startTimeoutJob?.cancel()
    _startingPresetId.value = null
    _startErrorMessage.value = null

    val prevPlan = _plan.value
    val isSameSession = prevPlan?.sessionId == incoming.sessionId && _phase.value != Phase.IDLE
    val prevStepId = currentStep?.setId
    val startedDirectOnWatch = (isSameSession && prevPlan?.startedDirectOnWatch == true) ||
      incoming.startedDirectOnWatch
    val normalizedIncoming = incoming.copy(
      exercises = ActiveWorkoutPlan.normalizedSupersetExercises(incoming.exercises),
      startedDirectOnWatch = startedDirectOnWatch
    )
    normalizedIncoming.armedAtMs?.let { armed ->
      recordSessionArmedAt(normalizedIncoming.sessionId, armed)
    }
    resolveDeferredWatchTelemetry(normalizedIncoming)
    if (isSameSession && isLocalFinishPending) {
      return
    }
    _plan.value = normalizedIncoming

    if (!isSameSession) {
      targetRevision = Double.NEGATIVE_INFINITY
      targetOverrides = emptyMap()
    }
    val builtSteps = applyTargetOverrides(flattenSteps(normalizedIncoming))
    // A swapped exercise keeps its set ids; a count of the old movement must
    // not follow them.
    val names = builtSteps.associate { it.setId to it.exerciseName }
    val swapped = _steps.value.filter { names[it.setId] != it.exerciseName }.map { it.setId }
    _suggestedReps.value = _suggestedReps.value - swapped.toSet()
    _steps.value = builtSteps
    demoStore?.prune(activeDemoKeys())

    if (!isSameSession) {
      cancelGetReady()
      clearHold()
      clearStopwatch()
      restCues.cancel()
      restTimerJob?.cancel()
      startedAtMs = incoming.startedAtMs ?: System.currentTimeMillis()
      _workoutStartedAtMs.value = startedAtMs
      restEndsAtMs = 0L
      restSkippedAtMs = null
      lastPhoneRest = null
      _restRemainingSeconds.value = 0
      _restDurationSeconds.value = 0
      _restEndsAtMs.value = null
      _restPausedRemaining.value = null
      clearPendingRpeQueue()
      _setValues.value = emptyMap()
      _suggestedReps.value = emptyMap()
      phoneRepsSetIds.clear()
      completedSetIds.clear()
      wristLoggedSetIds.clear()
      phoneConfirmedSetIds.clear()
      pendingUnlogs.clear()
      unconfirmedCompletions.clear()
      celebratedPrSetIds.clear()
      celebratedPrSetIds.addAll(incoming.prSetIds)
      _completedSetIds.value = emptySet()
      _loggedSetOrder.value = emptyList()
      hrReadings.clear()
      totalVolumeKg = 0.0
      planModifiedOnWatch = false
      _completedSetsCount.value = 0
      _activeCalories.value = 0.0
      _completedSummary.value = null
      _prBannerExercise.value = null
      _prBannerSetId.value = null
      _activePrBanner.value = null
      _stepIndex.value = 0
      _partStartSeconds.value = 0
      pendingLocalFinish = null
      pendingLocalFinishRef = null
      _localFinishStatus.value = LocalFinishStatus.NONE
      restTelemetryExerciseEntryId = null
      pendingPhoneCompletedExerciseId = null
      pendingPhoneCompletedSetId = null
      activeRestStartedAtMs = null
      latchedPauseWallMs = null
      latchedPauseMonoMs = null
      lastAppliedSensorPauseCutoffMonoMs = null
      _phase.value = Phase.ACTIVE_SET
      checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WORKOUT_SESSION, true)
      localExerciseBaselineServerIds.clear()
      unresolvedWatchAddedExercises.clear()
      reconciledServerIds.clear()
      val startWallMs = System.currentTimeMillis()
      val monoStartMs = SystemClock.elapsedRealtime()
      sessionStartMonoMs = monoStartMs
      sessionWallMinusMonoMs = startWallMs - monoStartMs
      lastAppliedSensorPauseCutoffMonoMs = resolvePausedAtMonoMs(
        pausedAtWallMs = normalizedIncoming.pausedAtMs,
        monoNowMs = monoStartMs,
        wallNowMs = startWallMs
      )
      telemetryAccumulator.startSession(
        sessionId = normalizedIncoming.sessionId,
        activeExerciseEntryId = activeTelemetryExerciseEntryId(),
        startedAtMs = monoStartMs,
        isPaused = normalizedIncoming.pausedAtMs != null
      )
      val boundSessionId = normalizedIncoming.sessionId
      val boundCaptureToken = telemetryAccumulator.currentCaptureToken()
      seedDraftsForCurrentStep()
      startTicker()
      sensors?.startWorkoutSensors(
        owner = WorkoutSensorOwner.WORKOUT_SESSION,
        sessionId = normalizedIncoming.sessionId,
        exerciseEntryIdProvider = { activeTelemetryExerciseEntryId() ?: "workout" },
        enableGps = false,
        suppressPhoneBridgeBatches = normalizedIncoming.startedDirectOnWatch,
        shouldDropPhoneBridgeExercise = { exerciseEntryId ->
          telemetryAccumulator.isExerciseRetiredForCapture(exerciseEntryId, boundCaptureToken)
        },
        initialPaused = normalizedIncoming.pausedAtMs != null,
        onTelemetryBatch = { exerciseEntryId, samples, kcal ->
          if (
            !isLocalFinishPending &&
            telemetryAccumulator.currentCaptureToken() == boundCaptureToken
          ) {
            telemetryAccumulator.recordBatch(exerciseEntryId, samples, kcal)
          }
        },
        onCaloriesTrimmed = { exerciseEntryId, trimKcal ->
          if (
            !isLocalFinishPending &&
            telemetryAccumulator.currentCaptureToken() == boundCaptureToken
          ) {
            telemetryAccumulator.trimActiveEnergy(exerciseEntryId, trimKcal)
            if (
              _plan.value?.startedDirectOnWatch != true &&
              !telemetryAccumulator.isExerciseRetiredForCapture(exerciseEntryId, boundCaptureToken) &&
              trimKcal > 1e-6
            ) {
              val roundedTrim = round(trimKcal * 100.0) / 100.0
              if (roundedTrim > 0.0) {
                session?.sendHeartRateBatch(
                  HeartRateBatch(
                    clientId = UUID.randomUUID().toString(),
                    sessionId = boundSessionId,
                    exerciseEntryId = exerciseEntryId,
                    samples = emptyList(),
                    activeEnergyKcal = -roundedTrim
                  )
                )
              }
            }
          }
        },
        ongoingConfig = buildOngoingConfig(normalizedIncoming),
        onHeartRate = { bpm ->
          scope.launch {
            if (
              !isLocalFinishPending &&
              telemetryAccumulator.currentCaptureToken() == boundCaptureToken &&
              _plan.value?.sessionId == boundSessionId
            ) {
              _currentHeartRate.value = bpm
              hrReadings.add(bpm)
              _averageHeartRate.value = hrReadings.average()
            }
          }
        },
        onCalories = { kcal ->
          scope.launch {
            if (
              !isLocalFinishPending &&
              telemetryAccumulator.currentCaptureToken() == boundCaptureToken &&
              _plan.value?.sessionId == boundSessionId
            ) {
              _activeCalories.value = kcal
            }
          }
        },
        onDistance = {}
      )
      Haptics.start()
    } else {
      reconcileWatchAddedExercises(prevPlan, normalizedIncoming)
      if (prevPlan?.startedDirectOnWatch != true && normalizedIncoming.startedDirectOnWatch) {
        sensors?.setSuppressPhoneBridgeBatches(WorkoutSensorOwner.WORKOUT_SESSION, true)
      }
      val keptIdx = prevStepId?.let { id -> builtSteps.indexOfFirst { it.setId == id } }
      val nextIdx = when {
        keptIdx != null && keptIdx >= 0 -> keptIdx
        else -> {
          val firstOpen = builtSteps.indexOfFirst { !completedSetIds.contains(it.setId) }
          if (firstOpen >= 0) firstOpen else builtSteps.size
        }
      }
      val sameSet = keptIdx != null && keptIdx >= 0
      // A set the wearer added on the watch gets its phone id in the same
      // place: the part carries on instead of starting again.
      val replacedWatchSet = !sameSet &&
        prevStepId?.startsWith("watch_set_") == true &&
        nextIdx == _stepIndex.value
      setStepIndex(nextIdx, keepPart = sameSet || replacedWatchSet)
      // Another set now at the same place starts its own part.
      if (!sameSet && !replacedWatchSet && nextIdx > 0) {
        _partStartSeconds.value = _elapsedSeconds.value
      }
      syncLoggedOrder(builtSteps)
      // Cancel Get Ready if its set was removed or is no longer current.
      val grId = _getReadySetId.value
      if (grId != null && (builtSteps.none { it.setId == grId } || currentStep?.setId != grId)) {
        cancelGetReady()
      }
      checkAndCelebratePrs(incoming.prSetIds)
      seedDraftsForCurrentStep()
      if (isWorkoutActive && prevPlan?.pausedAtMs != normalizedIncoming.pausedAtMs) {
        val monoNow = SystemClock.elapsedRealtime()
        val pausedAtMono = resolvePausedAtMonoMs(normalizedIncoming.pausedAtMs, monoNowMs = monoNow)
        applySensorPause(
          paused = normalizedIncoming.pausedAtMs != null,
          pausedAtMonoMs = pausedAtMono
        )
        observeTelemetryStep(monoNow)
      }
      if (isWorkoutActive && (
        prevPlan?.pausedAtMs != normalizedIncoming.pausedAtMs ||
        prevPlan?.excludedPauseSeconds != normalizedIncoming.excludedPauseSeconds ||
        prevPlan?.workoutName != normalizedIncoming.workoutName
      )) {
        sensors?.updateWorkoutOngoingStatus(
          WorkoutSensorOwner.WORKOUT_SESSION,
          buildOngoingConfig(normalizedIncoming)
        )
      }
    }
  }

  private fun buildOngoingConfig(plan: ActiveWorkoutPlan): WorkoutOngoingConfig =
    WorkoutOngoingConfig(
      label = plan.workoutName.takeIf { it.isNotBlank() }
        ?: context.getString(R.string.workout_new_fallback_title),
      startedAtEpochMs = startedAtMs,
      isPaused = plan.pausedAtMs != null,
      excludedPausedMs = plan.excludedPauseSeconds.coerceAtLeast(0) * 1000L
    )

  fun applyIntervalTiming(timing: IntervalTimingUpdate) {
    if (isLocalFinishPending) return
    val cur = _plan.value ?: return
    if (cur.sessionId != timing.sessionId) return
    val updated = cur.copy(
      armedAtMs = timing.armedAtMs ?: cur.armedAtMs,
      capEndsAtMs = timing.capEndsAtMs ?: cur.capEndsAtMs,
      pausedAtMs = timing.pausedAtMs,
      excludedPauseSeconds = timing.excludedPauseSeconds
    )
    updated.armedAtMs?.let { armed ->
      recordSessionArmedAt(updated.sessionId, armed)
    }
    _plan.value = updated
    if (isWorkoutActive && cur.pausedAtMs != updated.pausedAtMs) {
      val monoNow = SystemClock.elapsedRealtime()
      val pausedAtMono = resolvePausedAtMonoMs(updated.pausedAtMs, monoNowMs = monoNow)
      applySensorPause(
        paused = updated.pausedAtMs != null,
        pausedAtMonoMs = pausedAtMono
      )
      observeTelemetryStep(monoNow)
    }
    if (isWorkoutActive && (cur.pausedAtMs != updated.pausedAtMs || cur.excludedPauseSeconds != updated.excludedPauseSeconds)) {
      sensors?.updateWorkoutOngoingStatus(
        WorkoutSensorOwner.WORKOUT_SESSION,
        buildOngoingConfig(updated)
      )
    }
  }

  private fun applyTargetOverrides(steps: List<WorkoutStep>): List<WorkoutStep> {
    if (targetOverrides.isEmpty()) return steps
    return steps.map { step ->
      val t = targetOverrides[step.setId] ?: return@map step
      step.copy(
        targetWeightKg = t.weightKg ?: step.targetWeightKg,
        targetReps = t.reps ?: step.targetReps,
        targetDurationSec = t.durationSec ?: step.targetDurationSec,
        previousDurationSec = t.previousDurationSec ?: step.previousDurationSec,
        targetDistanceKm = t.distanceKm ?: step.targetDistanceKm
      )
    }
  }

  fun applySetTargetsUpdate(update: ContextPayloadMapper.SetTargetsUpdate) {
    if (isLocalFinishPending) return
    val curPlan = _plan.value ?: return
    if (curPlan.sessionId != update.sessionId) return
    if (update.revision <= targetRevision) return
    targetRevision = update.revision
    targetOverrides = update.targets
    val repsBefore = _steps.value.associate { it.setId to it.targetReps }
    val updatedSteps = applyTargetOverrides(flattenSteps(curPlan))
    _steps.value = updatedSteps
    // Only a typed number is an edit; last time's reps arriving late are not.
    val typedOnPhone = updatedSteps.filter {
      val typed = update.targets[it.setId]?.repsTyped ?: (repsBefore[it.setId] != null)
      it.setId in repsBefore && typed && it.targetReps != repsBefore[it.setId]
    }.map { it.setId }
    phoneRepsSetIds.addAll(typedOnPhone)
    typedOnPhone.forEach { clearSuggestedReps(it) }

    // Reconcile completions while preserving in-flight wrist logs and pending unlogs
    val prevPhoneConfirmed = phoneConfirmedSetIds.toSet()
    val prevWristLogged = wristLoggedSetIds.toSet()
    val phoneDone = update.completedSetIds
    val synced = SetCompletionSync.reconcile(
      phoneDone = phoneDone,
      prevPhoneConfirmed = phoneConfirmedSetIds,
      prevWristLogged = wristLoggedSetIds,
      prevPendingUnlogs = pendingUnlogs
    )
    val newlyPhoneConfirmedIds = synced.phoneConfirmed.filter {
      it in synced.completed && it !in prevPhoneConfirmed && it !in prevWristLogged
    }
    phoneConfirmedSetIds.clear()
    phoneConfirmedSetIds.addAll(synced.phoneConfirmed)
    wristLoggedSetIds.clear()
    wristLoggedSetIds.addAll(synced.wristLogged)
    pendingUnlogs.clear()
    pendingUnlogs.addAll(synced.pendingUnlogs)
    unconfirmedCompletions.entries.removeAll { (setId, completed) ->
      setId !in synced.completed || (setId !in synced.wristLogged && completed.rpe == null)
    }
    if (pendingRpeQueue.removeAll { it.step.setId !in synced.completed }) {
      _pendingRpe.value = pendingRpeQueue.firstOrNull()
    }

    val curStepBefore = currentStep
    completedSetIds.clear()
    completedSetIds.addAll(synced.completed)
    if (pendingPhoneCompletedSetId != null && !completedSetIds.contains(pendingPhoneCompletedSetId)) {
      pendingPhoneCompletedSetId = null
      pendingPhoneCompletedExerciseId = null
    }
    _completedSetIds.value = completedSetIds.toSet()
    _completedSetsCount.value = completedSetIds.size
    syncLoggedOrder(updatedSteps)
    recalculateTotalVolume()

    // Cancel Get Ready if its set was completed on the phone
    val grId = _getReadySetId.value
    if (grId != null && completedSetIds.contains(grId)) {
      cancelGetReady()
    }

    // Validate phone rest state (non-expired and non-stale) BEFORE advancing `_stepIndex`
    // so an expired/stale phone rest can never overwrite active rest ownership for an earlier exercise.
    val incomingRest = update.rest
    val phoneCaughtUp = wristLoggedSetIds.all { phoneDone.contains(it) }
    val restNowMs = System.currentTimeMillis()
    val incomingRestRemSec = if (incomingRest is PhoneRest.Resting) {
      max(0, ((incomingRest.endsAtMs - restNowMs) / 1000L).toInt())
    } else {
      0
    }
    val prevPhoneRest = lastPhoneRest
    val phoneRestTimerChanged = incomingRest != null && !incomingRest.hasSameTimerAs(prevPhoneRest)
    val phoneRestOriginChanged = incomingRest is PhoneRest.Resting &&
      prevPhoneRest is PhoneRest.Resting &&
      incomingRest.hasSameTimerAs(prevPhoneRest) &&
      (incomingRest.setId != prevPhoneRest.setId ||
        incomingRest.exerciseEntryId != prevPhoneRest.exerciseEntryId)
    val validIncomingPhoneRest = incomingRest is PhoneRest.Resting &&
      phoneCaughtUp &&
      phoneRestTimerChanged &&
      _phase.value != Phase.COMPLETED &&
      _phase.value != Phase.ASKING_PRESET_UPDATE &&
      incomingRestRemSec > 0 &&
      !StaleRest.isStale(incomingRest.endsAtMs, incomingRest.durationSeconds, restSkippedAtMs)

    // Resolve rest telemetry attribution BEFORE advancing `_stepIndex`. Prefer the explicit
    // `restSetId`/`restExerciseEntryId` carried by the validated phone rest so cumulative updates
    // completing multiple sets never attribute a later exercise's rest to an earlier cursor step.
    val phoneRestAttribution = resolvePhoneRestCompletedAttribution(
      incomingRest = incomingRest,
      validIncomingPhoneRest = validIncomingPhoneRest,
      updatedSteps = updatedSteps,
      curStepBefore = curStepBefore,
      newlyPhoneConfirmedIds = newlyPhoneConfirmedIds.toSet()
    )
    val completedOnPhoneExerciseId = phoneRestAttribution.exerciseEntryId
    val completedOnPhoneSetId = phoneRestAttribution.setId
    if (validIncomingPhoneRest && completedOnPhoneExerciseId != null) {
      restTelemetryExerciseEntryId = completedOnPhoneExerciseId
      pendingPhoneCompletedExerciseId = null
      pendingPhoneCompletedSetId = null
      _phase.value = Phase.REST
    }
    if (curStepBefore != null &&
      phoneDone.contains(curStepBefore.setId) &&
      !wristLoggedSetIds.contains(curStepBefore.setId) &&
      _stepIndex.value < updatedSteps.size &&
      updatedSteps[_stepIndex.value].setId == curStepBefore.setId &&
      completedSetIds.contains(curStepBefore.setId)
    ) {
      val nextOpen = RestRule.nextIndex(_stepIndex.value, updatedSteps.map { completedSetIds.contains(it.setId) })
      setStepIndex(nextOpen ?: updatedSteps.size)
    }
    if (completedOnPhoneExerciseId != null && !validIncomingPhoneRest) {
      pendingPhoneCompletedExerciseId = completedOnPhoneExerciseId
      pendingPhoneCompletedSetId = completedOnPhoneSetId
    }

    if (incomingRest is PhoneRest.Resting && phoneRestOriginChanged && phoneCaughtUp) {
      lastPhoneRest = incomingRest
      if (
        _phase.value == Phase.REST &&
        incomingRestRemSec > 0 &&
        !StaleRest.isStale(incomingRest.endsAtMs, incomingRest.durationSeconds, restSkippedAtMs)
      ) {
        val originAttribution = resolvePhoneRestCompletedAttribution(
          incomingRest = incomingRest,
          validIncomingPhoneRest = true,
          updatedSteps = updatedSteps,
          curStepBefore = null,
          newlyPhoneConfirmedIds = emptySet()
        )
        val correctedOwnerId = originAttribution.exerciseEntryId
        if (originAttribution.fromExplicitRest && correctedOwnerId != null && correctedOwnerId != restTelemetryExerciseEntryId) {
          restTelemetryExerciseEntryId = correctedOwnerId
          observeTelemetryStep()
        }
      }
    }

    if (incomingRest != null && phoneCaughtUp && phoneRestTimerChanged) {
      lastPhoneRest = incomingRest
      when (incomingRest) {
        is PhoneRest.Resting -> {
          if (validIncomingPhoneRest) {
            val incomingRestStartedAtMs =
              incomingRest.endsAtMs - max(1, incomingRest.durationSeconds).toLong() * 1000L
            val lastLoggedExerciseEntryId = _loggedSetOrder.value.lastOrNull()?.let { lastSetId ->
              updatedSteps.firstOrNull { it.setId == lastSetId }?.exerciseEntryId
            }
            val currentRestStart = activeRestStartedAtMs
            val extendingSameRestWithoutCompletion =
              completedOnPhoneExerciseId.isNullOrBlank() &&
                !restTelemetryExerciseEntryId.isNullOrBlank() &&
                currentRestStart != null &&
                abs(incomingRestStartedAtMs - currentRestStart) <= 2_000L
            restTelemetryExerciseEntryId = resolvePhoneRestTelemetryOwner(
              currentRestOwnerId = restTelemetryExerciseEntryId,
              activeRestStartedAtMs = currentRestStart,
              incomingRestStartedAtMs = incomingRestStartedAtMs,
              completedOnPhoneExerciseId = completedOnPhoneExerciseId,
              pendingPhoneCompletedExerciseId = pendingPhoneCompletedExerciseId,
              lastLoggedExerciseEntryId = lastLoggedExerciseEntryId,
              currentStepBeforeExerciseEntryId = curStepBefore?.exerciseEntryId
            )
            if (!extendingSameRestWithoutCompletion) {
              pendingPhoneCompletedExerciseId = null
              pendingPhoneCompletedSetId = null
            }
            startRestUntil(
              endsAtMs = incomingRest.endsAtMs,
              totalDurationSec = max(incomingRest.durationSeconds, incomingRestRemSec),
              restStartedAtMs = incomingRestStartedAtMs
            )
            observeTelemetryStep()
          }
        }
        is PhoneRest.Paused -> {
          if (_phase.value == Phase.REST) {
            restTimerJob?.cancel()
            restCues.cancel()
            _restPausedRemaining.value = max(0, _restRemainingSeconds.value)
          }
        }
        is PhoneRest.Ready -> {
          if (_phase.value == Phase.REST) {
            stopRestInternal()
            _phase.value = Phase.ACTIVE_SET
            observeTelemetryStep()
          }
        }
      }
    }

    // The phone knows when the part still to do truly began, which can be well
    // before this update arrived. A part the wrist advanced keeps its own clock.
    val phonePartStart = update.partStartedAtMs
    if (
      phonePartStart != null &&
      phonePartStart != lastPhonePartStartedAtMs &&
      curPlan.splitClock &&
      (curStepBefore == null || curStepBefore.setId !in prevWristLogged)
    ) {
      val agoSec = max(0L, (System.currentTimeMillis() - phonePartStart) / 1000L).toInt()
      _partStartSeconds.value = max(0, _elapsedSeconds.value - agoSec)
    }
    lastPhonePartStartedAtMs = phonePartStart

    checkAndCelebratePrs(update.prSetIds)
    seedDraftsForCurrentStep()
  }

  private var lastPhonePartStartedAtMs: Long? = null

  private fun syncLoggedOrder(allSteps: List<WorkoutStep> = _steps.value) {
    _loggedSetOrder.value = LoggedSetOrder.synced(
      order = _loggedSetOrder.value,
      completed = completedSetIds,
      planOrder = allSteps.map { it.setId }
    )
  }

  private fun checkAndCelebratePrs(prSetIds: Set<String>) {
    val newPrs = prSetIds.subtract(celebratedPrSetIds)
    if (newPrs.isNotEmpty()) {
      celebratedPrSetIds.addAll(newPrs)
      val firstId = newPrs.first()
      val matchedStep = _steps.value.firstOrNull { it.setId == firstId }
      _prBannerSetId.value = firstId
      _prBannerExercise.value = matchedStep?.exerciseName ?: ""
      _activePrBanner.value = context.getString(R.string.workout_new_pr_banner)
      Haptics.success()
      prBannerJob?.cancel()
      prBannerJob = scope.launch {
        delay(5000)
        dismissPrBanner()
      }
    }
  }

  fun dismissPrBanner() {
    prBannerJob?.cancel()
    prBannerJob = null
    _activePrBanner.value = null
    _prBannerExercise.value = null
    _prBannerSetId.value = null
  }

  fun adjustReps(delta: Int) {
    if (isLocalFinishPending) return
    val next = max(0, _draftReps.value + delta)
    _draftReps.value = next
    currentStep?.let { setValue(it.setId, reps = next.toDouble(), notifyPhone = false) }
    Haptics.click()
  }

  fun setDraftReps(reps: Int) {
    if (isLocalFinishPending) return
    val next = max(0, reps)
    _draftReps.value = next
    currentStep?.let { setValue(it.setId, reps = next.toDouble(), notifyPhone = true) }
  }

  fun adjustWeight(deltaSteps: Int) {
    if (isLocalFinishPending) return
    val u = weightUnit
    val step = if (u == WeightUnit.KG) 1.25 else 2.5
    val next = clampSetWeight(_draftWeight.value + deltaSteps * step, currentStep?.bodyweight == true)
    _draftWeight.value = next
    currentStep?.let { setValue(it.setId, weightKg = u.toKg(next), notifyPhone = false) }
    Haptics.click()
  }

  fun setDraftWeight(value: Double) {
    if (isLocalFinishPending) return
    val rounded = clampSetWeight(value, currentStep?.bodyweight == true)
    _draftWeight.value = rounded
    currentStep?.let { setValue(it.setId, weightKg = weightUnit.toKg(rounded), notifyPhone = true) }
  }

  fun adjustDuration(deltaSeconds: Int) {
    if (isLocalFinishPending) return
    _draftDurationSeconds.value = max(5, _draftDurationSeconds.value + deltaSeconds)
    Haptics.click()
  }

  fun adjustDistance(deltaSteps: Int) {
    if (isLocalFinishPending) return
    val stepKm = if (usesMiles) 0.0160934 else 0.01
    val next = max(0.0, ((_draftDistanceKm.value + deltaSteps * stepKm) * 1000.0).roundToInt() / 1000.0)
    _draftDistanceKm.value = next
    currentStep?.let { setValue(it.setId, distanceKm = next, notifyPhone = false) }
    Haptics.click()
  }

  // ---- Classic Timed Set Timer ----

  fun startSetTimer() {
    if (isLocalFinishPending) return
    val plan = _plan.value ?: return
    val step = currentStep ?: return
    val nowMs = System.currentTimeMillis()
    activeSetTimerStartMs = nowMs
    _setTimerRunning.value = true
    _setTimerElapsedSeconds.value = 0
    val targetSec = step.targetDurationSec ?: _draftDurationSeconds.value

    session?.sendMessageOrQueue(
      OutboundPayloads.setTimerStarted(plan.sessionId, step.setId, nowMs, plan.armedAtMs),
      "setTimerStarted"
    )
    Haptics.start()

    setTimerJob?.cancel()
    setTimerJob = scope.launch {
      var alertedTarget = false
      while (isActive && _setTimerRunning.value) {
        delay(250)
        val elapsed = max(0, ((System.currentTimeMillis() - nowMs) / 1000L).toInt())
        _setTimerElapsedSeconds.value = elapsed
        if (!alertedTarget && targetSec > 0 && elapsed >= targetSec) {
          alertedTarget = true
          Haptics.success()
        }
      }
    }
  }

  fun stopSetTimer() {
    if (isLocalFinishPending) return
    val plan = _plan.value ?: return
    val step = currentStep ?: return
    val startedMs = activeSetTimerStartMs ?: return
    setTimerJob?.cancel()
    val elapsed = max(1, ((System.currentTimeMillis() - startedMs) / 1000L).toInt())
    _setTimerRunning.value = false
    activeSetTimerStartMs = null
    _draftDurationSeconds.value = elapsed
    session?.sendMessageOrQueue(
      OutboundPayloads.setTimerStopped(plan.sessionId, step.setId, elapsed, startedMs),
      "setTimerStopped"
    )
    Haptics.stop()
  }

  // ---- New Workout View: Get Ready + Planned Hold Countdown + Open Stopwatch ----

  fun isGetReady(step: WorkoutStep): Boolean = _getReadySetId.value == step.setId

  fun isHoldRunning(step: WorkoutStep): Boolean =
    _holdSetId.value == step.setId && _holdEndsAtMs.value != null

  fun beginHold(setId: String, seconds: Int) {
    if (isLocalFinishPending) return
    if (seconds <= 0 || _getReadySetId.value == setId) return
    if (_holdSetId.value == setId && _holdEndsAtMs.value != null) return
    if (!holdCountdownEnabled()) {
      startPlannedHold(setId, seconds)
      return
    }
    cancelGetReady()
    val endsAt = System.currentTimeMillis() + GET_READY_SECONDS * 1000L
    _getReadySetId.value = setId
    _getReadyEndsAtMs.value = endsAt
    getReadyHoldSeconds = seconds
    val ticks = countdownSeconds() > 0
    if (ticks) Haptics.countdownTick()
    getReadyCues.schedule(
      endsAtMs = endsAt,
      seconds = if (ticks) GET_READY_SECONDS else 0,
      tick = { Haptics.countdownTick() },
      end = { Haptics.countdownEnd() }
    )
    val gen = ++getReadyGeneration
    getReadyJob = scope.launch {
      delay(GET_READY_SECONDS * 1000L)
      if (getReadyGeneration == gen) {
        finishGetReady()
      }
    }
  }

  fun skipGetReady() {
    if (isLocalFinishPending) return
    val setId = _getReadySetId.value ?: return
    if (completedSetIds.contains(setId) || currentStep?.setId != setId) {
      cancelGetReady()
      return
    }
    val secs = getReadyHoldSeconds
    cancelGetReady()
    startPlannedHold(setId, secs)
  }

  fun cancelGetReady() {
    getReadyGeneration += 1
    getReadyJob?.cancel()
    getReadyJob = null
    getReadyCues.cancel()
    _getReadySetId.value = null
    _getReadyEndsAtMs.value = null
    getReadyHoldSeconds = 0
  }

  private fun finishGetReady() {
    if (isLocalFinishPending) return
    val setId = _getReadySetId.value ?: return
    val secs = getReadyHoldSeconds
    val valid = !completedSetIds.contains(setId) && currentStep?.setId == setId
    _getReadySetId.value = null
    _getReadyEndsAtMs.value = null
    getReadyHoldSeconds = 0
    getReadyJob = null
    if (valid && secs > 0) {
      startPlannedHold(setId, secs)
    }
  }

  private fun startPlannedHold(setId: String, seconds: Int) {
    if (isLocalFinishPending) return
    val curPlan = _plan.value ?: return
    clearHold()
    val nowMs = System.currentTimeMillis()
    val endsAt = nowMs + seconds.toLong() * 1000L
    holdStartedAtMs = nowMs
    _holdSetId.value = setId
    _holdTotalSeconds.value = seconds
    _holdEndsAtMs.value = endsAt
    _holdFinishedSetId.value = null
    session?.sendMessageOrQueue(
      OutboundPayloads.setTimerStarted(curPlan.sessionId, setId, nowMs, curPlan.armedAtMs),
      "setTimerStarted"
    )
    val cuesSec = countdownSeconds()
    val cuesOwnEnd = cuesSec > 0 && endsAt > nowMs
    if (cuesOwnEnd) {
      holdCues.schedule(
        endsAtMs = endsAt,
        seconds = cuesSec,
        tick = { Haptics.countdownTick() },
        end = { Haptics.countdownEnd() }
      )
    } else {
      Haptics.start()
    }
    holdTimerJob = scope.launch {
      val waitMs = max(0L, endsAt - System.currentTimeMillis())
      delay(waitMs)
      if (_holdSetId.value == setId && _holdEndsAtMs.value == endsAt) {
        _holdEndsAtMs.value = null
        _holdFinishedSetId.value = setId
        if (!cuesOwnEnd) Haptics.countdownEnd()
        completeFinishedHold(setId = setId, durationSec = seconds, startedMs = nowMs)
      }
    }
  }

  private fun completeFinishedHold(setId: String, durationSec: Int, startedMs: Long) {
    if (isLocalFinishPending) return
    if (!usesNewWorkoutView()) return
    val step = _steps.value.firstOrNull { it.setId == setId } ?: run {
      clearHold()
      return
    }
    if (isCompleted(step)) {
      clearHold()
      return
    }
    completeStepNewView(
      step = step,
      forcedHoldDurationSec = max(1, durationSec),
      forcedHoldStartedAtMs = startedMs
    )
  }

  fun holdRemainingSeconds(setId: String, nowMs: Long = System.currentTimeMillis()): Int {
    if (_holdSetId.value != setId) return 0
    val ends = _holdEndsAtMs.value ?: return 0
    return max(0, ((ends - nowMs + 500L) / 1000L).toInt())
  }

  fun clearHold() {
    holdTimerJob?.cancel()
    holdTimerJob = null
    holdCues.cancel()
    holdStartedAtMs = null
    _holdSetId.value = null
    _holdEndsAtMs.value = null
    _holdTotalSeconds.value = 0
    _holdFinishedSetId.value = null
  }

  fun isStopwatchRunning(setId: String): Boolean =
    _stopwatchSetId.value == setId && _stopwatchStartedAtMs.value != null

  fun stopwatchElapsedSeconds(setId: String, nowMs: Long = System.currentTimeMillis()): Int? {
    if (_stopwatchSetId.value == setId) {
      val start = _stopwatchStartedAtMs.value
      if (start != null) return max(0, ((nowMs - start) / 1000L).toInt())
    }
    return _stopwatchStoppedSeconds.value[setId]
  }

  fun startStopwatch(setId: String) {
    if (isLocalFinishPending) return
    val curPlan = _plan.value ?: return
    val nowMs = System.currentTimeMillis()
    _stopwatchSetId.value = setId
    _stopwatchStartedAtMs.value = nowMs
    session?.sendMessageOrQueue(
      OutboundPayloads.setTimerStarted(curPlan.sessionId, setId, nowMs, curPlan.armedAtMs),
      "setTimerStarted"
    )
    Haptics.start()
  }

  fun stopStopwatch(setId: String) {
    if (isLocalFinishPending) return
    val curPlan = _plan.value ?: return
    if (_stopwatchSetId.value != setId) return
    val startMs = _stopwatchStartedAtMs.value ?: return
    val elapsed = max(1, ((System.currentTimeMillis() - startMs) / 1000L).toInt())
    _stopwatchStartedAtMs.value = null
    _stopwatchSetId.value = null
    _stopwatchStoppedSeconds.value = _stopwatchStoppedSeconds.value + (setId to elapsed)
    session?.sendMessageOrQueue(
      OutboundPayloads.setTimerStopped(curPlan.sessionId, setId, elapsed, startMs),
      "setTimerStopped"
    )
    Haptics.stop()
  }

  private fun clearStopwatch() {
    _stopwatchSetId.value = null
    _stopwatchStartedAtMs.value = null
    _stopwatchStoppedSeconds.value = emptyMap()
  }

  // ---- Mid-Workout Edits ----

  fun applyEdit(action: WorkoutEditAction) {
    if (isLocalFinishPending) return
    val curPlan = _plan.value ?: return
    if (action is WorkoutEditAction.AddExercise && !isAddExerciseAllowed(curPlan)) {
      return
    }
    if (action !is WorkoutEditAction.SetValuesEdit) {
      planModifiedOnWatch = true
    }
    val effectiveAction = when (action) {
      is WorkoutEditAction.AddExercise -> {
        val entryUuid = action.exerciseEntryId?.trim()
          ?.takeIf { WatchTelemetryPayloadBuilder.isValidUuid(it) }
          ?: UUID.randomUUID().toString()
        action.copy(exerciseEntryId = entryUuid)
      }
      else -> action
    }
    session?.sendMessageOrQueue(
      OutboundPayloads.workoutEdit(curPlan.sessionId, UUID.randomUUID().toString(), effectiveAction),
      "workoutEdit"
    )

    if (effectiveAction is WorkoutEditAction.DoExerciseNow) {
      doExerciseNow(effectiveAction.exerciseEntryId)
      return
    }
    if (effectiveAction is WorkoutEditAction.SetValuesEdit) {
      return
    }

    val updatedExercises = curPlan.exercises.toMutableList()
    when (effectiveAction) {
      is WorkoutEditAction.AddSet -> {
        val exIdx = updatedExercises.indexOfFirst { it.exerciseEntryId == effectiveAction.exerciseEntryId }
        if (exIdx >= 0) {
          val ex = updatedExercises[exIdx]
          val template = ex.sets.lastOrNull()
          val templateOverride = template?.setId?.let { targetOverrides[it] }
          val newSet = PlannedSet(
            setId = "watch_set_${UUID.randomUUID()}",
            targetReps = templateOverride?.reps ?: template?.targetReps ?: 10.0,
            targetWeightKg = templateOverride?.weightKg ?: template?.targetWeightKg,
            restSeconds = template?.restSeconds ?: 60,
            restAfterSeconds = template?.restAfterSeconds,
            setType = "normal",
            targetDurationSec = templateOverride?.durationSec ?: template?.targetDurationSec,
            timed = template?.timed,
            carry = template?.carry,
            targetDistanceKm = templateOverride?.distanceKm ?: template?.targetDistanceKm,
            weighted = template?.weighted
          )
          updatedExercises[exIdx] = ex.copy(sets = ex.sets + newSet)
        }
      }
      is WorkoutEditAction.DeleteSet -> {
        for (i in updatedExercises.indices) {
          val ex = updatedExercises[i]
          if (ex.sets.any { it.setId == effectiveAction.setId }) {
            var removed = false
            if (ex.sets.size > 1) {
              updatedExercises[i] = ex.copy(sets = ex.sets.filterNot { it.setId == effectiveAction.setId })
              removed = true
            } else if (updatedExercises.size > 1) {
              updatedExercises.removeAt(i)
              localExerciseBaselineServerIds.remove(ex.exerciseEntryId)
              unresolvedWatchAddedExercises.remove(ex.exerciseEntryId)
              telemetryAccumulator.retireDeletedExercise(ex.exerciseEntryId)
              removed = true
            }
            if (removed) {
              pruneRemovedSetIds(listOf(effectiveAction.setId))
            }
            break
          }
        }
      }
      is WorkoutEditAction.SetSetType -> {
        for (i in updatedExercises.indices) {
          val ex = updatedExercises[i]
          val sets = ex.sets.map { s ->
            if (s.setId == effectiveAction.setId) s.copy(setType = effectiveAction.type) else s
          }
          updatedExercises[i] = ex.copy(sets = sets)
        }
      }
      is WorkoutEditAction.AddExercise -> {
        val suggested = checkInStore?.watchContext?.value?.suggestedExercises
          ?.firstOrNull { it.exerciseId == effectiveAction.exerciseId }
        val entryUuid = effectiveAction.exerciseEntryId ?: UUID.randomUUID().toString()
        val newEntryId = "watch_ex_$entryUuid"
        localExerciseBaselineServerIds[newEntryId] = updatedExercises
          .map { it.exerciseEntryId }
          .filter { WatchTelemetryPayloadBuilder.isValidUuid(it) }
          .toSet()
        val newEx = PlannedExercise(
          exerciseEntryId = newEntryId,
          name = suggested?.name ?: context.getString(R.string.workout_default_exercise_name),
          exerciseId = effectiveAction.exerciseId.trim().takeIf { it.isNotEmpty() },
          sets = listOf(
            PlannedSet(
              setId = "watch_set_${UUID.randomUUID()}",
              targetReps = 10.0,
              targetWeightKg = 20.0,
              restSeconds = 60,
              setType = "normal"
            )
          )
        )
        unresolvedWatchAddedExercises[newEntryId] = newEx
        updatedExercises.add(newEx)
      }
      is WorkoutEditAction.DeleteExercise -> {
        if (updatedExercises.size > 1) {
          val removedSetIds = updatedExercises
            .filter { it.exerciseEntryId == effectiveAction.exerciseEntryId }
            .flatMap { it.sets.map { s -> s.setId } }
            .toSet()
          updatedExercises.removeAll { it.exerciseEntryId == effectiveAction.exerciseEntryId }
          localExerciseBaselineServerIds.remove(effectiveAction.exerciseEntryId)
          unresolvedWatchAddedExercises.remove(effectiveAction.exerciseEntryId)
          telemetryAccumulator.retireDeletedExercise(effectiveAction.exerciseEntryId)
          pruneRemovedSetIds(removedSetIds)
        }
      }
      else -> {}
    }
    val nextPlan = curPlan.copy(
      exercises = ActiveWorkoutPlan.normalizedSupersetExercises(updatedExercises)
    )
    _plan.value = nextPlan
    val nextSteps = applyTargetOverrides(flattenSteps(nextPlan))
    _steps.value = nextSteps
    syncLoggedOrder(nextSteps)
    recalculateTotalVolume()
    setStepIndex(min(_stepIndex.value, max(0, nextSteps.size - 1)))
    seedDraftsForCurrentStep()
    Haptics.click()
  }

  private fun pruneRemovedSetIds(removedIds: Collection<String>) {
    if (removedIds.isEmpty()) return
    val idSet = removedIds.toSet()
    unconfirmedCompletions.keys.removeAll(idSet)
    completedSetIds.removeAll(idSet)
    wristLoggedSetIds.removeAll(idSet)
    phoneConfirmedSetIds.removeAll(idSet)
    pendingUnlogs.removeAll(idSet)
    _completedSetIds.value = completedSetIds.toSet()
    _completedSetsCount.value = completedSetIds.size
    if (pendingRpeQueue.removeAll { it.step.setId in idSet }) {
      _pendingRpe.value = pendingRpeQueue.firstOrNull()
    }
  }

  // ---- Completing & Uncompleting Sets ----

  fun completeCurrentSet() {
    if (isLocalFinishPending) return
    if (_setTimerRunning.value) {
      stopSetTimer()
    }
    val step = currentStep ?: return
    if (usesNewWorkoutView()) {
      completeCurrentSetNewView(step)
      return
    }
    completedSetIds.add(step.setId)
    wristLoggedSetIds.add(step.setId)
    pendingUnlogs.remove(step.setId)
    _completedSetIds.value = completedSetIds.toSet()
    _completedSetsCount.value = completedSetIds.size
    syncLoggedOrder()

    val rpeEnabled = checkInStore?.watchContext?.value?.rpeEnabled == true
    if (rpeEnabled && _phase.value == Phase.ACTIVE_SET) {
      _draftRpe.value = 8.0
      _phase.value = Phase.RPE_PROMPT
      Haptics.click()
      return
    }
    commitCurrentSetAndAdvance(rpe = null)
  }

  private fun completeCurrentSetNewView(step: WorkoutStep) {
    completeStepNewView(step)
  }

  private fun completeStepNewView(
    step: WorkoutStep,
    forcedHoldDurationSec: Int? = null,
    forcedHoldStartedAtMs: Long? = null
  ) {
    if (isCompleted(step)) return
    val curPlan = _plan.value ?: return
    val nowMs = System.currentTimeMillis()
    var loggedDuration: Int? = null
    if (step.timed) {
      if (forcedHoldDurationSec != null) {
        loggedDuration = max(1, forcedHoldDurationSec)
        val startedMs = forcedHoldStartedAtMs ?: (nowMs - loggedDuration * 1000L)
        session?.sendMessageOrQueue(
          OutboundPayloads.setTimerStopped(curPlan.sessionId, step.setId, loggedDuration, startedMs),
          "setTimerStopped"
        )
        if (_holdSetId.value == step.setId || _holdFinishedSetId.value == step.setId) {
          clearHold()
        }
      } else if (_holdSetId.value == step.setId) {
        val total = _holdTotalSeconds.value
        val rem = holdRemainingSeconds(step.setId, nowMs)
        val startedMs = holdStartedAtMs ?: (nowMs - max(1, total - rem) * 1000L)
        loggedDuration = if (_holdFinishedSetId.value == step.setId) {
          max(1, total)
        } else {
          max(1, total - rem)
        }
        session?.sendMessageOrQueue(
          OutboundPayloads.setTimerStopped(curPlan.sessionId, step.setId, loggedDuration, startedMs),
          "setTimerStopped"
        )
        clearHold()
      } else if (isStopwatchRunning(step.setId)) {
        stopStopwatch(step.setId)
        loggedDuration = _stopwatchStoppedSeconds.value[step.setId] ?: 1
      } else {
        loggedDuration = _stopwatchStoppedSeconds.value[step.setId]
          ?: step.targetDurationSec
          ?: step.previousDurationSec
          ?: _draftDurationSeconds.value
      }
    }

    val vals = valuesFor(step)
    val weightKg = if (step.bodyweight && !step.weighted && (vals.weightKg == null || vals.weightKg == 0.0)) {
      null
    } else {
      vals.weightKg
    }
    val frozenValues = vals.copy(weightKg = weightKg, durationSec = loggedDuration)
    _setValues.value = _setValues.value + (step.setId to frozenValues)

    val wasDisplayedStep = currentStep?.setId == step.setId
    completedSetIds.add(step.setId)
    wristLoggedSetIds.add(step.setId)
    pendingUnlogs.remove(step.setId)
    _completedSetIds.value = completedSetIds.toSet()
    _completedSetsCount.value = completedSetIds.size
    syncLoggedOrder()
    recalculateTotalVolume()
    Haptics.success()

    // Determine next incomplete step and rest via RestRule.
    // If a background hold finished while the user navigated to another set,
    // keep the user on their current set unless every set is now complete.
    val all = _steps.value
    val stepPos = all.indexOfFirst { it.setId == step.setId }.takeIf { it >= 0 } ?: _stepIndex.value
    val allDone = all.all { isCompleted(it) }
    val monoNowMs = SystemClock.elapsedRealtime()
    if (allDone) {
      pendingPhoneCompletedExerciseId = null
      pendingPhoneCompletedSetId = null
      cancelGetReady()
      stopRestInternal()
      _phase.value = Phase.ACTIVE_SET
      setStepIndex(all.size, monoNowMs)
    } else if (wasDisplayedStep) {
      val nextIdx = RestRule.nextIndex(stepPos, all.map { isCompleted(it) })
      val restSec = if (nextIdx != null) {
        RestRule.restAfter(step.toRestStepFacts(), all[nextIdx].toRestStepFacts())
      } else {
        0
      }
      if (nextIdx != null) {
        pendingPhoneCompletedExerciseId = null
        pendingPhoneCompletedSetId = null
        if (restSec > 0) {
          // Keep rest-period telemetry attributed to the completed set's exercise until rest ends.
          restTelemetryExerciseEntryId = step.exerciseEntryId
          _phase.value = Phase.REST
          setStepIndex(nextIdx, monoNowMs)
          seedDraftsForCurrentStep()
          startRestTimer(restSec)
        } else {
          restTelemetryExerciseEntryId = null
          _phase.value = Phase.ACTIVE_SET
          setStepIndex(nextIdx, monoNowMs)
          seedDraftsForCurrentStep()
        }
      }
    }

    // Deliver the set completion immediately so a phone-initiated finish (or
    // watch restart) while the RPE prompt is open never drops the logged set.
    sendCompletedSetPayload(curPlan.sessionId, step, frozenValues, loggedDuration, rpe = null, completedAtMs = nowMs)

    val rpeEnabled = checkInStore?.watchContext?.value?.rpeEnabled == true
    if (rpeEnabled) {
      enqueuePendingRpe(
        PendingRpeCompletion(
          step = step,
          values = frozenValues,
          durationSeconds = loggedDuration,
          completedAtMs = nowMs
        )
      )
    }
  }

  private fun enqueuePendingRpe(item: PendingRpeCompletion) {
    pendingRpeQueue.addLast(item)
    _pendingRpe.value = pendingRpeQueue.firstOrNull()
  }

  private fun clearPendingRpeQueue() {
    pendingRpeQueue.clear()
    _pendingRpe.value = null
  }

  fun submitPendingRpe(rpe: Double?) {
    if (isLocalFinishPending) return
    val pending = pendingRpeQueue.removeFirstOrNull() ?: return
    _pendingRpe.value = pendingRpeQueue.firstOrNull()
    if (rpe == null) return
    val curPlan = _plan.value ?: run {
      clearPendingRpeQueue()
      return
    }
    if (!completedSetIds.contains(pending.step.setId)) return
    if (phoneConfirmedSetIds.contains(pending.step.setId)) {
      // Phone already confirmed the completion: send an RPE-only follow-up so
      // any phone-side weight/reps edits made in the meantime are preserved.
      val rpeUpdate = CompletedSet(
        clientId = UUID.randomUUID().toString(),
        sessionId = curPlan.sessionId,
        setId = pending.step.setId,
        rpe = rpe,
        rpeOnly = true,
        completedAtMs = pending.completedAtMs
      )
      unconfirmedCompletions[pending.step.setId] = rpeUpdate
      session?.sendMessageOrQueue(
        OutboundPayloads.setCompleted(
          completed = rpeUpdate,
          ownerId = checkInStore?.activeOwnerId(),
          allowDetachedSync = curPlan.startedDirectOnWatch
        ),
        "setCompleted"
      )
    } else {
      val latestValues = _setValues.value[pending.step.setId] ?: pending.values
      sendCompletedSetPayload(
        sessionId = curPlan.sessionId,
        step = pending.step,
        values = latestValues,
        durationSeconds = pending.durationSeconds,
        rpe = rpe,
        completedAtMs = pending.completedAtMs,
        rpeOnly = true
      )
    }
  }

  private fun sendCompletedSetPayload(
    sessionId: String,
    step: WorkoutStep,
    values: SetValues,
    durationSeconds: Int?,
    rpe: Double?,
    completedAtMs: Long,
    rpeOnly: Boolean = false
  ) {
    val completed = CompletedSet(
      clientId = UUID.randomUUID().toString(),
      sessionId = sessionId,
      setId = step.setId,
      weightKg = values.weightKg,
      reps = if (step.timed || step.carry) null else values.reps,
      duration = if (step.timed) durationSeconds else null,
      distanceKm = if (step.carry) values.distanceKm else step.targetDistanceKm,
      rpe = rpe,
      rpeOnly = rpeOnly,
      completedAtMs = completedAtMs
    )
    unconfirmedCompletions[step.setId] = completed
    session?.sendMessageOrQueue(
      OutboundPayloads.setCompleted(
        completed = completed,
        ownerId = checkInStore?.activeOwnerId(),
        allowDetachedSync = _plan.value?.startedDirectOnWatch == true
      ),
      "setCompleted"
    )
  }

  fun confirmDirectSetSynced(sessionId: String, setId: String, clientId: String) {
    if (_plan.value?.sessionId != sessionId) return
    val current = unconfirmedCompletions[setId] ?: return
    if (current.clientId != clientId) return
    // Retire only the server retry record; keep wristLoggedSetIds until a phone
    // snapshot acknowledges the set so an older targets push cannot revert it.
    unconfirmedCompletions.remove(setId)
  }

  fun uncompleteStep(step: WorkoutStep): Boolean {
    if (isLocalFinishPending) return false
    val curPlan = _plan.value ?: return false
    if (!completedSetIds.contains(step.setId)) return false
    if (pendingRpeQueue.removeAll { it.step.setId == step.setId }) {
      _pendingRpe.value = pendingRpeQueue.firstOrNull()
    }
    completedSetIds.remove(step.setId)
    wristLoggedSetIds.remove(step.setId)
    unconfirmedCompletions.remove(step.setId)
    pendingUnlogs.add(step.setId)
    _completedSetIds.value = completedSetIds.toSet()
    _completedSetsCount.value = completedSetIds.size
    syncLoggedOrder()
    recalculateTotalVolume()

    // If we were past the last set or resting, return cursor to the unlogged set
    val idx = _steps.value.indexOfFirst { it.setId == step.setId }
    if (idx >= 0) {
      stopRestInternal()
      setStepIndex(idx)
      _phase.value = Phase.ACTIVE_SET
      seedDraftsForCurrentStep()
    }
    session?.sendMessageOrQueue(
      OutboundPayloads.setUncompleted(
        clientId = UUID.randomUUID().toString(),
        sessionId = curPlan.sessionId,
        setId = step.setId,
        ownerId = checkInStore?.activeOwnerId(),
        allowDetachedSync = curPlan.startedDirectOnWatch
      ),
      "setUncompleted"
    )
    Haptics.click()
    return true
  }

  fun submitRpe(rpe: Double?) {
    if (isLocalFinishPending) return
    _draftRpe.value = rpe
    commitCurrentSetAndAdvance(rpe = rpe)
  }

  private fun commitCurrentSetAndAdvance(rpe: Double?) {
    val plan = _plan.value ?: return
    val step = currentStep ?: return
    val weightKg = if (step.bodyweight && !step.weighted) null else weightUnit.toKg(_draftWeight.value)
    val frozen = SetValues(
      weightKg = weightKg,
      reps = if (step.timed) null else _draftReps.value.toDouble(),
      durationSec = if (step.timed) _draftDurationSeconds.value else null,
      distanceKm = if (step.carry) _draftDistanceKm.value else step.targetDistanceKm
    )
    _setValues.value = _setValues.value + (step.setId to frozen)
    recalculateTotalVolume()
    sendCompletedSetPayload(
      sessionId = plan.sessionId,
      step = step,
      values = frozen,
      durationSeconds = frozen.durationSec,
      rpe = rpe,
      completedAtMs = System.currentTimeMillis()
    )
    Haptics.success()

    val all = _steps.value
    val nextIndex = RestRule.nextIndex(_stepIndex.value, all.map { isCompleted(it) })
    if (nextIndex == null) {
      finishWorkout(notifyPhone = true)
    } else {
      val restSec = RestRule.restAfter(step.toRestStepFacts(), all[nextIndex].toRestStepFacts())
      pendingPhoneCompletedExerciseId = null
      pendingPhoneCompletedSetId = null
      if (restSec > 0) {
        restTelemetryExerciseEntryId = step.exerciseEntryId
        _phase.value = Phase.REST
        setStepIndex(nextIndex)
        seedDraftsForCurrentStep()
        startRestTimer(restSec)
      } else {
        restTelemetryExerciseEntryId = null
        _phase.value = Phase.ACTIVE_SET
        setStepIndex(nextIndex)
        seedDraftsForCurrentStep()
      }
    }
  }

  fun skipRest() {
    if (isLocalFinishPending) return
    val plan = _plan.value
    val prevEnds = restEndsAtMs
    restSkippedAtMs = System.currentTimeMillis()
    stopRestInternal()
    if (plan != null && prevEnds > 0L) {
      session?.sendMessageOrQueue(
        OutboundPayloads.restChanged(plan.sessionId, prevEnds, null),
        "restChanged"
      )
    }
    _phase.value = Phase.ACTIVE_SET
    observeTelemetryStep()
    Haptics.click()
  }

  fun addRestSeconds(extra: Int = 15) {
    if (isLocalFinishPending) return
    adjustRest(extra)
  }

  fun adjustRest(deltaSeconds: Int) {
    if (isLocalFinishPending) return
    val plan = _plan.value
    val prevEnds = restEndsAtMs
    val now = System.currentTimeMillis()
    val currentRem = if (prevEnds > 0L) max(0, ((prevEnds - now + 500L) / 1000L).toInt()) else _restRemainingSeconds.value
    val nextRem = currentRem + deltaSeconds
    if (nextRem <= 0) {
      skipRest()
      return
    }
    val nextEnds = now + nextRem.toLong() * 1000L
    val nextDuration = max(_restDurationSeconds.value, nextRem)
    if (deltaSeconds < 0) {
      restSkippedAtMs = now
    }
    startRestUntil(
      endsAtMs = nextEnds,
      totalDurationSec = nextDuration,
      restStartedAtMs = activeRestStartedAtMs ?: (nextEnds - max(1, nextDuration).toLong() * 1000L)
    )
    if (plan != null && prevEnds > 0L) {
      session?.sendMessageOrQueue(
        OutboundPayloads.restChanged(plan.sessionId, prevEnds, nextEnds),
        "restChanged"
      )
    }
    Haptics.click()
  }

  fun skipCurrentExercise() {
    if (isLocalFinishPending) return
    val step = currentStep ?: return
    val curIdx = _stepIndex.value
    val nextIdx = _steps.value.withIndex().indexOfFirst { (idx, s) ->
      idx > curIdx && s.exerciseEntryId != step.exerciseEntryId && !isCompleted(s)
    }
    if (nextIdx >= 0) {
      cancelGetReady()
      stopRestInternal()
      setStepIndex(nextIdx)
      seedDraftsForCurrentStep()
      _phase.value = Phase.ACTIVE_SET
      Haptics.click()
    } else if (!usesNewWorkoutView()) {
      finishWorkout(notifyPhone = true)
    }
  }

  fun jumpToStep(index: Int) {
    if (isLocalFinishPending) return
    if (index in _steps.value.indices) {
      cancelGetReady()
      stopRestInternal()
      setStepIndex(index)
      seedDraftsForCurrentStep()
      _phase.value = Phase.ACTIVE_SET
      Haptics.click()
    }
  }

  fun goToStep(setId: String) {
    if (isLocalFinishPending) return
    val idx = _steps.value.indexOfFirst { it.setId == setId }
    if (idx >= 0) jumpToStep(idx)
  }

  fun jumpToExercise(exerciseEntryId: String) {
    if (isLocalFinishPending) return
    val idx = landingIndex(exerciseEntryId)
    if (idx >= 0) jumpToStep(idx)
  }

  /**
   * "Do now" moves to an exercise like [jumpToExercise], but a running or
   * paused rest stays: it belongs to the set just done, not to the one that
   * comes next, and the phone keeps it too (#3989).
   */
  private fun doExerciseNow(exerciseEntryId: String) {
    val idx = landingIndex(exerciseEntryId)
    if (idx < 0) return
    cancelGetReady()
    setStepIndex(idx)
    seedDraftsForCurrentStep()
    if (_phase.value != Phase.REST) _phase.value = Phase.ACTIVE_SET
    Haptics.click()
  }

  private fun landingIndex(exerciseEntryId: String): Int {
    val all = _steps.value
    return all.indexOfFirst { it.exerciseEntryId == exerciseEntryId && !isCompleted(it) }
      .takeIf { it >= 0 }
      ?: all.indexOfFirst { it.exerciseEntryId == exerciseEntryId }
  }

  fun handleRemoteWorkoutStop(sessionId: String, discarded: Boolean) {
    when (
      RemoteWorkoutStop.decide(
        activeSessionId = _plan.value?.sessionId,
        incomingSessionId = sessionId,
        isWorkoutActive = isWorkoutActive,
        discarded = discarded
      )
    ) {
      RemoteWorkoutStop.Action.IGNORE -> Unit
      RemoteWorkoutStop.Action.DISCARD -> discardWorkout(notifyPhone = false)
      RemoteWorkoutStop.Action.FINISH -> finishWorkout(notifyPhone = false)
    }
  }

  private fun completePendingLocalFinishIfMatching(captureToken: Long, snapshotId: String) {
    val active = pendingLocalFinish?.takeIf {
      it.captureToken == captureToken && it.snapshot.snapshotId == snapshotId
    } ?: return
    pendingLocalFinish = null
    if (pendingLocalFinishRef == (snapshotId to captureToken)) {
      pendingLocalFinishRef = null
    }
    _localFinishStatus.value = LocalFinishStatus.NONE
    val stillValid =
      _plan.value?.sessionId == active.sessionId &&
        (checkInStore?.currentAccountGeneration() ?: 0L) == active.accountGen
    if (!stillValid) {
      telemetryAccumulator.clearIfCaptureToken(active.captureToken)
      return
    }
    unconfirmedCompletions.clear()
    stopRestInternal()
    pendingPhoneCompletedExerciseId = null
    pendingPhoneCompletedSetId = null
    sessionStartMonoMs = 0L
    sessionWallMinusMonoMs = null
    latchedPauseWallMs = null
    latchedPauseMonoMs = null
    lastAppliedSensorPauseCutoffMonoMs = null
    localExerciseBaselineServerIds.clear()
    unresolvedWatchAddedExercises.clear()
    reconciledServerIds.clear()
    telemetryAccumulator.clearIfCaptureToken(active.captureToken)
    _elapsedSeconds.value = active.duration
    // Send the one-shot waiting notice BEFORE exposing Update/Keep on the summary so
    // a fast wearer answer can never be followed by a late `waiting = true` from stop retries.
    if (
      active.snapshot.stopIntent?.sendPresetWaiting == true &&
      active.sessionId !in answeredPresetUpdateSessions
    ) {
      session?.sendMessageOrQueue(
        OutboundPayloads.presetUpdateAnswer(active.sessionId, update = false, waiting = true),
        "presetUpdateAnswer"
      )
    }
    _completedSummary.value = WorkoutSummary(
      sessionId = active.sessionId,
      workoutName = active.workoutName,
      durationSeconds = active.duration,
      setsCompleted = active.completedSetsCount,
      volumeKg = active.volumeKg,
      averageBpm = active.avgHr,
      maxBpm = active.maxHr,
      activeEnergyKcal = active.kcal,
      changedPresetName = if (active.newView && active.askPreset) active.workoutName else null
    )
    if (!active.newView && active.askPreset) {
      _phase.value = Phase.ASKING_PRESET_UPDATE
    } else {
      _phase.value = Phase.COMPLETED
    }
    Haptics.success()
  }

  fun retryPendingLocalFinish() {
    val pending = pendingLocalFinish ?: return
    if (!pending.inFlight) {
      attemptCommitPendingLocalFinish()
    }
  }

  private fun attemptCommitPendingLocalFinish() {
    val pending = pendingLocalFinish ?: return
    if (pending.inFlight) return
    val targetSnapshotId = pending.snapshot.snapshotId
    val targetCaptureToken = pending.captureToken
    pendingLocalFinish = pending.copy(inFlight = true)
    pendingLocalFinishRef = targetSnapshotId to targetCaptureToken
    _localFinishStatus.value = LocalFinishStatus.SAVING
    scope.launch {
      val persisted = withContext(Dispatchers.IO) {
        directTelemetryIoMutex.withLock {
          val saved = pendingFinishTelemetry.persistSnapshot(targetSnapshotId)
          if (!saved) {
            scheduleDirectTelemetryRetryLocked()
          }
          saved
        }
      }
      val active = pendingLocalFinish?.takeIf {
        it.captureToken == targetCaptureToken && it.snapshot.snapshotId == targetSnapshotId
      }
      if (active == null) {
        if (persisted) {
          telemetryAccumulator.clearIfCaptureToken(targetCaptureToken)
        }
        return@launch
      }
      if (!persisted) {
        // Durable snapshot write failed: keep session/accumulator/snapshot intact for retry
        // without sending `workoutStop` or transitioning to `COMPLETED`, and expose Retry/Discard.
        pendingLocalFinish = active.copy(inFlight = false)
        _localFinishStatus.value = LocalFinishStatus.FAILED
        return@launch
      }
      val stillValid =
        _plan.value?.sessionId == active.sessionId &&
          (checkInStore?.currentAccountGeneration() ?: 0L) == active.accountGen
      completePendingLocalFinishIfMatching(targetCaptureToken, targetSnapshotId)
      if (stillValid) {
        scope.launch(Dispatchers.IO) {
          directTelemetryIoMutex.withLock {
            flushPendingDirectFinishTelemetryLocked()
          }
        }
      }
    }
  }

  fun finishWorkout(notifyPhone: Boolean) {
    val plan = _plan.value ?: return
    val finishCaptureToken = telemetryAccumulator.currentCaptureToken()
    val existingPending = pendingLocalFinish
    if (existingPending != null && existingPending.captureToken == finishCaptureToken) {
      // Guard re-entry while a durable finish commit is in flight, or retry committing the
      // exact same snapshot (preserving original IDs) if a prior save failed.
      if (!existingPending.inFlight) {
        attemptCommitPendingLocalFinish()
      }
      return
    }
    // Logged sets were already sent immediately on completion; dismiss any unanswered RPE prompts.
    clearPendingRpeQueue()
    val pendingCompletions = unconfirmedCompletions.values.toList()
    tickerJob?.cancel()
    cancelGetReady()
    clearHold()
    clearStopwatch()
    // Stop active rest timers/cues, keeping `restTelemetryExerciseEntryId` intact through the
    // final sensor flush and summary settlement so finishing mid-rest attributes rest to the
    // completed exercise rather than the upcoming unstarted exercise.
    restTimerJob?.cancel()
    restTimerJob = null
    restCues.cancel()
    setTimerJob?.cancel()
    _setTimerRunning.value = false
    val finishedAtMs = System.currentTimeMillis()
    val finishedMonoMs = SystemClock.elapsedRealtime()
    val effectiveEndMs = plan.pausedAtMs?.let { min(finishedAtMs, it) } ?: finishedAtMs
    val pausedAtMonoMs = resolvePausedAtMonoMs(
      pausedAtWallMs = plan.pausedAtMs,
      monoNowMs = finishedMonoMs,
      wallNowMs = finishedAtMs
    )
    syncRecoveredSensorPauseCutoff(isPaused = plan.pausedAtMs != null, pausedAtMonoMs = pausedAtMonoMs)
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WORKOUT_SESSION, flush = true)
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WORKOUT_SESSION, false)

    val duration = if (startedAtMs > 0L) {
      max(0, ((effectiveEndMs - startedAtMs) / 1000L).toInt() - plan.excludedPauseSeconds)
    } else {
      _elapsedSeconds.value
    }
    val completedSetsCount = _completedSetsCount.value
    val volumeKg = totalVolumeKg
    val avgHr = _averageHeartRate.value
    val maxHr = hrReadings.maxOrNull()
    val kcal = _activeCalories.value.takeIf { it > 0 }
    val newView = usesNewWorkoutView()
    val askPreset = notifyPhone && plan.fromPreset == true && planModifiedOnWatch
    val finishOwnerId = checkInStore?.activeOwnerId()?.trim().orEmpty()
    val finishAccountGen = checkInStore?.currentAccountGeneration() ?: 0L

    var directSnapshot: PendingFinishTelemetryStore.Snapshot? = null
    if (plan.startedDirectOnWatch) {
      val (rawSummaries, unresolved) = telemetryAccumulator.buildSummariesWithUnresolved(
        nowMs = finishedMonoMs,
        isPaused = plan.pausedAtMs != null,
        pausedAtMs = pausedAtMonoMs
      )
      val stampedOwner = finishOwnerId.takeIf { it.isNotEmpty() }
      val summaries = if (stampedOwner != null) {
        rawSummaries.map { batch -> if (batch.ownerId.isNullOrBlank()) batch.copy(ownerId = stampedOwner) else batch }
      } else {
        rawSummaries
      }
      if (summaries.isNotEmpty() || unresolved.isNotEmpty() || notifyPhone) {
        val stopIntent = if (notifyPhone) {
          PendingFinishTelemetryStore.PendingStopIntent(
            stopClientId = "workoutStop_${plan.sessionId}_${UUID.randomUUID()}",
            completedSets = pendingCompletions,
            finishedAtMs = finishedAtMs,
            elapsedSeconds = duration,
            sendPresetWaiting = newView && askPreset
          )
        } else {
          null
        }
        val snapshotPlanExercises = ArrayList<PlannedExercise>(plan.exercises.size + unresolvedWatchAddedExercises.size)
        val seenSnapshotIds = HashSet<String>(plan.exercises.size)
        for (ex in plan.exercises) {
          if (seenSnapshotIds.add(ex.exerciseEntryId)) {
            snapshotPlanExercises.add(ex)
          }
        }
        for ((localId, ex) in unresolvedWatchAddedExercises) {
          if (seenSnapshotIds.add(localId)) {
            snapshotPlanExercises.add(ex)
          }
        }
        val snapshot = PendingFinishTelemetryStore.Snapshot(
          sessionId = plan.sessionId,
          ownerId = finishOwnerId,
          accountGen = finishAccountGen,
          remainingSummaries = summaries,
          unresolved = unresolved,
          planExercises = snapshotPlanExercises,
          baselineServerIdsByLocal = HashMap(localExerciseBaselineServerIds),
          alreadyMatchedServerIds = reconciledServerIds.toSet(),
          stopIntent = stopIntent
        )
        pendingFinishTelemetry.enqueueInMemory(snapshot)
        directSnapshot = snapshot
      }
    }

    if (directSnapshot == null) {
      unconfirmedCompletions.clear()
      stopRestInternal()
      pendingPhoneCompletedExerciseId = null
      pendingPhoneCompletedSetId = null
      sessionStartMonoMs = 0L
      sessionWallMinusMonoMs = null
      latchedPauseWallMs = null
      latchedPauseMonoMs = null
      lastAppliedSensorPauseCutoffMonoMs = null
      localExerciseBaselineServerIds.clear()
      unresolvedWatchAddedExercises.clear()
      reconciledServerIds.clear()
      telemetryAccumulator.clear()
      _elapsedSeconds.value = duration
      if (notifyPhone) {
        if (newView && askPreset) {
          session?.sendMessageOrQueue(
            OutboundPayloads.presetUpdateAnswer(plan.sessionId, update = false, waiting = true),
            "presetUpdateAnswer"
          )
        }
        session?.sendMessageOrQueue(
          OutboundPayloads.workoutStop(
            sessionId = plan.sessionId,
            completedSets = pendingCompletions,
            ownerId = finishOwnerId.takeIf { it.isNotEmpty() },
            allowDetachedSync = plan.startedDirectOnWatch,
            finishedAtMs = finishedAtMs,
            elapsedSeconds = duration
          ),
          "workoutStop"
        )
      }
      _completedSummary.value = WorkoutSummary(
        sessionId = plan.sessionId,
        workoutName = plan.workoutName,
        durationSeconds = duration,
        setsCompleted = completedSetsCount,
        volumeKg = volumeKg,
        averageBpm = avgHr,
        maxBpm = maxHr,
        activeEnergyKcal = kcal,
        changedPresetName = if (newView && askPreset) plan.workoutName else null
      )
      if (!newView && askPreset) {
        _phase.value = Phase.ASKING_PRESET_UPDATE
      } else {
        _phase.value = Phase.COMPLETED
      }
      Haptics.success()
      return
    }

    // Durably persist the finish snapshot (and optional local `stopIntent`) off the main thread
    // BEFORE wiping session state/accumulator, dispatching `workoutStop`, or completing UI state.
    pendingLocalFinish = PendingLocalFinish(
      captureToken = finishCaptureToken,
      sessionId = plan.sessionId,
      workoutName = plan.workoutName,
      accountGen = finishAccountGen,
      ownerId = finishOwnerId,
      snapshot = directSnapshot,
      duration = duration,
      completedSetsCount = completedSetsCount,
      volumeKg = volumeKg,
      avgHr = avgHr,
      maxHr = maxHr,
      kcal = kcal,
      newView = newView,
      askPreset = askPreset,
      inFlight = false
    )
    attemptCommitPendingLocalFinish()
  }

  fun answerPresetUpdate(update: Boolean) {
    val plan = _plan.value
    if (plan != null) {
      sendPresetUpdateAnswer(plan.sessionId, update)
    }
    _phase.value = Phase.COMPLETED
    Haptics.click()
  }

  fun sendPresetUpdateAnswer(sessionId: String, update: Boolean) {
    if (sessionId.isNotBlank()) {
      answeredPresetUpdateSessions.add(sessionId)
      while (answeredPresetUpdateSessions.size > 16) {
        val oldest = answeredPresetUpdateSessions.firstOrNull() ?: break
        answeredPresetUpdateSessions.remove(oldest)
      }
    }
    session?.sendMessageOrQueue(
      OutboundPayloads.presetUpdateAnswer(sessionId, update, waiting = false),
      "presetUpdateAnswer"
    )
  }

  fun rateWorkoutEffort(sessionId: String, rating: Int) {
    val curPlan = _plan.value?.takeIf { it.sessionId == sessionId }
    val firstEntryId = curPlan?.let {
      _steps.value.firstOrNull()?.exerciseEntryId
        ?: it.exercises.firstOrNull()?.exerciseEntryId
    }
    session?.sendMessageOrQueue(
      OutboundPayloads.workoutEffort(
        sessionId = sessionId,
        rating = rating.coerceIn(1, 10),
        ownerId = checkInStore?.activeOwnerId(),
        allowDetachedSync = curPlan?.startedDirectOnWatch == true,
        exerciseEntryId = firstEntryId
      ),
      "workoutEffort"
    )
    Haptics.success()
  }

  fun discardWorkout(notifyPhone: Boolean = true) {
    val plan = _plan.value
    clearPendingRpeQueue()
    unconfirmedCompletions.clear()
    targetRevision = Double.NEGATIVE_INFINITY
    targetOverrides = emptyMap()
    tickerJob?.cancel()
    cancelGetReady()
    clearHold()
    clearStopwatch()
    stopRestInternal()
    setTimerJob?.cancel()
    _setTimerRunning.value = false
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WORKOUT_SESSION, flush = false)
    sessionStartMonoMs = 0L
    sessionWallMinusMonoMs = null
    latchedPauseWallMs = null
    latchedPauseMonoMs = null
    lastAppliedSensorPauseCutoffMonoMs = null
    localExerciseBaselineServerIds.clear()
    unresolvedWatchAddedExercises.clear()
    reconciledServerIds.clear()
    pendingLocalFinish = null
    pendingLocalFinishRef = null
    _localFinishStatus.value = LocalFinishStatus.NONE
    pendingPhoneCompletedExerciseId = null
    pendingPhoneCompletedSetId = null
    telemetryAccumulator.clear()
    plan?.sessionId?.let { discardedId ->
      pendingFinishTelemetry.removeSessionInMemory(discardedId)
      scope.launch(Dispatchers.IO) {
        directTelemetryIoMutex.withLock {
          ensurePendingDeferredPlansHydratedLocked()
          val removedPlan = pendingDeferredResolutionPlans.remove(discardedId) != null
          latestDeferredPlanSeqBySession.remove(discardedId)
          val plansOk = if (removedPlan || pendingDeferredPlansDirty) {
            persistPendingDeferredPlansLocked()
          } else {
            true
          }
          val finishOk = pendingFinishTelemetry.retryPersistence()
          val deferredOk = deferredWatchTelemetry.removeSession(discardedId)
          if (
            !finishOk ||
            !deferredOk ||
            !plansOk ||
            pendingFinishTelemetry.hasDirtyPersistence() ||
            deferredWatchTelemetry.hasDirtyPersistence() ||
            pendingDeferredPlansDirty
          ) {
            scheduleDirectTelemetryRetryLocked()
          }
        }
      }
    }
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WORKOUT_SESSION, false)
    if (notifyPhone && plan != null) {
      session?.sendMessageOrQueue(
        OutboundPayloads.workoutDiscard(
          sessionId = plan.sessionId,
          armedAtMs = plan.armedAtMs,
          ownerId = checkInStore?.activeOwnerId(),
          allowDetachedSync = plan.startedDirectOnWatch
        ),
        "workoutDiscard"
      )
    }
    _plan.value = null
    _steps.value = emptyList()
    _stepIndex.value = 0
    _partStartSeconds.value = 0
    _completedSummary.value = null
    _workoutStartedAtMs.value = null
    _phase.value = Phase.IDLE
    Haptics.stop()
  }

  /**
   * Silently retires any active or pending workout state when the watch signs out or switches
   * accounts, without emitting phone network commands or triggering haptics.
   */
  fun resetForAccountClear(retiredThroughGeneration: Long? = null) {
    presetStartRequestSeq.incrementAndGet()
    clearPendingRpeQueue()
    unconfirmedCompletions.clear()
    completedSetIds.clear()
    wristLoggedSetIds.clear()
    phoneConfirmedSetIds.clear()
    pendingUnlogs.clear()
    celebratedPrSetIds.clear()
    hrReadings.clear()
    targetRevision = Double.NEGATIVE_INFINITY
    targetOverrides = emptyMap()
    startedAtMs = 0L
    restEndsAtMs = 0L
    restSkippedAtMs = null
    lastPhoneRest = null
    activeSetTimerStartMs = null
    holdStartedAtMs = null
    totalVolumeKg = 0.0
    planModifiedOnWatch = false
    tickerJob?.cancel()
    tickerJob = null
    restTimerJob?.cancel()
    restTimerJob = null
    setTimerJob?.cancel()
    setTimerJob = null
    prBannerJob?.cancel()
    prBannerJob = null
    startTimeoutJob?.cancel()
    startTimeoutJob = null
    cancelGetReady()
    clearHold()
    clearStopwatch()
    stopRestInternal()
    _setTimerRunning.value = false
    _setTimerElapsedSeconds.value = 0
    _startingPresetId.value = null
    _startErrorMessage.value = null
    _plan.value = null
    latestArmedAtBySession.clear()
    _steps.value = emptyList()
    _stepIndex.value = 0
    _partStartSeconds.value = 0
    _completedSummary.value = null
    _workoutStartedAtMs.value = null
    _elapsedSeconds.value = 0
    _capRemainingSeconds.value = null
    _activePrBanner.value = null
    _prBannerExercise.value = null
    _prBannerSetId.value = null
    _currentHeartRate.value = null
    _averageHeartRate.value = null
    _activeCalories.value = 0.0
    _completedSetsCount.value = 0
    _completedSetIds.value = emptySet()
    _loggedSetOrder.value = emptyList()
    _setValues.value = emptyMap()
    _suggestedReps.value = emptyMap()
    _phase.value = Phase.IDLE
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WORKOUT_SESSION, flush = false)
    sessionStartMonoMs = 0L
    sessionWallMinusMonoMs = null
    latchedPauseWallMs = null
    latchedPauseMonoMs = null
    lastAppliedSensorPauseCutoffMonoMs = null
    localExerciseBaselineServerIds.clear()
    unresolvedWatchAddedExercises.clear()
    reconciledServerIds.clear()
    pendingLocalFinish = null
    pendingLocalFinishRef = null
    _localFinishStatus.value = LocalFinishStatus.NONE
    answeredPresetUpdateSessions.clear()
    pendingPhoneCompletedExerciseId = null
    pendingPhoneCompletedSetId = null
    telemetryAccumulator.clear()
    if (retiredThroughGeneration != null) {
      pendingFinishTelemetry.pruneThroughGenerationInMemory(retiredThroughGeneration)
      scope.launch(Dispatchers.IO) {
        directTelemetryIoMutex.withLock {
          directTelemetryRetryJob?.cancel()
          directTelemetryRetryJob = null
          directTelemetryRetryAttempts = 0
          ensurePendingDeferredPlansHydratedLocked()
          val prunedPlans = pendingDeferredResolutionPlans.entries.removeIf { (_, plan) ->
            plan.accountGen <= retiredThroughGeneration
          }
          latestDeferredPlanSeqBySession.clear()
          val plansOk = if (prunedPlans || pendingDeferredPlansDirty) {
            persistPendingDeferredPlansLocked()
          } else {
            true
          }
          val finishOk = pendingFinishTelemetry.pruneThroughGeneration(retiredThroughGeneration)
          val deferredOk = deferredWatchTelemetry.pruneRetired(retiredThroughGeneration)
          if (
            !finishOk ||
            !deferredOk ||
            !plansOk ||
            !pendingFinishTelemetry.isEmpty() ||
            pendingFinishTelemetry.hasDirtyPersistence() ||
            deferredWatchTelemetry.hasDirtyPersistence() ||
            pendingDeferredResolutionPlans.isNotEmpty() ||
            pendingDeferredPlansDirty
          ) {
            scheduleDirectTelemetryRetryLocked()
          }
        }
      }
    } else {
      pendingFinishTelemetry.clearInMemory()
      scope.launch(Dispatchers.IO) {
        directTelemetryIoMutex.withLock {
          directTelemetryRetryJob?.cancel()
          directTelemetryRetryJob = null
          directTelemetryRetryAttempts = 0
          ensurePendingDeferredPlansHydratedLocked()
          pendingDeferredResolutionPlans.clear()
          latestDeferredPlanSeqBySession.clear()
          val plansOk = persistPendingDeferredPlansLocked()
          val finishOk = pendingFinishTelemetry.retryPersistence()
          val deferredOk = deferredWatchTelemetry.clear()
          if (
            !finishOk ||
            !deferredOk ||
            !plansOk ||
            !pendingFinishTelemetry.isEmpty() ||
            pendingFinishTelemetry.hasDirtyPersistence() ||
            deferredWatchTelemetry.hasDirtyPersistence() ||
            pendingDeferredPlansDirty
          ) {
            scheduleDirectTelemetryRetryLocked()
          }
        }
      }
    }
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WORKOUT_SESSION, false)
  }

  fun dismissSummary() {
    unconfirmedCompletions.clear()
    targetRevision = Double.NEGATIVE_INFINITY
    targetOverrides = emptyMap()
    _plan.value = null
    _steps.value = emptyList()
    _stepIndex.value = 0
    _partStartSeconds.value = 0
    _completedSummary.value = null
    _workoutStartedAtMs.value = null
    _phase.value = Phase.IDLE
  }

  private fun stopRestInternal() {
    restTimerJob?.cancel()
    restTimerJob = null
    restCues.cancel()
    restEndsAtMs = 0L
    restTelemetryExerciseEntryId = null
    activeRestStartedAtMs = null
    _restRemainingSeconds.value = 0
    _restDurationSeconds.value = 0
    _restEndsAtMs.value = null
    _restPausedRemaining.value = null
  }

  private fun startRestTimer(seconds: Int) {
    pendingPhoneCompletedExerciseId = null
    pendingPhoneCompletedSetId = null
    val now = System.currentTimeMillis()
    val endsAt = now + seconds.toLong() * 1000L
    startRestUntil(endsAt, seconds, restStartedAtMs = now)
  }

  private fun startRestUntil(
    endsAtMs: Long,
    totalDurationSec: Int,
    restStartedAtMs: Long = endsAtMs - max(1, totalDurationSec).toLong() * 1000L
  ) {
    restTimerJob?.cancel()
    restCues.cancel()
    restEndsAtMs = endsAtMs
    activeRestStartedAtMs = restStartedAtMs
    _restEndsAtMs.value = endsAtMs
    _restDurationSeconds.value = max(1, totalDurationSec)
    _restPausedRemaining.value = null
    _restRemainingSeconds.value = max(0, ((endsAtMs - System.currentTimeMillis() + 500L) / 1000L).toInt())
    _phase.value = Phase.REST

    val cuesSec = countdownSeconds()
    val cuesOwnEnd = cuesSec > 0 && endsAtMs > System.currentTimeMillis()
    if (cuesOwnEnd) {
      restCues.schedule(
        endsAtMs = endsAtMs,
        seconds = cuesSec,
        tick = { Haptics.countdownTick() },
        end = { Haptics.countdownEnd() }
      )
    }

    restTimerJob = scope.launch {
      while (isActive && _phase.value == Phase.REST) {
        val rem = max(0, ((endsAtMs - System.currentTimeMillis() + 500L) / 1000L).toInt())
        _restRemainingSeconds.value = rem
        if (!cuesOwnEnd && !usesNewWorkoutView() && rem in 1..3) {
          Haptics.click()
        }
        if (System.currentTimeMillis() >= endsAtMs || rem <= 0) {
          if (!cuesOwnEnd) {
            if (usesNewWorkoutView()) Haptics.countdownEnd() else Haptics.start()
          }
          restTimerJob = null
          restEndsAtMs = 0L
          restTelemetryExerciseEntryId = null
          activeRestStartedAtMs = null
          _restRemainingSeconds.value = 0
          _restDurationSeconds.value = 0
          _restEndsAtMs.value = null
          _phase.value = Phase.ACTIVE_SET
          observeTelemetryStep()
          break
        }
        delay(500)
      }
    }
  }

  private fun startTicker() {
    tickerJob?.cancel()
    tickerJob = scope.launch {
      while (isActive && isWorkoutActive) {
        val now = System.currentTimeMillis()
        val monoNow = SystemClock.elapsedRealtime()
        val curPlan = _plan.value
        val pauseOffsetSec = curPlan?.excludedPauseSeconds ?: 0
        _elapsedSeconds.value = max(0, ((now - startedAtMs) / 1000L).toInt() - pauseOffsetSec)
        val isPaused = curPlan?.pausedAtMs != null
        val pausedAtMono = resolvePausedAtMonoMs(curPlan?.pausedAtMs, monoNowMs = monoNow, wallNowMs = now)
        syncRecoveredSensorPauseCutoff(isPaused = isPaused, pausedAtMonoMs = pausedAtMono)
        telemetryAccumulator.onActiveExerciseObserved(
          exerciseEntryId = activeTelemetryExerciseEntryId(),
          nowMs = monoNow,
          isPaused = isPaused,
          pausedAtMs = pausedAtMono
        )

        val capEnds = curPlan?.capEndsAtMs
        if (capEnds != null) {
          val rem = max(0, ((capEnds - now) / 1000L).toInt())
          _capRemainingSeconds.value = rem
        } else if (curPlan?.timeCapSeconds != null && curPlan.timeCapSeconds > 0) {
          _capRemainingSeconds.value = max(0, curPlan.timeCapSeconds - _elapsedSeconds.value)
        } else {
          _capRemainingSeconds.value = null
        }
        delay(1000)
      }
    }
  }

  private fun seedDraftsForCurrentStep() {
    val step = currentStep ?: return
    val u = weightUnit
    val vals = valuesFor(step)
    _draftReps.value = (vals.reps ?: 10.0).roundToInt()
    val kg = vals.weightKg ?: 20.0
    _draftWeight.value = u.displayedFromKg(kg)
    _draftDurationSeconds.value = vals.durationSec ?: vals.previousDurationSec ?: 30
    _draftDistanceKm.value = vals.distanceKm ?: 0.05
    _draftRpe.value = null
    _setTimerRunning.value = false
    _setTimerElapsedSeconds.value = 0
  }

  private fun flattenSteps(plan: ActiveWorkoutPlan): List<WorkoutStep> = plan.flattenSteps()

  companion object {
    const val GET_READY_SECONDS = 3
    private const val MAX_PENDING_RESOLUTION_PLANS = 32
    private const val KEY_PENDING_DEFERRED_PLANS = "pending_deferred_plans_v1"
    private val DIRECT_TELEMETRY_RETRY_DELAYS_MS = longArrayOf(2_000L, 5_000L, 15_000L, 30_000L, 60_000L)

    internal fun isAddExerciseAllowed(plan: ActiveWorkoutPlan?): Boolean =
      plan != null && !plan.startedDirectOnWatch

    internal fun rebaseHydratedResolutionPlan(
      plan: PendingResolutionPlan
    ): PendingResolutionPlan = plan.copy(seq = 0L)

    internal fun serializePendingResolutionPlans(
      plans: Map<String, PendingResolutionPlan>
    ): String? {
      if (plans.isEmpty()) return null
      val arr = JSONArray()
      for (plan in plans.values) {
        val exArr = JSONArray()
        for (ex in plan.exercises) {
          val exObj = JSONObject()
            .put("exerciseEntryId", ex.exerciseEntryId)
            .put("name", ex.name)
          ex.exerciseId?.trim()?.takeIf { it.isNotEmpty() }?.let { exObj.put("exerciseId", it) }
          exArr.put(exObj)
        }
        arr.put(
          JSONObject()
            .put("sessionId", plan.sessionId)
            .put("ownerId", plan.ownerId)
            .put("accountGen", plan.accountGen)
            .put("seq", plan.seq)
            .put("supportsWatchAddEntryId", plan.supportsWatchAddEntryId)
            .put("exercises", exArr)
        )
      }
      return arr.toString()
    }

    internal fun deserializePendingResolutionPlans(
      raw: String?
    ): LinkedHashMap<String, PendingResolutionPlan> {
      val result = LinkedHashMap<String, PendingResolutionPlan>()
      if (raw.isNullOrBlank()) return result
      try {
        val arr = JSONArray(raw)
        for (i in 0 until arr.length()) {
          val obj = arr.optJSONObject(i) ?: continue
          val sessionId = obj.optString("sessionId", "").trim()
          if (sessionId.isEmpty()) continue
          val ownerId = obj.optString("ownerId", "").trim()
          val accountGen = obj.optLong("accountGen", 0L)
          val seq = obj.optLong("seq", 0L)
          val exArr = obj.optJSONArray("exercises") ?: continue
          val exercises = mutableListOf<PlannedExercise>()
          for (j in 0 until exArr.length()) {
            val exObj = exArr.optJSONObject(j) ?: continue
            val entryId = exObj.optString("exerciseEntryId", "").trim()
            if (entryId.isEmpty()) continue
            exercises.add(
              PlannedExercise(
                exerciseEntryId = entryId,
                name = exObj.optString("name", ""),
                exerciseId = exObj.optString("exerciseId", "").trim().takeIf { it.isNotEmpty() },
                sets = emptyList()
              )
            )
          }
          if (exercises.isNotEmpty()) {
            result[sessionId] = PendingResolutionPlan(
              sessionId = sessionId,
              ownerId = ownerId,
              accountGen = accountGen,
              exercises = exercises,
              seq = seq,
              supportsWatchAddEntryId = obj.optBoolean("supportsWatchAddEntryId", false)
            )
          }
        }
      } catch (_: Throwable) {}
      return result
    }

    internal fun commitPrefsStringOrRollback(
      prefs: SharedPreferences,
      key: String,
      value: String?
    ): Boolean {
      val previous = prefs.getString(key, null)
      val editor = prefs.edit()
      if (value == null) editor.remove(key) else editor.putString(key, value)
      if (editor.commit()) return true
      // Restore the in-memory SharedPreferences map to `previous` so a later commit on this
      // file cannot inadvertently flush the rejected value to disk.
      val rollback = prefs.edit()
      if (previous == null) rollback.remove(key) else rollback.putString(key, previous)
      rollback.commit()
      return false
    }

    internal fun shouldApplyPresetStartResult(
      requestToken: Long,
      currentToken: Long,
      activeStartingPresetId: String?,
      expectedPresetId: String
    ): Boolean = requestToken == currentToken && activeStartingPresetId == expectedPresetId
  }
}

class RecordingStore(private val context: Context? = null) {
  var session: WearSessionTransport? = null
  var sensors: WatchSensorsController? = null
  var checkInStore: CheckInStore? = null

  private val _state = MutableStateFlow<RecordingState?>(null)
  val state: StateFlow<RecordingState?> = _state.asStateFlow()

  private val _liveHeartRate = MutableStateFlow<Double?>(null)
  val liveHeartRate: StateFlow<Double?> = _liveHeartRate.asStateFlow()

  private var streamingSessionId: String? = null

  val isActive: Boolean
    get() {
      val s = _state.value ?: return false
      return s.status == "recording" || s.status == "paused"
    }

  private fun buildOngoingConfig(next: RecordingState): WorkoutOngoingConfig {
    val label = when (next.activity.lowercase(Locale.ROOT)) {
      "walk" -> context?.getString(R.string.recording_activity_walk) ?: "Walk"
      "ride" -> context?.getString(R.string.recording_activity_ride) ?: "Ride"
      else -> context?.getString(R.string.recording_activity_run) ?: "Run"
    }
    return WorkoutOngoingConfig(
      label = label,
      startedAtEpochMs = next.startedAtMs,
      isPaused = next.status == "paused",
      excludedPausedMs = next.pausedMs.toLong().coerceAtLeast(0L)
    )
  }

  fun applyRemoteState(next: RecordingState) {
    if (next.status == "ended" || next.status == "finished") {
      _state.value = null
      _liveHeartRate.value = null
      checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.RECORDING, false)
      if (streamingSessionId != null) {
        streamingSessionId = null
        sensors?.stopWorkoutSensors(WorkoutSensorOwner.RECORDING)
      }
    } else {
      val prev = _state.value
      _state.value = next
      checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.RECORDING, true)
      val ongoingConfig = buildOngoingConfig(next)
      if (streamingSessionId != next.sessionId) {
        streamingSessionId = next.sessionId
        sensors?.startWorkoutSensors(
          owner = WorkoutSensorOwner.RECORDING,
          sessionId = next.sessionId,
          exerciseEntryIdProvider = { "recording" },
          enableGps = false,
          sendAsRecordingHr = true,
          ongoingConfig = ongoingConfig,
          onHeartRate = { bpm -> _liveHeartRate.value = bpm },
          onCalories = {},
          onDistance = {}
        )
      } else if (prev?.status != next.status ||
        prev?.pausedMs != next.pausedMs ||
        prev?.activity != next.activity ||
        prev?.startedAtMs != next.startedAtMs
      ) {
        sensors?.updateWorkoutOngoingStatus(WorkoutSensorOwner.RECORDING, ongoingConfig)
      }
    }
  }

  fun sendAction(action: String) {
    val s = _state.value ?: return
    session?.sendMessageOrQueue(OutboundPayloads.recordingControl(s.sessionId, action), "recordingControl")
    Haptics.click()
  }

  /** Silently clears mirrored recording state and sensors on sign-out or account switch. */
  fun resetForAccountClear() {
    _state.value = null
    _liveHeartRate.value = null
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.RECORDING, false)
    if (streamingSessionId != null) {
      streamingSessionId = null
      sensors?.stopWorkoutSensors(WorkoutSensorOwner.RECORDING)
    }
  }
}

class WatchRunStore(private val context: Context) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val prefs = context.getSharedPreferences("sparky_wear_runs", Context.MODE_PRIVATE)
  private val speaker = WatchRunSpeaker(context)

  var session: WearSessionTransport? = null
  var sensors: WatchSensorsController? = null
  var checkInStore: CheckInStore? = null

  private val _phase = MutableStateFlow(RunPhase.IDLE)
  val phase: StateFlow<RunPhase> = _phase.asStateFlow()

  private val _request = MutableStateFlow<WatchRunStartRequest?>(null)
  val request: StateFlow<WatchRunStartRequest?> = _request.asStateFlow()

  private val _settings = MutableStateFlow(WatchRunSettings())
  val settings: StateFlow<WatchRunSettings> = _settings.asStateFlow()

  private val _paceAlertEnabled = MutableStateFlow(false)
  val paceAlertEnabled: StateFlow<Boolean> = _paceAlertEnabled.asStateFlow()

  private val _heartRateAlertEnabled = MutableStateFlow(false)
  val heartRateAlertEnabled: StateFlow<Boolean> = _heartRateAlertEnabled.asStateFlow()

  private val _autoPaused = MutableStateFlow(false)
  val autoPaused: StateFlow<Boolean> = _autoPaused.asStateFlow()

  private val _elapsedSeconds = MutableStateFlow(0)
  val elapsedSeconds: StateFlow<Int> = _elapsedSeconds.asStateFlow()

  private val _distanceMeters = MutableStateFlow(0.0)
  val distanceMeters: StateFlow<Double> = _distanceMeters.asStateFlow()

  private val _heartRate = MutableStateFlow<Double?>(null)
  val heartRate: StateFlow<Double?> = _heartRate.asStateFlow()

  private val _activeCalories = MutableStateFlow(0.0)
  val activeCalories: StateFlow<Double> = _activeCalories.asStateFlow()

  private val _currentStepIndex = MutableStateFlow(0)
  val currentStepIndex: StateFlow<Int> = _currentStepIndex.asStateFlow()

  private val _stepRemainingSeconds = MutableStateFlow<Int?>(null)
  val stepRemainingSeconds: StateFlow<Int?> = _stepRemainingSeconds.asStateFlow()

  private val _lapCount = MutableStateFlow(0)
  val lapCount: StateFlow<Int> = _lapCount.asStateFlow()

  private val _activeAlertBanner = MutableStateFlow<String?>(null)
  val activeAlertBanner: StateFlow<String?> = _activeAlertBanner.asStateFlow()

  private var startedAtMs: Long = 0L
  private var stationarySeconds: Int = 0
  private var lastAlertAtSec: Int = -60
  private var tickerJob: Job? = null
  private val hrSeries = mutableListOf<List<Double>>()
  private val routeSeries = mutableListOf<List<Double>>()
  private val distanceSeries = mutableListOf<List<Double>>()
  private val laps = mutableListOf<Double>()
  private val lapDistances = mutableListOf<Double>()

  enum class RunPhase {
    IDLE, RUNNING, PAUSED, CONFIRMING_DISTANCE, COMPLETED
  }

  val usesMiles: Boolean
    get() = checkInStore?.watchContext?.value?.distanceUnit == "mi"

  val currentPaceSecondsPerKm: Double?
    get() {
      val distKm = _distanceMeters.value / 1000.0
      val sec = _elapsedSeconds.value
      if (distKm < 0.03 || sec < 5) return null
      return sec.toDouble() / distKm
    }

  fun startLocalRun(
    kind: String,
    place: String,
    plan: WatchRunPlan? = null,
    paceAlert: Boolean = false,
    heartRateAlert: Boolean = false
  ) {
    val ctx = checkInStore?.watchContext?.value
    val req = WatchRunStartRequest(
      requestId = UUID.randomUUID().toString(),
      kind = kind,
      place = place,
      requestedAtMs = System.currentTimeMillis(),
      plan = plan,
      settings = WatchRunSettings(
        autoPause = ctx?.runAutoPause ?: false,
        voiceCues = ctx?.runVoiceCues ?: true,
        paceBand = if (paceAlert) (ctx?.runPaceBand ?: WatchPaceBand.standard) else null,
        heartRateBand = if (heartRateAlert) (ctx?.runHeartRateBand ?: WatchHeartRateBand.standard) else null,
        checkInMinutes = ctx?.runCheckInMinutes
      )
    )
    startRun(req)
  }

  fun startRun(incoming: WatchRunStartRequest) {
    val ctx = checkInStore?.watchContext?.value
    val resolvedSettings = incoming.settings ?: WatchRunSettings(
      autoPause = ctx?.runAutoPause ?: false,
      voiceCues = ctx?.runVoiceCues ?: true,
      paceBand = ctx?.runPaceBand,
      heartRateBand = ctx?.runHeartRateBand,
      checkInMinutes = ctx?.runCheckInMinutes
    )
    _request.value = incoming
    _settings.value = resolvedSettings
    _paceAlertEnabled.value = resolvedSettings.paceBand != null
    _heartRateAlertEnabled.value = resolvedSettings.heartRateBand != null
    _autoPaused.value = false
    _elapsedSeconds.value = 0
    _distanceMeters.value = 0.0
    _heartRate.value = null
    _activeCalories.value = 0.0
    _currentStepIndex.value = 0
    _lapCount.value = 0
    _activeAlertBanner.value = null
    _stepRemainingSeconds.value = incoming.plan?.steps?.firstOrNull()?.seconds?.toInt()
    hrSeries.clear()
    routeSeries.clear()
    distanceSeries.clear()
    laps.clear()
    lapDistances.clear()
    stationarySeconds = 0
    lastAlertAtSec = -60
    startedAtMs = System.currentTimeMillis()
    _phase.value = RunPhase.RUNNING
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WATCH_RUN, true)

    val scale = getIndoorScale(incoming.kind)
    val baseStrideMeters = if (incoming.kind == "walk") 0.74 else 1.02
    val indoorStride = if (incoming.place == "indoor") baseStrideMeters * scale else 0.0

    var lastSensorMeters = 0.0
    sensors?.startWorkoutSensors(
      owner = WorkoutSensorOwner.WATCH_RUN,
      sessionId = incoming.requestId,
      exerciseEntryIdProvider = { incoming.kind },
      enableGps = incoming.place == "outdoor",
      indoorStrideMeters = indoorStride,
      ongoingConfig = buildOngoingConfig(incoming.kind, isPaused = false, startEpochMs = startedAtMs),
      onHeartRate = { bpm ->
        scope.launch {
          _heartRate.value = bpm
          val elapsedSec = _elapsedSeconds.value.toDouble()
          hrSeries.add(listOf(elapsedSec, bpm))
        }
      },
      onCalories = { kcal ->
        scope.launch { _activeCalories.value = kcal }
      },
      onDistance = { meters ->
        scope.launch {
          val delta = (meters - lastSensorMeters).coerceAtLeast(0.0)
          lastSensorMeters = meters
          if (_phase.value == RunPhase.RUNNING) {
            val next = _distanceMeters.value + delta
            _distanceMeters.value = next
            distanceSeries.add(listOf(_elapsedSeconds.value.toDouble(), next))
          }
        }
      },
      onLocationPoint = { lat, lon, tsMs ->
        scope.launch { routeSeries.add(listOf(lat, lon, tsMs.toDouble())) }
      }
    )

    val localizedPlace = if (incoming.place == "indoor") {
      context.getString(R.string.run_place_indoor)
    } else {
      context.getString(R.string.run_place_outdoor)
    }
    val localizedKind = if (incoming.kind == "walk") {
      context.getString(R.string.run_kind_walk)
    } else {
      context.getString(R.string.run_kind_run)
    }
    val startCue = incoming.plan?.startText ?: incoming.plan?.steps?.firstOrNull()?.label
      ?: context.getString(R.string.run_cue_starting, localizedPlace, localizedKind)
    emitVoiceCue(startCue)

    startTicker()
    Haptics.start()
  }

  private val handledControlIds = LinkedHashSet<String>()

  fun discardRun() {
    tickerJob?.cancel()
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WATCH_RUN)
    dismiss()
  }

  fun handleRemoteControl(action: String, json: JSONObject? = null) {
    val controlId = json?.optStringOrNull("controlId")
    if (controlId != null && !handledControlIds.add(controlId)) return
    if (handledControlIds.size > 200) {
      handledControlIds.remove(handledControlIds.first())
    }
    when (action) {
      "pause" -> pause()
      "resume" -> resume()
      "stop", "end", "finish" -> finish()
      "discard" -> discardRun()
      "skip", "skipStep" -> skipStep()
      "lap" -> markLap()
      "autoPauseOn", "autoPauseOff" -> {
        val enabled = action == "autoPauseOn"
        _settings.value = _settings.value.copy(autoPause = enabled)
        if (!enabled && _autoPaused.value) {
          _autoPaused.value = false
          _phase.value = RunPhase.RUNNING
          updateRunOngoingStatus(isPaused = false)
        }
        broadcastRunLive()
      }
      "voiceCuesOn", "voiceCuesOff" -> {
        _settings.value = _settings.value.copy(voiceCues = action == "voiceCuesOn")
        broadcastRunLive()
      }
      "paceAlertOn", "paceAlertOff" -> {
        val enabled = action == "paceAlertOn"
        _paceAlertEnabled.value = enabled
        val cur = _settings.value
        if (enabled && cur.paceBand == null) {
          _settings.value = cur.copy(
            paceBand = checkInStore?.watchContext?.value?.runPaceBand ?: WatchPaceBand.standard
          )
        }
        broadcastRunLive()
      }
      "heartRateAlertOn", "heartRateAlertOff" -> {
        val enabled = action == "heartRateAlertOn"
        _heartRateAlertEnabled.value = enabled
        val cur = _settings.value
        if (enabled && cur.heartRateBand == null) {
          _settings.value = cur.copy(
            heartRateBand = checkInStore?.watchContext?.value?.runHeartRateBand ?: WatchHeartRateBand.standard
          )
        }
        broadcastRunLive()
      }
      "settings" -> {
        if (json != null) {
          val cur = _settings.value
          val nextAutoPause = json.optBooleanOrNull("autoPause") ?: cur.autoPause
          val nextVoiceCues = json.optBooleanOrNull("voiceCues") ?: cur.voiceCues
          _settings.value = cur.copy(autoPause = nextAutoPause, voiceCues = nextVoiceCues)
          json.optBooleanOrNull("paceAlert")?.let { _paceAlertEnabled.value = it }
          json.optBooleanOrNull("heartRateAlert")?.let { _heartRateAlertEnabled.value = it }
        }
      }
    }
  }

  fun acknowledgeCue(id: String) {
    // Phone acknowledged speaking cue
  }

  fun toggleAutoPause() {
    val cur = _settings.value
    _settings.value = cur.copy(autoPause = !cur.autoPause)
    if (!_settings.value.autoPause && _autoPaused.value) {
      _autoPaused.value = false
      _phase.value = RunPhase.RUNNING
      updateRunOngoingStatus(isPaused = false)
    }
    Haptics.click()
  }

  fun toggleVoiceCues() {
    val cur = _settings.value
    _settings.value = cur.copy(voiceCues = !cur.voiceCues)
    Haptics.click()
  }

  fun togglePaceAlert() {
    val next = !_paceAlertEnabled.value
    _paceAlertEnabled.value = next
    val cur = _settings.value
    if (next && cur.paceBand == null) {
      _settings.value = cur.copy(paceBand = checkInStore?.watchContext?.value?.runPaceBand ?: WatchPaceBand.standard)
    }
    Haptics.click()
  }

  fun toggleHeartRateAlert() {
    val next = !_heartRateAlertEnabled.value
    _heartRateAlertEnabled.value = next
    val cur = _settings.value
    if (next && cur.heartRateBand == null) {
      _settings.value = cur.copy(heartRateBand = checkInStore?.watchContext?.value?.runHeartRateBand ?: WatchHeartRateBand.standard)
    }
    Haptics.click()
  }

  fun testVoiceCue() {
    speaker.speak(context.getString(R.string.run_cue_test))
    Haptics.click()
  }

  fun markLap() {
    if (_phase.value != RunPhase.RUNNING && _phase.value != RunPhase.PAUSED) return
    val prevLapTime = laps.sum()
    val lapDuration = max(1.0, _elapsedSeconds.value.toDouble() - prevLapTime)
    val prevLapDist = lapDistances.sum()
    val lapDist = max(0.0, _distanceMeters.value - prevLapDist)
    laps.add(lapDuration)
    lapDistances.add(lapDist)
    _lapCount.value = laps.size
    emitVoiceCue(context.getString(R.string.run_cue_lap, laps.size))
    Haptics.directionUp()
  }

  private fun buildOngoingConfig(
    kind: String,
    isPaused: Boolean,
    startEpochMs: Long = System.currentTimeMillis() - (_elapsedSeconds.value * 1000L)
  ): WorkoutOngoingConfig {
    val label = if (kind == "walk") {
      context.getString(R.string.cardio_kind_walk)
    } else {
      context.getString(R.string.cardio_kind_run)
    }
    return WorkoutOngoingConfig(
      label = label,
      startedAtEpochMs = startEpochMs,
      isPaused = isPaused
    )
  }

  private fun updateRunOngoingStatus(isPaused: Boolean) {
    val req = _request.value ?: return
    sensors?.updateWorkoutOngoingStatus(
      WorkoutSensorOwner.WATCH_RUN,
      buildOngoingConfig(req.kind, isPaused = isPaused)
    )
  }

  fun pause() {
    if (_phase.value == RunPhase.RUNNING) {
      _autoPaused.value = false
      _phase.value = RunPhase.PAUSED
      updateRunOngoingStatus(isPaused = true)
      broadcastRunLive()
      Haptics.stop()
    }
  }

  fun resume() {
    if (_phase.value == RunPhase.PAUSED) {
      _autoPaused.value = false
      _phase.value = RunPhase.RUNNING
      updateRunOngoingStatus(isPaused = false)
      broadcastRunLive()
      Haptics.start()
    }
  }

  fun skipStep() {
    val steps = _request.value?.plan?.steps ?: return
    val next = _currentStepIndex.value + 1
    if (next < steps.size) {
      _currentStepIndex.value = next
      _stepRemainingSeconds.value = steps[next].seconds.toInt()
      emitVoiceCue(steps[next].label)
      Haptics.directionUp()
    }
  }

  fun finish() {
    val req = _request.value ?: return
    tickerJob?.cancel()
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WATCH_RUN)
    if (req.place == "indoor" && _distanceMeters.value > 10.0) {
      _phase.value = RunPhase.CONFIRMING_DISTANCE
      Haptics.stop()
    } else {
      completeAndSendRun(actualDistanceMeters = null)
    }
  }

  fun confirmDistance(actualMeters: Double?) {
    completeAndSendRun(actualDistanceMeters = actualMeters)
  }

  private fun completeAndSendRun(actualDistanceMeters: Double?) {
    val req = _request.value ?: return
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WATCH_RUN, false)
    val estimated = _distanceMeters.value
    val finalMeters = actualDistanceMeters?.takeIf { it > 0.0 } ?: estimated
    val prevScale = getIndoorScale(req.kind)
    val nextScale = if (req.place == "indoor" && actualDistanceMeters != null && estimated > 50.0) {
      val ratio = (actualDistanceMeters / estimated).coerceIn(0.5, 1.5)
      val blended = (prevScale * 0.5) + (prevScale * ratio * 0.5)
      saveIndoorScale(req.kind, blended.coerceIn(0.5, 1.5))
      blended.coerceIn(0.5, 1.5)
    } else prevScale

    _distanceMeters.value = finalMeters
    val endedAtMs = System.currentTimeMillis()
    val result = WatchRunResult(
      clientId = UUID.randomUUID().toString(),
      kind = req.kind,
      place = req.place,
      startedAtMs = startedAtMs,
      endedAtMs = endedAtMs,
      activeSeconds = _elapsedSeconds.value,
      distanceMeters = finalMeters,
      activeEnergyKcal = _activeCalories.value,
      route = routeSeries.toList(),
      heartRate = hrSeries.toList(),
      laps = laps.toList(),
      lapDistances = lapDistances.toList(),
      distanceSeries = distanceSeries.toList(),
      plan = req.plan,
      planCompleted = true,
      distanceScale = nextScale,
      estimatedDistanceMeters = if (req.place == "indoor") estimated else null
    )

    req.plan?.doneText?.let { emitVoiceCue(it) }
    session?.sendWatchRunFinished(result)
    _phase.value = RunPhase.COMPLETED
    Haptics.success()
  }

  fun dismiss() {
    tickerJob?.cancel()
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WATCH_RUN, false)
    _request.value = null
    _phase.value = RunPhase.IDLE
  }

  /** Silently retires any active standalone run state and sensors on sign-out or account switch. */
  fun resetForAccountClear() {
    tickerJob?.cancel()
    tickerJob = null
    startedAtMs = 0L
    stationarySeconds = 0
    lastAlertAtSec = -60
    _request.value = null
    _autoPaused.value = false
    _elapsedSeconds.value = 0
    _distanceMeters.value = 0.0
    _heartRate.value = null
    _activeCalories.value = 0.0
    _currentStepIndex.value = 0
    _stepRemainingSeconds.value = null
    _lapCount.value = 0
    _activeAlertBanner.value = null
    hrSeries.clear()
    routeSeries.clear()
    distanceSeries.clear()
    laps.clear()
    lapDistances.clear()
    _phase.value = RunPhase.IDLE
    sensors?.stopWorkoutSensors(WorkoutSensorOwner.WATCH_RUN)
    checkInStore?.setWorkoutPageActive(WorkoutSensorOwner.WATCH_RUN, false)
  }

  private fun emitVoiceCue(text: String) {
    if (!_settings.value.voiceCues || text.isBlank()) return
    speaker.speak(text)
    val id = UUID.randomUUID().toString()
    session?.sendMessageOrQueue(OutboundPayloads.runCue(id, text), "runCue")
  }

  private fun getIndoorScale(kind: String): Double {
    val ctxScale = checkInStore?.watchContext?.value?.indoorDistanceScale
    val defaultScale = if (kind == "walk") (ctxScale?.walk ?: 1.0) else (ctxScale?.run ?: 1.0)
    return prefs.getFloat("indoor_scale_$kind", defaultScale.toFloat()).toDouble()
  }

  private fun saveIndoorScale(kind: String, scale: Double) {
    prefs.edit().putFloat("indoor_scale_$kind", scale.toFloat()).apply()
  }

  private fun broadcastRunLive() {
    val req = _request.value ?: return
    val steps = req.plan?.steps.orEmpty()
    val curStep = steps.getOrNull(_currentStepIndex.value)
    val nextStep = steps.getOrNull(_currentStepIndex.value + 1)
    val status = when (_phase.value) {
      RunPhase.RUNNING -> "running"
      RunPhase.PAUSED -> "paused"
      else -> "ended"
    }
    val payload = OutboundPayloads.runLive(
      runId = req.requestId,
      kind = req.kind,
      place = req.place,
      status = status,
      autoPaused = _autoPaused.value,
      settings = _settings.value,
      paceAlert = _paceAlertEnabled.value,
      heartRateAlert = _heartRateAlertEnabled.value,
      elapsed = _elapsedSeconds.value.toDouble(),
      distanceMeters = _distanceMeters.value,
      heartRate = _heartRate.value,
      energyKcal = _activeCalories.value,
      lapCount = _lapCount.value,
      stepLabel = curStep?.label,
      stepRemaining = _stepRemainingSeconds.value?.toDouble(),
      nextLabel = nextStep?.label,
      requestId = req.requestId
    )
    session?.sendLiveOnly(payload)
  }

  private fun checkPaceAndHrAlerts(elapsedSec: Int) {
    if (elapsedSec - lastAlertAtSec < 45 || elapsedSec < 30) return
    val steps = _request.value?.plan?.steps.orEmpty()
    val curStep = steps.getOrNull(_currentStepIndex.value)

    if (_heartRateAlertEnabled.value) {
      val band = curStep?.heartRate ?: _settings.value.heartRateBand
      val bpm = _heartRate.value
      if (band != null && bpm != null) {
        if (bpm > band.maxBpm) {
          val msg = context.getString(R.string.run_alert_hr_high, bpm.toInt())
          _activeAlertBanner.value = msg
          lastAlertAtSec = elapsedSec
          emitVoiceCue(msg)
          Haptics.warning()
          return
        } else if (bpm < band.minBpm) {
          val msg = context.getString(R.string.run_alert_hr_low, bpm.toInt())
          _activeAlertBanner.value = msg
          lastAlertAtSec = elapsedSec
          emitVoiceCue(msg)
          Haptics.warning()
          return
        }
      }
    }

    if (_paceAlertEnabled.value) {
      val band = curStep?.pace ?: _settings.value.paceBand
      val paceSecKm = currentPaceSecondsPerKm
      if (band != null && paceSecKm != null) {
        if (paceSecKm > band.maxSecondsPerKm) {
          val msg = context.getString(R.string.run_alert_pace_below)
          _activeAlertBanner.value = msg
          lastAlertAtSec = elapsedSec
          emitVoiceCue(msg)
          Haptics.warning()
          return
        } else if (paceSecKm < band.minSecondsPerKm) {
          val msg = context.getString(R.string.run_alert_pace_above)
          _activeAlertBanner.value = msg
          lastAlertAtSec = elapsedSec
          emitVoiceCue(msg)
          Haptics.warning()
          return
        }
      }
    }

    if (elapsedSec - lastAlertAtSec >= 10) {
      _activeAlertBanner.value = null
    }
  }

  private fun startTicker() {
    tickerJob?.cancel()
    tickerJob = scope.launch {
      while (isActive && (_phase.value == RunPhase.RUNNING || _phase.value == RunPhase.PAUSED)) {
        delay(1000)

        var autoResumed = false
        // Auto-pause check
        if (_settings.value.autoPause) {
          val speed = sensors?.effectiveSpeedMps() ?: 1.0
          if (_phase.value == RunPhase.RUNNING) {
            if (speed < 0.45 && _elapsedSeconds.value > 10) {
              stationarySeconds += 1
              if (stationarySeconds >= 5) {
                _autoPaused.value = true
                _phase.value = RunPhase.PAUSED
                updateRunOngoingStatus(isPaused = true)
                Haptics.stop()
              }
            } else {
              stationarySeconds = 0
            }
          } else if (_phase.value == RunPhase.PAUSED && _autoPaused.value && speed >= 0.7) {
            stationarySeconds = 0
            _autoPaused.value = false
            _phase.value = RunPhase.RUNNING
            autoResumed = true
            Haptics.start()
          }
        }

        if (_phase.value == RunPhase.RUNNING) {
          val nextElapsed = _elapsedSeconds.value + 1
          _elapsedSeconds.value = nextElapsed
          if (autoResumed) {
            updateRunOngoingStatus(isPaused = false)
          }

          val checkInMins = _settings.value.checkInMinutes
          if (checkInMins != null && checkInMins > 0 && nextElapsed % (checkInMins * 60) == 0) {
            val distKm = _distanceMeters.value / 1000.0
            emitVoiceCue(context.getString(R.string.run_cue_checkin_km, nextElapsed / 60, distKm))
          }

          checkPaceAndHrAlerts(nextElapsed)

          val rem = _stepRemainingSeconds.value
          if (rem != null) {
            if (rem > 1) {
              _stepRemainingSeconds.value = rem - 1
            } else {
              val steps = _request.value?.plan?.steps.orEmpty()
              val nextIdx = _currentStepIndex.value + 1
              if (nextIdx < steps.size) {
                _currentStepIndex.value = nextIdx
                _stepRemainingSeconds.value = steps[nextIdx].seconds.toInt()
                emitVoiceCue(steps[nextIdx].label)
                Haptics.directionUp()
              } else {
                _stepRemainingSeconds.value = null
                finish()
              }
            }
          }
        }

        if (_elapsedSeconds.value % 3 == 0) {
          broadcastRunLive()
        }
      }
    }
  }
}

private val EMPTY_DIRECT_WORKOUT_CONFLICTS: StateFlow<List<WearSessionManager.DirectWorkoutConflict>> =
  MutableStateFlow<List<WearSessionManager.DirectWorkoutConflict>>(emptyList()).asStateFlow()

interface WearSessionTransport {
  fun sendWeightCheckIn(payload: JSONObject, onResult: (Boolean) -> Unit)
  fun sendWorkoutStartRequest(payload: JSONObject, onResult: (Boolean) -> Unit)
  fun sendMessageOrQueue(payload: JSONObject, queueType: String)
  fun sendLiveOnly(payload: JSONObject) {}
  fun sendWatchRunFinished(result: WatchRunResult)
  fun sendHeartRateBatch(batch: HeartRateBatch)
  fun sendDirectWatchTelemetry(batches: List<HeartRateBatch>) {}
  suspend fun submitDirectWatchTelemetry(
    batches: List<HeartRateBatch>,
    expectedOwnerId: String? = null,
    expectedAccountGen: Long? = null
  ): Set<String> = emptySet()
  suspend fun submitDirectWorkoutStop(
    payload: JSONObject,
    expectedOwnerId: String,
    expectedAccountGen: Long
  ): Boolean = false
  fun cancelWaterTap(clientId: String, ownerId: String) {}
  fun clearQueuedWatchTransfers(retiredThroughGeneration: Long = 0L) {}
  fun isClientIdInFlight(clientId: String): Boolean = false
  fun onOwnerConfirmed() {}
  fun refreshLiveFromServerThrottled(force: Boolean = false) {}
  val directWorkoutConflicts: StateFlow<List<WearSessionManager.DirectWorkoutConflict>>
    get() = EMPTY_DIRECT_WORKOUT_CONFLICTS
  suspend fun inspectDirectWorkoutConflictServerState(
    conflict: WearSessionManager.DirectWorkoutConflict
  ): WearDirectApiClient.WorkoutConflictServerInspection =
    WearDirectApiClient.WorkoutConflictServerInspection.Unavailable
  fun retryDirectWorkoutConflict(opId: String, reviewedRevision: Int? = null): Boolean = false
  fun dismissDirectWorkoutConflict(opId: String): Boolean = false
}
