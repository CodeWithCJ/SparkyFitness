package com.sparkyapps.sparkyfitness.wear

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat

/**
 * Zero-permission resolver and safe launcher for Wear OS's built-in system Media Controls
 * (Pixel Watch / stock Wear OS UMO and Samsung Galaxy Watch Media Controller).
 */
object SystemMediaControls {
  const val ACTION_WEAR_MEDIA_CONTROLS = "com.google.android.wearable.action.MEDIA_CONTROLS"
  const val ACTION_WEAR_MEDIA_CONTROLS_GATEWAY =
    "com.google.android.wearable.action.MEDIA_CONTROLS_GATEWAY"
  const val PACKAGE_SAMSUNG_MEDIA_CONTROLLER = "com.samsung.android.mediacontroller"
  const val PACKAGE_WEAR_MEDIA_SESSIONS = "com.google.android.wearable.media.sessions"

  internal sealed class Target {
    data class ImplicitAction(val action: String) : Target()
    data class PackageLaunch(val packageName: String) : Target()
  }

  /**
   * Priority order verified empirically on Wear OS 5 and across OEM implementations:
   * 1. Direct Wear OS UMO system Media Controls action (`UmoActivity`, `singleTop`).
   * 2. Samsung Galaxy Watch native Media Controller package (before Google's gateway so
   *    One UI Watch opens Samsung's controller even if a dormant Google package exists).
   * 3. Wear OS Media Controls Gateway action (redirects to active system Media Controls).
   * 4. Direct launch intent for Google's Wear OS Media Controls package.
   */
  internal val RESOLUTION_ORDER: List<Target> = listOf(
    Target.ImplicitAction(ACTION_WEAR_MEDIA_CONTROLS),
    Target.PackageLaunch(PACKAGE_SAMSUNG_MEDIA_CONTROLLER),
    Target.ImplicitAction(ACTION_WEAR_MEDIA_CONTROLS_GATEWAY),
    Target.PackageLaunch(PACKAGE_WEAR_MEDIA_SESSIONS)
  )

  internal data class ResolvedActivityCandidate(
    val exported: Boolean,
    val applicationFlags: Int,
    val packageName: String?,
    val className: String?,
    val requiredPermission: String? = null
  )

