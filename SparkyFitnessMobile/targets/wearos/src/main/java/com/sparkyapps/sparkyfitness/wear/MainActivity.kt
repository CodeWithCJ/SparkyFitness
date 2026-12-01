package com.sparkyapps.sparkyfitness.wear

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.wear.compose.foundation.LocalAmbientModeManager
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.PagerDefaults
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.foundation.rememberAmbientModeManager
import androidx.wear.compose.material3.AnimatedPage
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.HorizontalPagerScaffold
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.PagerScaffoldDefaults
import kotlin.math.abs

class MainActivity : ComponentActivity() {
  private lateinit var sessionManager: WearSessionManager
  private var hadNotificationPermission: Boolean = false

  @Deprecated("Deprecated in Java")
  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (Manifest.permission.ACTIVITY_RECOGNITION in permissions) {
      sessionManager.sensorsController.startPassiveStepCounter { stepsToday ->
        sessionManager.checkInStore.updateLiveSteps(stepsToday)
      }
    }
    hadNotificationPermission = hasNotificationPermission()
    WorkoutSensorForegroundService.refreshIfActive(applicationContext)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    sessionManager = WearSessionManager.getInstance(applicationContext)
    requestNeededPermissions()
    handleNavigationIntent(intent)

    setContent {
      val ambientModeManager = rememberAmbientModeManager()
      CompositionLocalProvider(LocalAmbientModeManager provides ambientModeManager) {
        SparkyWearTheme {
          val workoutPhase by sessionManager.workoutStore.phase.collectAsState()
          val runPhase by sessionManager.runStore.phase.collectAsState()
          val recordingState by sessionManager.recordingStore.state.collectAsState()
          val keepScreenOn = workoutPhase != WorkoutSessionStore.Phase.IDLE ||
            runPhase != WatchRunStore.RunPhase.IDLE ||
            recordingState != null

          LaunchedEffect(keepScreenOn) {
            if (keepScreenOn) {
              window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
              window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
          }

          SparkyWearRoot(sessionManager = sessionManager)
        }
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleNavigationIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    val nowHasNotificationPermission = hasNotificationPermission()
    WorkoutSensorForegroundService.refreshIfActive(
      context = applicationContext,
      repostFallbackIfNotPromoted = !hadNotificationPermission && nowHasNotificationPermission
    )
    hadNotificationPermission = nowHasNotificationPermission
    sessionManager.checkInStore.pruneStaleDayData()
    sessionManager.checkInStore.refreshWorkoutPagePinning()
    sessionManager.pullInitialDataItems()
    ComplicationUpdater.requestAll(applicationContext)
    TileUpdater.requestAll(applicationContext)
  }

  private fun handleNavigationIntent(intent: Intent?) {
    if (intent == null) return
    val targetPageExtra = intent.getStringExtra("target_page")
    if (targetPageExtra != null) {
      if (targetPageExtra == "sleep") {
        sessionManager.requestSleepDetail()
        return
      }
      WatchPage.fromKey(targetPageExtra)?.let { page ->
        sessionManager.requestNavigateTo(page)
        return
      }
    }
    val data = intent.data ?: return
    if (data.scheme == "sparkyfitness" && data.host == "watch") {
      val seg = data.pathSegments.firstOrNull()
      if (seg == "sleep") {
        sessionManager.requestSleepDetail()
        return
      }
      val page = when (seg) {
        "goals" -> WatchPage.GOALS
        "water" -> WatchPage.WATER
        "meds", "medications" -> WatchPage.MEDICATIONS
        "weight", "entry" -> WatchPage.ENTRY
        "trend" -> WatchPage.TREND
        "workout", "run" -> WatchPage.WORKOUT
        "fasting" -> WatchPage.FASTING
        "steps" -> WatchPage.STEPS
        else -> null
      }
      if (page != null) {
        sessionManager.requestNavigateTo(page)
      }
    }
  }

  private fun hasNotificationPermission(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
      ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.POST_NOTIFICATIONS
      ) == PackageManager.PERMISSION_GRANTED

  private fun requestNeededPermissions() {
    val requested = buildList {
      add(Manifest.permission.BODY_SENSORS)
      add(Manifest.permission.ACTIVITY_RECOGNITION)
      add(Manifest.permission.ACCESS_FINE_LOCATION)
      add(Manifest.permission.ACCESS_COARSE_LOCATION)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        add(Manifest.permission.POST_NOTIFICATIONS)
      }
    }
    val perms = requested.filter {
      ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
    }
    if (perms.isNotEmpty()) {
      ActivityCompat.requestPermissions(this, perms.toTypedArray(), 1001)
    }
  }
}

/**
 * Root Wear OS Material 3 Expressive container: single [AppScaffold] hosting either
 * the modal [SleepDetailPage] or the [HorizontalPagerScaffold] deck of enabled watch pages.
 *
 * While a workout is active and Wear OS system Media Controls are available, [WatchPage.WORKOUT]
 * is pinned to the rightmost page so swiping left past the right edge launches the watch's
 * built-in Media Controls directly atop this task (and swiping right pops straight back).
 */
@Composable
fun SparkyWearRoot(sessionManager: WearSessionManager) {
  val context = LocalContext.current
  val density = LocalDensity.current
  val enabledPages by sessionManager.checkInStore.enabledPages.collectAsState()
  val workoutActive by sessionManager.checkInStore.workoutActive.collectAsState()
  val requestedPage by sessionManager.requestedPage.collectAsState()
  val showSleepDetail by sessionManager.showSleepDetail.collectAsState()
  val pages = if (enabledPages.isNotEmpty()) enabledPages else WatchPage.defaultOrder

  var hasWorkoutOverlay by remember { mutableStateOf(false) }
  var systemMediaControlsAvailable by remember(context) {
    mutableStateOf(isSystemMediaControlsAvailable(context))
  }
  var overswipeState by remember { mutableStateOf(WorkoutMediaOverswipe.State()) }

  LaunchedEffect(workoutActive) {
    if (workoutActive) {
      systemMediaControlsAvailable = isSystemMediaControlsAvailable(context)
    } else {
      hasWorkoutOverlay = false
    }
  }

  DisposableEffect(context) {
    val lifecycle = (context as? LifecycleOwner)?.lifecycle
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_PAUSE -> {
          overswipeState = WorkoutMediaOverswipe.resetGesture(overswipeState)
        }
        Lifecycle.Event.ON_RESUME -> {
          systemMediaControlsAvailable = isSystemMediaControlsAvailable(context)
        }
        else -> Unit
      }
    }
    lifecycle?.addObserver(observer)
    onDispose { lifecycle?.removeObserver(observer) }
  }

  BackHandler(enabled = showSleepDetail) {
    sessionManager.dismissSleepDetail()
  }

  val pagerState = rememberPagerState(
    initialPage = 0,
    pageCount = { pages.size }
  )

  var trackedPages by remember { mutableStateOf(pages) }
  var trackedPage by remember { mutableStateOf(pages.firstOrNull() ?: WatchPage.GOALS) }

  LaunchedEffect(requestedPage, pages, pagerState.currentPage) {
    val rawTarget = requestedPage
    if (rawTarget != null) {
      val target = CheckInStore.resolveNavigationPage(rawTarget, pages)
      val idx = pages.indexOf(target)
      if (idx >= 0) {
        pagerState.scrollToPage(idx)
      }
      trackedPages = pages
      trackedPage = target
      sessionManager.consumeRequestedPage()
      return@LaunchedEffect
    }
    if (pages != trackedPages) {
      val newIdx = resolveReorderedPageIndex(
        newPages = pages,
        previousPage = trackedPage,
        currentIndex = pagerState.currentPage
      )
      trackedPages = pages
      if (newIdx != null && newIdx != pagerState.currentPage) {
        pagerState.scrollToPage(newIdx)
        trackedPage = pages[newIdx]
      } else {
        trackedPage = pages.getOrElse(pagerState.currentPage) { WatchPage.GOALS }
      }
    } else {
      trackedPage = pages.getOrElse(pagerState.currentPage) { WatchPage.GOALS }
    }
  }

  val overswipeEnabled = !showSleepDetail && WorkoutMediaOverswipe.isEnabled(
    workoutActive = workoutActive,
    systemMediaControlsAvailable = systemMediaControlsAvailable,
    hasActiveOverlay = hasWorkoutOverlay,
    currentPage = pages.getOrNull(pagerState.currentPage),
    currentPageIndex = pagerState.currentPage,
    settledPageIndex = pagerState.settledPage,
    lastPageIndex = pages.lastIndex
  )

  val layoutDirection = LocalLayoutDirection.current
  val isRtl = layoutDirection == LayoutDirection.Rtl

  LaunchedEffect(overswipeEnabled, layoutDirection) {
    if (overswipeState.dragPx != 0f || overswipeState.launchedThisGesture) {
      overswipeState = WorkoutMediaOverswipe.resetGesture(overswipeState)
    }
  }

  val overswipeThresholds = remember(density.density) {
    WorkoutMediaOverswipe.Thresholds.fromDensity(density.density)
  }
  val currentOverswipeEnabled by rememberUpdatedState(overswipeEnabled)
  val currentThresholds by rememberUpdatedState(overswipeThresholds)
  val currentIsRtl by rememberUpdatedState(isRtl)

  val mediaOverswipeConnection = remember(context) {
    object : NestedScrollConnection {
      override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        if (source != NestedScrollSource.UserInput) return Offset.Zero
        val state = overswipeState
        if (state.dragPx <= 0f && !state.launchedThisGesture) return Offset.Zero
        val rtl = currentIsRtl
        val result = WorkoutMediaOverswipe.onPreScrollRetract(
          state = state,
          availableX = WorkoutMediaOverswipe.toLogicalX(available.x, rtl)
        )
        overswipeState = result.state
        return Offset(WorkoutMediaOverswipe.toPhysicalX(result.consumedX, rtl), 0f)
      }

      override fun onPostScroll(
        consumed: Offset,
        available: Offset,
        source: NestedScrollSource
      ): Offset {
        if (source != NestedScrollSource.UserInput) return Offset.Zero
        if (!currentOverswipeEnabled) return Offset.Zero
        val rtl = currentIsRtl
        val logicalX = WorkoutMediaOverswipe.toLogicalX(available.x, rtl)
        if (logicalX >= 0f || abs(available.x) < abs(available.y)) return Offset.Zero
        val result = WorkoutMediaOverswipe.onPostScrollLeftEdge(
          state = overswipeState,
          availableX = logicalX,
          thresholds = currentThresholds,
          nowElapsedMs = SystemClock.elapsedRealtime()
        )
        overswipeState = result.state
        if (result.shouldLaunch && launchSystemMediaControls(context)) {
          Haptics.click()
        }
        return Offset(WorkoutMediaOverswipe.toPhysicalX(result.consumedX, rtl), 0f)
      }

      override suspend fun onPreFling(available: Velocity): Velocity {
        val state = overswipeState
        if (state.dragPx <= 0f && !state.launchedThisGesture) return Velocity.Zero
        val rtl = currentIsRtl
        val logicalVelocityX = WorkoutMediaOverswipe.toLogicalX(available.x, rtl)
        val result = if (currentOverswipeEnabled) {
          WorkoutMediaOverswipe.onRelease(
            state = state,
            velocityX = logicalVelocityX,
            thresholds = currentThresholds,
            nowElapsedMs = SystemClock.elapsedRealtime()
          )
        } else {
          WorkoutMediaOverswipe.ReleaseResult(
            state = WorkoutMediaOverswipe.resetGesture(state),
            shouldLaunch = false
          )
        }
        overswipeState = result.state
        if (result.shouldLaunch && launchSystemMediaControls(context)) {
          Haptics.click()
        }
        return if (state.launchedThisGesture || logicalVelocityX < 0f) Velocity(available.x, 0f) else Velocity.Zero
      }

      override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
        if (overswipeState.dragPx != 0f || overswipeState.launchedThisGesture) {
          overswipeState = WorkoutMediaOverswipe.resetGesture(overswipeState)
        }
        return Velocity.Zero
      }
    }
  }

  val targetPeekProgress = WorkoutMediaOverswipe.peekProgress(
    dragPx = overswipeState.dragPx,
    triggerDragPx = overswipeThresholds.triggerDragPx
  )
  val animatedPeekProgress by animateFloatAsState(
    targetValue = targetPeekProgress,
    animationSpec = if (overswipeState.dragPx > 0f) snap() else MaterialTheme.motionScheme.fastSpatialSpec(),
    label = "media_overswipe_peek"
  )

  AppScaffold(
    modifier = Modifier
      .fillMaxSize()
      .background(Color.Black)
  ) {
    if (showSleepDetail) {
      SleepDetailPage(
        store = sessionManager.checkInStore,
        onDismiss = { sessionManager.dismissSleepDetail() }
      )
    } else {
      Box(
        modifier = Modifier
          .fillMaxSize()
          .nestedScroll(mediaOverswipeConnection)
      ) {
        HorizontalPagerScaffold(pagerState = pagerState) {
          HorizontalPager(
            state = pagerState,
            key = { idx -> pages.getOrNull(idx)?.key ?: idx },
            modifier = Modifier.fillMaxSize(),
            flingBehavior = PagerDefaults.snapFlingBehavior(
              state = pagerState,
              maxFlingPages = 1,
              snapPositionalThreshold = PagerScaffoldDefaults.HighSnapPositionalThreshold,
              snapAnimationSpec = MaterialTheme.motionScheme.defaultSpatialSpec()
            ),
            rotaryScrollableBehavior = null
          ) { pageIdx ->
            AnimatedPage(pageIndex = pageIdx, pagerState = pagerState) {
              val isCurrentPage = pagerState.currentPage == pageIdx && !pagerState.isScrollInProgress
              when (pages.getOrElse(pageIdx) { WatchPage.GOALS }) {
                WatchPage.GOALS -> GoalsSummaryPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.WATER -> WaterPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.MEDICATIONS -> MedicationListPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.ENTRY -> WeightEntryPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.TREND -> TrendChartPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.WORKOUT -> WorkoutContainerPage(
                  checkInStore = sessionManager.checkInStore,
                  workoutStore = sessionManager.workoutStore,
                  recordingStore = sessionManager.recordingStore,
                  runStore = sessionManager.runStore,
                  isCurrentPage = isCurrentPage,
                  onOverlayChanged = { hasWorkoutOverlay = it }
                )
                WatchPage.FASTING -> FastingPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
                WatchPage.STEPS -> StepsPage(store = sessionManager.checkInStore, isCurrentPage = isCurrentPage)
              }
            }
          }
        }
        if (animatedPeekProgress > 0.01f) {
          WorkoutMediaPeekIndicator(
            progress = animatedPeekProgress,
            modifier = Modifier.align(Alignment.CenterEnd)
          )
        }
      }
    }
  }
}