  /**
   * Ensures resolved media controls intents only bind to exported, launchable preinstalled or
   * Play-updated system activities (and, for explicit package fallbacks, match
   * [expectedPackageName]), blocking third-party apps and skipping permission-protected system
   * activities our process is not granted to start.
   */
  internal fun isTrustedSystemActivity(
    exported: Boolean,
    applicationFlags: Int,
    packageName: String?,
    className: String?,
    expectedPackageName: String? = null,
    requiredPermission: String? = null,
    hasPermission: (String) -> Boolean = { false }
  ): Boolean {
    if (!exported) return false
    if (packageName.isNullOrBlank() || className.isNullOrBlank()) return false
    if (expectedPackageName != null && packageName != expectedPackageName) return false
    val isSystemApp =
      (applicationFlags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
    if (!isSystemApp) return false
    if (!requiredPermission.isNullOrBlank() && !hasPermission(requiredPermission)) return false
    return true
  }

  internal fun selectFirstTrustedActivity(
    candidates: Sequence<ResolvedActivityCandidate>,
    expectedPackageName: String? = null,
    hasPermission: (String) -> Boolean = { false }
  ): ResolvedActivityCandidate? =
    candidates.firstOrNull { candidate ->
      isTrustedSystemActivity(
        exported = candidate.exported,
        applicationFlags = candidate.applicationFlags,
        packageName = candidate.packageName,
        className = candidate.className,
        expectedPackageName = expectedPackageName,
        requiredPermission = candidate.requiredPermission,
        hasPermission = hasPermission
      )
    }

  /**
   * Computes task flags for any resolved system Media Controls intent (both implicit actions
   * and `PackageManager.getLaunchIntentForPackage`, which sets [Intent.FLAG_ACTIVITY_NEW_TASK]
   * by default in AOSP):
   * - From an [Activity] context: clears [Intent.FLAG_ACTIVITY_NEW_TASK] so system Media Controls
   *   opens atop [MainActivity] in the same task and a single right-swipe pops back to SparkyFitness.
   * - From a non-Activity context: sets [Intent.FLAG_ACTIVITY_NEW_TASK] so `startActivity` succeeds.
   */
  internal fun applyTaskFlags(existingFlags: Int, isActivityContext: Boolean): Int =
    if (isActivityContext) {
      existingFlags and Intent.FLAG_ACTIVITY_NEW_TASK.inv()
    } else {
      existingFlags or Intent.FLAG_ACTIVITY_NEW_TASK
    }

  internal fun <I> resolveFirst(
    isActivityContext: Boolean,
    resolveImplicit: (action: String, isActivityContext: Boolean) -> I?,
    resolvePackage: (packageName: String, isActivityContext: Boolean) -> I?
  ): I? {
    for (candidate in RESOLUTION_ORDER) {
      val resolved = resolveCandidate(
        candidate = candidate,
        isActivityContext = isActivityContext,
        resolveImplicit = resolveImplicit,
        resolvePackage = resolvePackage
      )
      if (resolved != null) return resolved
    }
    return null
  }

  /**
   * Iterates candidates in priority order and attempts [start] on each resolvable intent until
   * one succeeds, catching [ActivityNotFoundException] and [SecurityException] so disabled or
   * unexported OEM activities fall through cleanly instead of crashing.
   */
  internal fun <I> launchFirst(
    isActivityContext: Boolean,
    resolveImplicit: (action: String, isActivityContext: Boolean) -> I?,
    resolvePackage: (packageName: String, isActivityContext: Boolean) -> I?,
    start: (I) -> Unit
  ): Boolean {
    for (candidate in RESOLUTION_ORDER) {
      val intent = resolveCandidate(
        candidate = candidate,
        isActivityContext = isActivityContext,
        resolveImplicit = resolveImplicit,
        resolvePackage = resolvePackage
      ) ?: continue
      try {
        start(intent)
        return true
      } catch (_: ActivityNotFoundException) {
        // Try next candidate in priority order.
      } catch (_: SecurityException) {
        // Try next candidate in priority order.
      }
    }
    return false
  }

  private fun <I> resolveCandidate(
    candidate: Target,
    isActivityContext: Boolean,
    resolveImplicit: (action: String, isActivityContext: Boolean) -> I?,
    resolvePackage: (packageName: String, isActivityContext: Boolean) -> I?
  ): I? = when (candidate) {
    is Target.ImplicitAction -> resolveImplicit(candidate.action, isActivityContext)
    is Target.PackageLaunch -> resolvePackage(candidate.packageName, isActivityContext)
  }
}

private fun Context.findActivity(): Activity? {
  var current: Context? = this
  var depth = 0
  while (current is ContextWrapper && current !is Activity && depth < 16) {
    current = current.baseContext
    depth += 1
  }
  return current as? Activity
}

private fun PackageManager.resolveTrustedSystemActivity(
  context: Context,
  intent: Intent,
  matchFlags: Int,
  expectedPackageName: String? = null
): SystemMediaControls.ResolvedActivityCandidate? {
  val candidates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    queryIntentActivities(
      intent,
      PackageManager.ResolveInfoFlags.of(matchFlags.toLong())
    )
  } else {
    @Suppress("DEPRECATION")
    queryIntentActivities(intent, matchFlags)
  }
  return SystemMediaControls.selectFirstTrustedActivity(
    candidates = candidates.asSequence().mapNotNull { info ->
      info.activityInfo?.let { ai ->
        SystemMediaControls.ResolvedActivityCandidate(
          exported = ai.exported,
          applicationFlags = ai.applicationInfo?.flags ?: 0,
          packageName = ai.packageName,
          className = ai.name,
          requiredPermission = ai.permission
        )
      }
    },
    expectedPackageName = expectedPackageName,
    hasPermission = { permission ->
      ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }
  )
}

private fun buildImplicitMediaIntent(
  context: Context,
  pm: PackageManager,
  action: String,
  isActivityContext: Boolean
): Intent? {
  val intent = Intent(action)
  val target = pm.resolveTrustedSystemActivity(
    context = context,
    intent = intent,
    matchFlags = PackageManager.MATCH_DEFAULT_ONLY
  ) ?: return null
  intent.setClassName(target.packageName!!, target.className!!)
  intent.flags = SystemMediaControls.applyTaskFlags(intent.flags, isActivityContext)
  return intent
}

private fun buildPackageMediaIntent(
  context: Context,
  pm: PackageManager,
  packageName: String,
  isActivityContext: Boolean
): Intent? {
  val intent = pm.getLaunchIntentForPackage(packageName) ?: return null
  val target = pm.resolveTrustedSystemActivity(
    context = context,
    intent = intent,
    matchFlags = 0,
    expectedPackageName = packageName
  ) ?: return null
  intent.setClassName(target.packageName!!, target.className!!)
  intent.flags = SystemMediaControls.applyTaskFlags(intent.flags, isActivityContext)
  return intent
}

/**
 * Resolves the highest-priority built-in Wear OS system Media Controls [Intent] available on
 * this watch, or `null` if no supported controller is installed/queryable.
 */
fun resolveSystemMediaControlsIntent(context: Context): Intent? {
  val pm = context.packageManager ?: return null
  val isActivity = context.findActivity() != null
  return SystemMediaControls.resolveFirst(
    isActivityContext = isActivity,
    resolveImplicit = { action, activityCtx ->
      buildImplicitMediaIntent(context, pm, action, activityCtx)
    },
    resolvePackage = { packageName, activityCtx ->
      buildPackageMediaIntent(context, pm, packageName, activityCtx)
    }
  )
}

/** Returns `true` when Wear OS's built-in system Media Controls can be resolved on this watch. */
fun isSystemMediaControlsAvailable(context: Context): Boolean =
  resolveSystemMediaControlsIntent(context) != null

/**
 * Launches Wear OS's built-in system Media Controls safely, trying candidates in priority order
 * and returning `false` instead of throwing if launching fails.
 */
fun launchSystemMediaControls(context: Context): Boolean {
  val activity = context.findActivity()
  val launchContext = activity ?: context
  val pm = launchContext.packageManager ?: return false
  val isActivity = activity != null
  return SystemMediaControls.launchFirst(
    isActivityContext = isActivity,
    resolveImplicit = { action, activityCtx ->
      buildImplicitMediaIntent(launchContext, pm, action, activityCtx)
    },
    resolvePackage = { packageName, activityCtx ->
      buildPackageMediaIntent(launchContext, pm, packageName, activityCtx)
    },
    start = { intent -> launchContext.startActivity(intent) }
  )
}

/**
 * Pure gesture state machine for right-edge swipe-left from an active [WatchPage.WORKOUT]
 * page directly into Wear OS's built-in system Media Controls.
 *
 * Units are in pixels (computed from screen density via [Thresholds.fromDensity]):
 * - [Thresholds.triggerDragPx]: release-to-open drag distance (44.dp).
 * - [Thresholds.immediateDragPx]: continuous drag distance that launches immediately without
 *   waiting for finger lift (68.dp).
 * - [Thresholds.flingMinDragPx]: minimum accumulated edge drag before a leftward fling can
 *   trigger, preventing accidental launches from tiny boundary nudges (12.dp).
 * - [Thresholds.flingVelocityPxPerSec]: minimum leftward release velocity magnitude (350.dp/s)
 *   for a quick flick launch.
 * - [COOLDOWN_MS]: monotonic cooldown after a launch to prevent double-launching if nested
 *   scroll delivers trailing deltas or a fling callback right after `startActivity`.
 */
object WorkoutMediaOverswipe {
  const val TRIGGER_DRAG_DP = 44f
  const val IMMEDIATE_DRAG_DP = 68f
  const val FLING_MIN_DRAG_DP = 12f
  const val FLING_VELOCITY_DP_PER_SEC = 350f
  const val MAX_VISUAL_DRAG_DP = 76f
  const val COOLDOWN_MS = 500L

  data class Thresholds(
    val triggerDragPx: Float,
    val immediateDragPx: Float,
    val flingMinDragPx: Float,
    val flingVelocityPxPerSec: Float,
    val maxVisualDragPx: Float
  ) {
    companion object {
      fun fromDensity(density: Float): Thresholds {
        val d = density.coerceAtLeast(0.5f)
        return Thresholds(
          triggerDragPx = TRIGGER_DRAG_DP * d,
          immediateDragPx = IMMEDIATE_DRAG_DP * d,
          flingMinDragPx = FLING_MIN_DRAG_DP * d,
          flingVelocityPxPerSec = FLING_VELOCITY_DP_PER_SEC * d,
          maxVisualDragPx = MAX_VISUAL_DRAG_DP * d
        )
      }
    }
  }

  data class State(
    val dragPx: Float = 0f,
    val launchedThisGesture: Boolean = false,
    val lastLaunchElapsedMs: Long = Long.MIN_VALUE
  )

  data class DragResult(
    val state: State,
    val consumedX: Float,
    val shouldLaunch: Boolean
  )

  data class ReleaseResult(
    val state: State,
    val shouldLaunch: Boolean
  )

  fun isEnabled(
    workoutActive: Boolean,
    systemMediaControlsAvailable: Boolean,
    hasActiveOverlay: Boolean,
    currentPage: WatchPage?,
    currentPageIndex: Int,
    settledPageIndex: Int,
    lastPageIndex: Int
  ): Boolean =
    workoutActive &&
      systemMediaControlsAvailable &&
      !hasActiveOverlay &&
      currentPage == WatchPage.WORKOUT &&
      lastPageIndex >= 0 &&
      currentPageIndex == lastPageIndex &&
      settledPageIndex == lastPageIndex

  fun isCoolingDown(state: State, nowElapsedMs: Long, cooldownMs: Long = COOLDOWN_MS): Boolean {
    if (state.lastLaunchElapsedMs == Long.MIN_VALUE) return false
    val elapsed = nowElapsedMs - state.lastLaunchElapsedMs
    return elapsed in 0 until cooldownMs
  }