@Composable
private fun WorkoutMediaPeekIndicator(
  progress: Float,
  modifier: Modifier = Modifier
) {
  val clamped = progress.coerceIn(0f, 1f)
  val ready = clamped >= 1f
  val containerColor = if (ready) SparkyColors.Cyan else MaterialTheme.colorScheme.surfaceContainerHigh
  val iconTint = if (ready) Color.Black else SparkyColors.Cyan
  val borderColor = if (ready) SparkyColors.Cyan else MaterialTheme.colorScheme.outlineVariant
  val shape = RoundedCornerShape(topStart = 22.dp, bottomStart = 22.dp, topEnd = 10.dp, bottomEnd = 10.dp)
  val maxSlidePx = with(LocalDensity.current) { 40.dp.toPx() }
  val slideDirection = WorkoutMediaOverswipe.directionSign(LocalLayoutDirection.current == LayoutDirection.Rtl)

  Box(
    modifier = modifier
      .padding(end = 4.dp)
      .graphicsLayer {
        translationX = slideDirection * (1f - clamped) * maxSlidePx
        alpha = clamped
        val scale = 0.82f + (0.18f * clamped)
        scaleX = scale
        scaleY = scale
      }
      .width(34.dp)
      .height(44.dp)
      .clip(shape)
      .background(containerColor)
      .border(width = 1.dp, color = borderColor, shape = shape),
    contentAlignment = Alignment.Center
  ) {
    Icon(
      imageVector = Icons.Rounded.MusicNote,
      contentDescription = null,
      tint = iconTint,
      modifier = Modifier.size(20.dp)
    )
  }
}