  fun peekProgress(dragPx: Float, triggerDragPx: Float): Float {
    if (triggerDragPx <= 0f || dragPx <= 0f) return 0f
    return (dragPx / triggerDragPx).coerceIn(0f, 1f)
  }

  /**
   * Sign multiplier mapping between physical horizontal coordinates and LTR-normalized logical
   * coordinates (`+1f` in LTR where outward overswipe is leftward `x < 0`; `-1f` in RTL where
   * `HorizontalPager` mirrors the last page to the physical left edge and outward overswipe is
   * rightward `x > 0`).
   */
  fun directionSign(isRtl: Boolean): Float = if (isRtl) -1f else 1f

  fun toLogicalX(physicalX: Float, isRtl: Boolean): Float = physicalX * directionSign(isRtl)

  fun toPhysicalX(logicalX: Float, isRtl: Boolean): Float = logicalX * directionSign(isRtl)

  /**
   * Handles rightward retraction (`availableX > 0`) in `onPreScroll` while a pull-peek drag
   * is active so the user can smoothly drag back right to cancel before `HorizontalPager`
   * starts paging left, and absorbs horizontal jitter while an immediate launch transition
   * is in flight.
   */
  fun onPreScrollRetract(state: State, availableX: Float): DragResult {
    if (state.launchedThisGesture) {
      return DragResult(
        state = state.copy(dragPx = 0f),
        consumedX = availableX,
        shouldLaunch = false
      )
    }
    if (state.dragPx <= 0f || availableX <= 0f) {
      return DragResult(state = state, consumedX = 0f, shouldLaunch = false)
    }
    val retracted = minOf(state.dragPx, availableX)
    val nextDrag = (state.dragPx - retracted).coerceAtLeast(0f)
    return DragResult(
      state = state.copy(dragPx = nextDrag),
      consumedX = retracted,
      shouldLaunch = false
    )
  }

  /**
   * Handles unconsumed leftward edge drag (`availableX < 0`) in `onPostScroll` when the
   * pager is already at [WatchPage.WORKOUT] (`pages.lastIndex`).
   */
  fun onPostScrollLeftEdge(
    state: State,
    availableX: Float,
    thresholds: Thresholds,
    nowElapsedMs: Long
  ): DragResult {
    if (availableX >= 0f) {
      return DragResult(state = state, consumedX = 0f, shouldLaunch = false)
    }
    if (state.launchedThisGesture) {
      return DragResult(
        state = state.copy(dragPx = 0f),
        consumedX = availableX,
        shouldLaunch = false
      )
    }
    if (isCoolingDown(state, nowElapsedMs)) {
      return DragResult(
        state = state.copy(dragPx = 0f),
        consumedX = 0f,
        shouldLaunch = false
      )
    }
    val nextDrag = (state.dragPx + (-availableX)).coerceAtMost(thresholds.maxVisualDragPx)
    if (nextDrag >= thresholds.immediateDragPx) {
      return DragResult(
        state = State(
          dragPx = 0f,
          launchedThisGesture = true,
          lastLaunchElapsedMs = nowElapsedMs
        ),
        consumedX = availableX,
        shouldLaunch = true
      )
    }
    return DragResult(
      state = state.copy(dragPx = nextDrag),
      consumedX = availableX,
      shouldLaunch = false
    )
  }

  /**
   * Evaluates finger release in `onPreFling` (before `SnapFlingBehavior` zeroes velocity).
   * [velocityX] is negative for leftward flings.
   */
  fun onRelease(
    state: State,
    velocityX: Float,
    thresholds: Thresholds,
    nowElapsedMs: Long
  ): ReleaseResult {
    val cleared = state.copy(dragPx = 0f, launchedThisGesture = false)
    if (state.launchedThisGesture || state.dragPx <= 0f || isCoolingDown(state, nowElapsedMs)) {
      return ReleaseResult(state = cleared, shouldLaunch = false)
    }
    val draggedPastTrigger = state.dragPx >= thresholds.triggerDragPx
    val flickedLeft = state.dragPx >= thresholds.flingMinDragPx &&
      velocityX <= -thresholds.flingVelocityPxPerSec
    return if (draggedPastTrigger || flickedLeft) {
      ReleaseResult(
        state = State(
          dragPx = 0f,
          launchedThisGesture = false,
          lastLaunchElapsedMs = nowElapsedMs
        ),
        shouldLaunch = true
      )
    } else {
      ReleaseResult(state = cleared, shouldLaunch = false)
    }
  }

  /** Clears active drag/latch while keeping [State.lastLaunchElapsedMs] cooldown intact. */
  fun resetGesture(state: State): State =
    state.copy(dragPx = 0f, launchedThisGesture = false)
}
