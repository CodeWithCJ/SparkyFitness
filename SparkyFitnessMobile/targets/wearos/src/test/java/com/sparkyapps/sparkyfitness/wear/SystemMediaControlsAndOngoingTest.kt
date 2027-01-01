package com.sparkyapps.sparkyfitness.wear

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.ServiceInfo
import android.os.Build
import com.SparkyApps.SparkyFitnessMobile.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemMediaControlsAndOngoingTest {

    private data class FakeIntent(
        val id: String,
        val flags: Int
    )

    // ---- SystemMediaControls resolution & priority ----

    @Test
    fun `resolution order prefers Wear OS MEDIA_CONTROLS action first`() {
        val resolved = SystemMediaControls.resolveFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                FakeIntent(
                    id = action,
                    flags = SystemMediaControls.applyTaskFlags(0, isActivity)
                )
            },
            resolvePackage = { pkg, isActivity ->
                FakeIntent(
                    id = "pkg:$pkg",
                    flags = SystemMediaControls.applyTaskFlags(Intent.FLAG_ACTIVITY_NEW_TASK, isActivity)
                )
            }
        )

        assertEquals(
            FakeIntent(
                id = SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS,
                flags = 0
            ),
            resolved
        )
    }

    @Test
    fun `Samsung media controller takes precedence over gateway and Google package and strips inherited NEW_TASK for Activity launches`() {
        val resolved = SystemMediaControls.resolveFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                if (action == SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS) {
                    null
                } else {
                    FakeIntent(
                        id = action,
                        flags = SystemMediaControls.applyTaskFlags(0, isActivity)
                    )
                }
            },
            resolvePackage = { pkg, isActivity ->
                // Simulate AOSP PackageManager.getLaunchIntentForPackage setting FLAG_ACTIVITY_NEW_TASK.
                FakeIntent(
                    id = "pkg:$pkg",
                    flags = SystemMediaControls.applyTaskFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED,
                        isActivity
                    )
                )
            }
        )

        assertEquals(
            FakeIntent(
                id = "pkg:${SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER}",
                flags = Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            ),
            resolved
        )
    }

    @Test
    fun `falls back through MEDIA_CONTROLS_GATEWAY then Google media sessions package without matching music libraries`() {
        // 3rd priority: MEDIA_CONTROLS_GATEWAY when #1 and Samsung are unavailable.
        val gateway = SystemMediaControls.resolveFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                if (action == SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS_GATEWAY) {
                    FakeIntent(
                        id = action,
                        flags = SystemMediaControls.applyTaskFlags(0, isActivity)
                    )
                } else {
                    null
                }
            },
            resolvePackage = { pkg, isActivity ->
                if (pkg == SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS) {
                    FakeIntent(
                        id = "pkg:$pkg",
                        flags = SystemMediaControls.applyTaskFlags(Intent.FLAG_ACTIVITY_NEW_TASK, isActivity)
                    )
                } else {
                    null
                }
            }
        )
        assertEquals(
            FakeIntent(
                id = SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS_GATEWAY,
                flags = 0
            ),
            gateway
        )

        // 4th priority: Google media sessions package when #1, Samsung, and #3 are unavailable.
        val googlePkg = SystemMediaControls.resolveFirst(
            isActivityContext = true,
            resolveImplicit = { _, _ -> null },
            resolvePackage = { pkg, isActivity ->
                if (pkg == SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS) {
                    FakeIntent(
                        id = "pkg:$pkg",
                        flags = SystemMediaControls.applyTaskFlags(Intent.FLAG_ACTIVITY_NEW_TASK, isActivity)
                    )
                } else {
                    null
                }
            }
        )
        assertEquals(
            FakeIntent(
                id = "pkg:${SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS}",
                flags = 0
            ),
            googlePkg
        )

        // Only genuine system Media Controls candidates are queried (never ACTION_MAIN / APP_MUSIC).
        assertEquals(4, SystemMediaControls.RESOLUTION_ORDER.size)
        assertFalse(
            SystemMediaControls.RESOLUTION_ORDER.any {
                it is SystemMediaControls.Target.ImplicitAction && it.action == Intent.ACTION_MAIN
            }
        )
    }

    @Test
    fun `empty fallback returns null when no system media controls resolve`() {
        val resolved = SystemMediaControls.resolveFirst<FakeIntent>(
            isActivityContext = true,
            resolveImplicit = { _, _ -> null },
            resolvePackage = { _, _ -> null }
        )
        assertNull(resolved)
    }

    @Test
    fun `applyTaskFlags clears NEW_TASK for Activity contexts and sets it for non-Activity contexts while preserving other flags`() {
        val inherited = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        val forActivity = SystemMediaControls.applyTaskFlags(inherited, isActivityContext = true)
        assertEquals(0, forActivity and Intent.FLAG_ACTIVITY_NEW_TASK)
        assertEquals(Intent.FLAG_ACTIVITY_SINGLE_TOP, forActivity and Intent.FLAG_ACTIVITY_SINGLE_TOP)

        val bare = Intent.FLAG_ACTIVITY_SINGLE_TOP
        val forService = SystemMediaControls.applyTaskFlags(bare, isActivityContext = false)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, forService and Intent.FLAG_ACTIVITY_NEW_TASK)
        assertEquals(Intent.FLAG_ACTIVITY_SINGLE_TOP, forService and Intent.FLAG_ACTIVITY_SINGLE_TOP)

        val fromActivity = SystemMediaControls.resolveFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                FakeIntent(action, SystemMediaControls.applyTaskFlags(0, isActivity))
            },
            resolvePackage = { _, _ -> null }
        )
        assertEquals(0, (fromActivity?.flags ?: -1) and Intent.FLAG_ACTIVITY_NEW_TASK)

        val fromService = SystemMediaControls.resolveFirst(
            isActivityContext = false,
            resolveImplicit = { action, isActivity ->
                FakeIntent(action, SystemMediaControls.applyTaskFlags(0, isActivity))
            },
            resolvePackage = { _, _ -> null }
        )
        assertEquals(
            Intent.FLAG_ACTIVITY_NEW_TASK,
            (fromService?.flags ?: 0) and Intent.FLAG_ACTIVITY_NEW_TASK
        )
    }

    @Test
    fun `launchFirst catches SecurityException and falls through to next candidate cleanly`() {
        val attempted = mutableListOf<String>()
        val launched = SystemMediaControls.launchFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                FakeIntent(action, SystemMediaControls.applyTaskFlags(0, isActivity))
            },
            resolvePackage = { pkg, isActivity ->
                FakeIntent(
                    id = "pkg:$pkg",
                    flags = SystemMediaControls.applyTaskFlags(Intent.FLAG_ACTIVITY_NEW_TASK, isActivity)
                )
            },
            start = { intent ->
                attempted.add(intent.id)
                if (intent.id == SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS) {
                    throw SecurityException("Not exported on OEM ROM")
                }
            }
        )

        assertTrue(launched)
        assertEquals(
            listOf(
                SystemMediaControls.ACTION_WEAR_MEDIA_CONTROLS,
                "pkg:${SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER}"
            ),
            attempted
        )
    }

    @Test
    fun `launchFirst returns false safely when all candidates fail or none resolve`() {
        val allBlocked = SystemMediaControls.launchFirst(
            isActivityContext = true,
            resolveImplicit = { action, isActivity ->
                FakeIntent(action, SystemMediaControls.applyTaskFlags(0, isActivity))
            },
            resolvePackage = { pkg, isActivity ->
                FakeIntent(
                    id = "pkg:$pkg",
                    flags = SystemMediaControls.applyTaskFlags(Intent.FLAG_ACTIVITY_NEW_TASK, isActivity)
                )
            },
            start = { throw SecurityException("Blocked") }
        )
        assertFalse(allBlocked)

        var startCalls = 0
        val noneResolved = SystemMediaControls.launchFirst<FakeIntent>(
            isActivityContext = true,
            resolveImplicit = { _, _ -> null },
            resolvePackage = { _, _ -> null },
            start = { startCalls += 1 }
        )
        assertFalse(noneResolved)
        assertEquals(0, startCalls)
    }

    @Test
    fun `isTrustedSystemActivity allows exported system and updated-system apps while rejecting third-party or unexported handlers`() {
        assertTrue(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_SYSTEM,
                packageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
                className = "com.google.android.clockwork.media.umo.UmoActivity"
            )
        )
        assertTrue(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_UPDATED_SYSTEM_APP,
                packageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER,
                className = "com.samsung.android.mediacontroller.MainActivity"
            )
        )
        // Third-party app without FLAG_SYSTEM / FLAG_UPDATED_SYSTEM_APP is ignored.
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = 0,
                packageName = "com.example.hijacker",
                className = "com.example.hijacker.FakeMediaActivity"
            )
        )
        // Unexported system activity or blank component identifiers are ignored.
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = false,
                applicationFlags = ApplicationInfo.FLAG_SYSTEM,
                packageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
                className = "com.google.android.clockwork.media.umo.UmoActivity"
            )
        )
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_SYSTEM,
                packageName = "",
                className = "com.google.android.clockwork.media.umo.UmoActivity"
            )
        )
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_SYSTEM,
                packageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
                className = " "
            )
        )
        // Explicit package fallbacks require exact package match AND system provenance.
        assertTrue(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_UPDATED_SYSTEM_APP,
                packageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER,
                className = "com.samsung.android.mediacontroller.MainActivity",
                expectedPackageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER
            )
        )
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = ApplicationInfo.FLAG_SYSTEM,
                packageName = "com.other.system.app",
                className = "com.other.system.app.MainActivity",
                expectedPackageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER
            )
        )
        assertFalse(
            SystemMediaControls.isTrustedSystemActivity(
                exported = true,
                applicationFlags = 0,
                packageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER,
                className = "com.samsung.android.mediacontroller.MainActivity",
                expectedPackageName = SystemMediaControls.PACKAGE_SAMSUNG_MEDIA_CONTROLLER
            )
        )
    }

    @Test
    fun `selectFirstTrustedActivity skips permission-protected system handler when ungranted so usable fallback resolves`() {
        val protectedHandler = SystemMediaControls.ResolvedActivityCandidate(
            exported = true,
            applicationFlags = ApplicationInfo.FLAG_SYSTEM,
            packageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
            className = "com.google.android.clockwork.media.umo.PrivilegedActivity",
            requiredPermission = "com.google.android.wearable.permission.INTERNAL_MEDIA"
        )
        val openHandler = SystemMediaControls.ResolvedActivityCandidate(
            exported = true,
            applicationFlags = ApplicationInfo.FLAG_SYSTEM,
            packageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
            className = "com.google.android.clockwork.media.umo.UmoActivity",
            requiredPermission = null
        )

        // When our process lacks the first handler's required permission, fall through to the usable second handler.
        assertEquals(
            openHandler,
            SystemMediaControls.selectFirstTrustedActivity(
                candidates = sequenceOf(protectedHandler, openHandler),
                hasPermission = { false }
            )
        )

        // When our process holds the required permission, the first handler is accepted.
        assertEquals(
            protectedHandler,
            SystemMediaControls.selectFirstTrustedActivity(
                candidates = sequenceOf(protectedHandler, openHandler),
                hasPermission = { it == "com.google.android.wearable.permission.INTERNAL_MEDIA" }
            )
        )

        // Package fallback also rejects a permission-protected activity when ungranted.
        assertNull(
            SystemMediaControls.selectFirstTrustedActivity(
                candidates = sequenceOf(protectedHandler),
                expectedPackageName = SystemMediaControls.PACKAGE_WEAR_MEDIA_SESSIONS,
                hasPermission = { false }
            )
        )
    }

    // ---- OngoingActivity monotonic clock conversion ----

    @Test
    fun `computeElapsedRealtimeStartMs converts epoch start and subtracts excluded pause time`() {
        val nowEpochMs = 1_760_000_300_000L
        val startedAtEpochMs = 1_760_000_000_000L // 300s ago
        val nowElapsedRealtimeMs = 500_000L

        assertEquals(
            200_000L,
            WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
                startedAtEpochMs = startedAtEpochMs,
                nowEpochMs = nowEpochMs,
                nowElapsedRealtimeMs = nowElapsedRealtimeMs
            )
        )

        // 120s paused out of 300s wall time -> 180s active elapsed -> 500_000 - 180_000 = 320_000.
        assertEquals(
            320_000L,
            WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
                startedAtEpochMs = startedAtEpochMs,
                nowEpochMs = nowEpochMs,
                nowElapsedRealtimeMs = nowElapsedRealtimeMs,
                excludedPausedMs = 120_000L
            )
        )
    }

    @Test
    fun `computeElapsedRealtimeStartMs clamps future skew and preserves signed pre-boot origins`() {
        val nowEpochMs = 1_760_000_100_000L
        val nowElapsedRealtimeMs = 40_000L

        // Phone clock ahead of watch (future start) -> start at nowElapsedRealtimeMs (0:00).
        assertEquals(
            nowElapsedRealtimeMs,
            WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
                startedAtEpochMs = nowEpochMs + 15_000L,
                nowEpochMs = nowEpochMs,
                nowElapsedRealtimeMs = nowElapsedRealtimeMs
            )
        )

        // Unset / non-positive start timestamp -> nowElapsedRealtimeMs.
        assertEquals(
            nowElapsedRealtimeMs,
            WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
                startedAtEpochMs = 0L,
                nowEpochMs = nowEpochMs,
                nowElapsedRealtimeMs = nowElapsedRealtimeMs
            )
        )

        // Workout started on phone 1 hour before watch booted -> signed pre-boot origin preserves
        // exact elapsed time (nowElapsedRealtimeMs - timeZeroMillis == 3_600_000L).
        val preBootOrigin = WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
            startedAtEpochMs = nowEpochMs - 3_600_000L,
            nowEpochMs = nowEpochMs,
            nowElapsedRealtimeMs = nowElapsedRealtimeMs
        )
        assertEquals(-3_560_000L, preBootOrigin)
        assertEquals(3_600_000L, nowElapsedRealtimeMs - preBootOrigin)

        // Negative excludedPausedMs is ignored rather than inflating elapsed time.
        assertEquals(
            30_000L,
            WorkoutSensorForegroundService.computeElapsedRealtimeStartMs(
                startedAtEpochMs = nowEpochMs - 10_000L,
                nowEpochMs = nowEpochMs,
                nowElapsedRealtimeMs = nowElapsedRealtimeMs,
                excludedPausedMs = -60_000L
            )
        )
    }

    // ---- Android 14+ Foreground Service type, promotion state, generation guard & notification gating ----

    @Test
    fun `foreground state machine prevents stopService while promotion is pending`() {
        val idle = WorkoutSensorForegroundService.resolveForegroundState(
            pendingStartCount = 0,
            isPromoted = false
        )
        assertEquals(WorkoutSensorForegroundService.ForegroundState.IDLE, idle)
        assertFalse(WorkoutSensorForegroundService.shouldStopServiceDirectly(idle))

        val pendingFresh = WorkoutSensorForegroundService.resolveForegroundState(
            pendingStartCount = 1,
            isPromoted = false
        )
        assertEquals(WorkoutSensorForegroundService.ForegroundState.PENDING, pendingFresh)
        assertFalse(WorkoutSensorForegroundService.shouldStopServiceDirectly(pendingFresh))

        // Back-to-back startForegroundService while already promoted stays PENDING until drained.
        val pendingQueued = WorkoutSensorForegroundService.resolveForegroundState(
            pendingStartCount = 1,
            isPromoted = true
        )
        assertEquals(WorkoutSensorForegroundService.ForegroundState.PENDING, pendingQueued)
        assertFalse(WorkoutSensorForegroundService.shouldStopServiceDirectly(pendingQueued))

        val promoted = WorkoutSensorForegroundService.resolveForegroundState(
            pendingStartCount = 0,
            isPromoted = true
        )
        assertEquals(WorkoutSensorForegroundService.ForegroundState.PROMOTED, promoted)
        assertTrue(WorkoutSensorForegroundService.shouldStopServiceDirectly(promoted))
    }

    @Test
    fun `isOngoingSessionActive rejects stopped or superseded session generations`() {
        assertTrue(
            WorkoutSensorForegroundService.isOngoingSessionActive(
                hasActiveConfig = true,
                expectedGeneration = 3L,
                currentGeneration = 3L
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.isOngoingSessionActive(
                hasActiveConfig = false,
                expectedGeneration = 3L,
                currentGeneration = 3L
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.isOngoingSessionActive(
                hasActiveConfig = true,
                expectedGeneration = 3L,
                currentGeneration = 4L
            )
        )
    }

    @Test
    fun `superseded start commands and fallback repost guards handle FGS-to-fallback handoffs`() {
        // Matching active generation is not superseded.
        assertFalse(
            WorkoutSensorForegroundService.isSupersededStartCommand(
                intentGeneration = 2L,
                hasActiveConfig = true,
                currentGeneration = 2L
            )
        )
        // Stopped session supersedes queued start command.
        assertTrue(
            WorkoutSensorForegroundService.isSupersededStartCommand(
                intentGeneration = 2L,
                hasActiveConfig = false,
                currentGeneration = 2L
            )
        )
        // Newer workout generation (e.g. indoor fgsType==0 fallback replacing queued outdoor FGS)
        // marks the earlier delivered start command as superseded.
        assertTrue(
            WorkoutSensorForegroundService.isSupersededStartCommand(
                intentGeneration = 2L,
                hasActiveConfig = true,
                currentGeneration = 3L
            )
        )

        // After FGS teardown, re-post fallback notification only when an active unpromoted
        // workout exists with no newer FGS start still pending.
        assertTrue(
            WorkoutSensorForegroundService.shouldRepostFallbackAfterTeardown(
                hasActiveConfig = true,
                isPromoted = false,
                pendingStartCount = 0
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRepostFallbackAfterTeardown(
                hasActiveConfig = false,
                isPromoted = false,
                pendingStartCount = 0
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRepostFallbackAfterTeardown(
                hasActiveConfig = true,
                isPromoted = true,
                pendingStartCount = 0
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRepostFallbackAfterTeardown(
                hasActiveConfig = true,
                isPromoted = false,
                pendingStartCount = 1
            )
        )
    }

    @Test
    fun `computeForegroundServiceTypes combines HEALTH and LOCATION and gates LOCATION on device location services`() {
        // API 34+ strength workout with BODY_SENSORS -> HEALTH only.
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = false,
                hasBodySensors = true,
                hasActivityRecognition = false,
                hasFineLocation = true,
                hasCoarseLocation = true,
                isLocationEnabled = true
            )
        )

        // API 34+ strength workout with ACTIVITY_RECOGNITION only -> HEALTH.
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = false,
                hasBodySensors = false,
                hasActivityRecognition = true,
                hasFineLocation = false,
                hasCoarseLocation = false,
                isLocationEnabled = false
            )
        )

        // API 34+ outdoor GPS run with sensors + location + Location Services ON -> HEALTH | LOCATION.
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = true,
                hasBodySensors = true,
                hasActivityRecognition = false,
                hasFineLocation = true,
                hasCoarseLocation = false,
                isLocationEnabled = true
            )
        )

        // API 34+ outdoor GPS run with sensors + location permission, but Location Services OFF ->
        // omits LOCATION so HEALTH FGS + wake lock stay active without SecurityException.
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = true,
                hasBodySensors = true,
                hasActivityRecognition = false,
                hasFineLocation = true,
                hasCoarseLocation = true,
                isLocationEnabled = false
            )
        )

        // API 34+ outdoor GPS run with only location permission and Location Services OFF -> 0.
        assertEquals(
            0,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = true,
                hasBodySensors = false,
                hasActivityRecognition = false,
                hasFineLocation = true,
                hasCoarseLocation = true,
                isLocationEnabled = false
            )
        )

        // API 34+ outdoor GPS run with only coarse location and Location Services ON -> LOCATION.
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = true,
                hasBodySensors = false,
                hasActivityRecognition = false,
                hasFineLocation = false,
                hasCoarseLocation = true,
                isLocationEnabled = true
            )
        )

        // API 34+ indoor workout with no sensor permissions (even if location granted) -> 0.
        assertEquals(
            0,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                enableGps = false,
                hasBodySensors = false,
                hasActivityRecognition = false,
                hasFineLocation = true,
                hasCoarseLocation = true,
                isLocationEnabled = true
            )
        )

        // API 33 (Wear OS 4): HEALTH type did not exist yet; GPS disabled -> 0, GPS enabled -> LOCATION.
        assertEquals(
            0,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                enableGps = false,
                hasBodySensors = true,
                hasActivityRecognition = true,
                hasFineLocation = true,
                hasCoarseLocation = true,
                isLocationEnabled = true
            )
        )
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            WorkoutSensorForegroundService.computeForegroundServiceTypes(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                enableGps = true,
                hasBodySensors = true,
                hasActivityRecognition = true,
                hasFineLocation = true,
                hasCoarseLocation = false,
                isLocationEnabled = true
            )
        )
    }

    @Test
    fun `canStartForegroundService blocks API 34+ when fgsType is 0 to prevent FGS timeout crash`() {
        assertFalse(
            WorkoutSensorForegroundService.canStartForegroundService(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                fgsType = 0
            )
        )
        assertTrue(
            WorkoutSensorForegroundService.canStartForegroundService(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
            )
        )
        assertTrue(
            WorkoutSensorForegroundService.canStartForegroundService(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                fgsType = 0
            )
        )
    }

    @Test
    fun `shouldRetryForegroundPromotion retries only when active workout is IDLE and eligible for FGS`() {
        assertTrue(
            WorkoutSensorForegroundService.shouldRetryForegroundPromotion(
                hasActiveConfig = true,
                foregroundState = WorkoutSensorForegroundService.ForegroundState.IDLE,
                canStartFgs = true
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRetryForegroundPromotion(
                hasActiveConfig = false,
                foregroundState = WorkoutSensorForegroundService.ForegroundState.IDLE,
                canStartFgs = true
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRetryForegroundPromotion(
                hasActiveConfig = true,
                foregroundState = WorkoutSensorForegroundService.ForegroundState.PROMOTED,
                canStartFgs = true
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRetryForegroundPromotion(
                hasActiveConfig = true,
                foregroundState = WorkoutSensorForegroundService.ForegroundState.PENDING,
                canStartFgs = true
            )
        )
        assertFalse(
            WorkoutSensorForegroundService.shouldRetryForegroundPromotion(
                hasActiveConfig = true,
                foregroundState = WorkoutSensorForegroundService.ForegroundState.IDLE,
                canStartFgs = false
            )
        )
    }

    @Test
    fun `transientHandshakeForegroundType falls back to SHORT_SERVICE on API 34+ when fgsType is 0`() {
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE,
            WorkoutSensorForegroundService.transientHandshakeForegroundType(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                computedFgsType = 0
            )
        )
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH,
            WorkoutSensorForegroundService.transientHandshakeForegroundType(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                computedFgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
            )
        )
        assertEquals(
            0,
            WorkoutSensorForegroundService.transientHandshakeForegroundType(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                computedFgsType = 0
            )
        )
    }

    @Test
    fun `ongoingContentDescriptionRes distinguishes active and paused workouts`() {
        val activeRes = WorkoutSensorForegroundService.ongoingContentDescriptionRes(isPaused = false)
        val pausedRes = WorkoutSensorForegroundService.ongoingContentDescriptionRes(isPaused = true)
        assertEquals(R.string.ongoing_activity_workout_cd, activeRes)
        assertEquals(R.string.ongoing_activity_workout_paused_cd, pausedRes)
        assertNotEquals(activeRes, pausedRes)
    }

    @Test
    fun `workoutNotificationTextRes uses generic recording workout text when active and paused label when paused`() {
        val activeText = WorkoutSensorForegroundService.workoutNotificationTextRes(isPaused = false)
        val pausedText = WorkoutSensorForegroundService.workoutNotificationTextRes(isPaused = true)
        assertEquals(R.string.notification_recording_workout, activeText)
        assertEquals(R.string.notification_workout_paused, pausedText)
        assertNotEquals(activeText, pausedText)
    }

    @Test
    fun `WorkoutSensorArbitrator protects active watch workouts from phone recording interference and hands off cleanly`() {
        // Standalone watch run starts -> ACTIVATE.
        assertEquals(
            WorkoutSensorArbitrator.Decision.ACTIVATE,
            WorkoutSensorArbitrator.onStartDecision(
                caller = WorkoutSensorOwner.WATCH_RUN,
                activeOwnersBefore = emptySet()
            )
        )
        // Incoming phone recording while watch run is active -> DEFERRED (does not disrupt GPS/HR/ongoing).
        assertEquals(
            WorkoutSensorArbitrator.Decision.DEFERRED,
            WorkoutSensorArbitrator.onStartDecision(
                caller = WorkoutSensorOwner.RECORDING,
                activeOwnersBefore = setOf(WorkoutSensorOwner.WATCH_RUN)
            )
        )
        // Phone recording status updates while watch run owns sensors -> ignored for live notification.
        assertFalse(
            WorkoutSensorArbitrator.shouldApplyStatusUpdate(
                caller = WorkoutSensorOwner.RECORDING,
                activeOwners = setOf(WorkoutSensorOwner.WATCH_RUN, WorkoutSensorOwner.RECORDING)
            )
        )
        assertTrue(
            WorkoutSensorArbitrator.shouldApplyStatusUpdate(
                caller = WorkoutSensorOwner.WATCH_RUN,
                activeOwners = setOf(WorkoutSensorOwner.WATCH_RUN, WorkoutSensorOwner.RECORDING)
            )
        )
        // Phone recording ending while watch run is active -> NOOP (watch run keeps sensors & FGS).
        assertEquals(
            Pair(WorkoutSensorArbitrator.Decision.NOOP, WorkoutSensorOwner.WATCH_RUN),
            WorkoutSensorArbitrator.onStopDecision(
                caller = WorkoutSensorOwner.RECORDING,
                activeOwnersBefore = setOf(WorkoutSensorOwner.WATCH_RUN, WorkoutSensorOwner.RECORDING)
            )
        )
        // Strength workout preempts phone recording and hands off back to phone recording when finished.
        assertEquals(
            WorkoutSensorArbitrator.Decision.ACTIVATE,
            WorkoutSensorArbitrator.onStartDecision(
                caller = WorkoutSensorOwner.WORKOUT_SESSION,
                activeOwnersBefore = setOf(WorkoutSensorOwner.RECORDING)
            )
        )
        assertEquals(
            Pair(WorkoutSensorArbitrator.Decision.HANDOFF, WorkoutSensorOwner.RECORDING),
            WorkoutSensorArbitrator.onStopDecision(
                caller = WorkoutSensorOwner.WORKOUT_SESSION,
                activeOwnersBefore = setOf(WorkoutSensorOwner.WORKOUT_SESSION, WorkoutSensorOwner.RECORDING)
            )
        )
        // Final active owner stopping -> STOP_ALL.
        assertEquals(
            Pair(WorkoutSensorArbitrator.Decision.STOP_ALL, null),
            WorkoutSensorArbitrator.onStopDecision(
                caller = WorkoutSensorOwner.RECORDING,
                activeOwnersBefore = setOf(WorkoutSensorOwner.RECORDING)
            )
        )
    }

    @Test
    fun `ownerToSnapshotOnSwitch preserves accumulators across preemption and handoff while resetting fresh same-owner starts`() {
        // Preemption: WORKOUT_SESSION is active and remains registered while WATCH_RUN takes over -> snapshot WORKOUT_SESSION.
        assertEquals(
            WorkoutSensorOwner.WORKOUT_SESSION,
            WorkoutSensorArbitrator.ownerToSnapshotOnSwitch(
                currentActiveOwner = WorkoutSensorOwner.WORKOUT_SESSION,
                nextOwner = WorkoutSensorOwner.WATCH_RUN,
                stillRegisteredOwners = setOf(WorkoutSensorOwner.WORKOUT_SESSION, WorkoutSensorOwner.WATCH_RUN)
            )
        )
        // Handoff after stop: WATCH_RUN was already removed from registrations -> do not snapshot WATCH_RUN.
        assertNull(
            WorkoutSensorArbitrator.ownerToSnapshotOnSwitch(
                currentActiveOwner = WorkoutSensorOwner.WATCH_RUN,
                nextOwner = WorkoutSensorOwner.WORKOUT_SESSION,
                stillRegisteredOwners = setOf(WorkoutSensorOwner.WORKOUT_SESSION)
            )
        )
        // Fresh session for the same owner -> do not carry previous totals into the new registration.
        assertNull(
            WorkoutSensorArbitrator.ownerToSnapshotOnSwitch(
                currentActiveOwner = WorkoutSensorOwner.WORKOUT_SESSION,
                nextOwner = WorkoutSensorOwner.WORKOUT_SESSION,
                stillRegisteredOwners = setOf(WorkoutSensorOwner.WORKOUT_SESSION)
            )
        )
        // First activation from idle -> nothing to snapshot.
        assertNull(
            WorkoutSensorArbitrator.ownerToSnapshotOnSwitch(
                currentActiveOwner = null,
                nextOwner = WorkoutSensorOwner.WATCH_RUN,
                stillRegisteredOwners = setOf(WorkoutSensorOwner.WATCH_RUN)
            )
        )
        // Default SensorAccumulators starts clean at zero, while saved totals round-trip intact.
        val defaults = SensorAccumulators()
        assertEquals(0.0, defaults.accumulatedDistanceMeters, 0.0)
        assertEquals(0.0, defaults.accumulatedCalories, 0.0)
        assertEquals(0.0, defaults.reportedCalories, 0.0)
        val saved = SensorAccumulators(
            accumulatedDistanceMeters = 1250.5,
            accumulatedCalories = 54.2,
            reportedCalories = 48.0
        )
        assertEquals(1250.5, saved.accumulatedDistanceMeters, 0.0)
        assertEquals(54.2, saved.accumulatedCalories, 0.0)
        assertEquals(48.0, saved.reportedCalories, 0.0)
    }

    @Test
    fun `WorkoutSessionStore shouldApplyPresetStartResult ignores stale callbacks after account cleanup`() {
        assertTrue(
            WorkoutSessionStore.shouldApplyPresetStartResult(
                requestToken = 1L,
                currentToken = 1L,
                activeStartingPresetId = "preset-a",
                expectedPresetId = "preset-a"
            )
        )
        // Account cleanup (or arming a workout) bumps the token -> stale callback is ignored.
        assertFalse(
            WorkoutSessionStore.shouldApplyPresetStartResult(
                requestToken = 1L,
                currentToken = 2L,
                activeStartingPresetId = "preset-a",
                expectedPresetId = "preset-a"
            )
        )
        // Cleared or superseded startingPresetId -> ignored.
        assertFalse(
            WorkoutSessionStore.shouldApplyPresetStartResult(
                requestToken = 1L,
                currentToken = 1L,
                activeStartingPresetId = null,
                expectedPresetId = "preset-a"
            )
        )
        assertFalse(
            WorkoutSessionStore.shouldApplyPresetStartResult(
                requestToken = 1L,
                currentToken = 1L,
                activeStartingPresetId = "preset-b",
                expectedPresetId = "preset-a"
            )
        )
    }

    @Test
    fun `runAccountRetirementWorkoutCleanup retires all three workout stores, sensors, and ongoing service`() {
        val steps = mutableListOf<String>()
        WearSessionManager.runAccountRetirementWorkoutCleanup(
            resetWorkoutStore = { steps.add("workout") },
            resetRecordingStore = { steps.add("recording") },
            resetRunStore = { steps.add("run") },
            stopWorkoutSensors = { steps.add("sensors") },
            stopOngoingService = { steps.add("service") }
        )
        assertEquals(listOf("workout", "recording", "run", "sensors", "service"), steps)
    }

    @Test
    fun `canPostNotifications enforces POST_NOTIFICATIONS runtime grant on Android 13+`() {
        assertFalse(
            WorkoutSensorForegroundService.canPostNotifications(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                hasPostNotificationsPermission = false
            )
        )
        assertTrue(
            WorkoutSensorForegroundService.canPostNotifications(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                hasPostNotificationsPermission = true
            )
        )
        assertTrue(
            WorkoutSensorForegroundService.canPostNotifications(
                sdkInt = Build.VERSION_CODES.S_V2,
                hasPostNotificationsPermission = false
            )
        )
    }

    // ---- Active workout rightmost pinning & logical page stability ----

    @Test
    fun `visiblePages pins WORKOUT last only when workout is active and pinWorkoutLast is true`() {
        val ctx = WatchContext(
            pageOrder = listOf("goals", "workout", "water", "steps"),
            hiddenPages = listOf("medications", "entry", "trend", "fasting", "bowel")
        )

        // Idle: WORKOUT stays in its configured slot even if pinWorkoutLast is passed defensively.
        assertEquals(
            listOf(WatchPage.GOALS, WatchPage.WORKOUT, WatchPage.WATER, WatchPage.STEPS),
            ctx.visiblePages(workoutActive = false, pinWorkoutLast = true)
        )

        // Active without system Media Controls: WORKOUT stays in its configured slot.
        assertEquals(
            listOf(WatchPage.GOALS, WatchPage.WORKOUT, WatchPage.WATER, WatchPage.STEPS),
            ctx.visiblePages(workoutActive = true, pinWorkoutLast = false)
        )

        // Active with system Media Controls: WORKOUT moves to the rightmost slot.
        assertEquals(
            listOf(WatchPage.GOALS, WatchPage.WATER, WatchPage.STEPS, WatchPage.WORKOUT),
            ctx.visiblePages(workoutActive = true, pinWorkoutLast = true)
        )

        // Even when WORKOUT was hidden in user settings, an active workout surfaces it at lastIndex.
        val hiddenWorkoutCtx = WatchContext(
            pageOrder = listOf("goals", "water"),
            hiddenPages = listOf("workout", "medications", "entry", "trend", "fasting", "steps", "bowel")
        )
        assertEquals(
            listOf(WatchPage.GOALS, WatchPage.WATER),
            hiddenWorkoutCtx.visiblePages(workoutActive = false, pinWorkoutLast = true)
        )
        assertEquals(
            listOf(WatchPage.GOALS, WatchPage.WATER, WatchPage.WORKOUT),
            hiddenWorkoutCtx.visiblePages(workoutActive = true, pinWorkoutLast = true)
        )
    }

    @Test
    fun `resolveReorderedPageIndex preserves logical page across active workout pinning and unpinning`() {
        val pinned = listOf(WatchPage.GOALS, WatchPage.WATER, WatchPage.STEPS, WatchPage.WORKOUT)
        val idle = listOf(WatchPage.GOALS, WatchPage.WORKOUT, WatchPage.WATER, WatchPage.STEPS)

        // Starting workout moves WORKOUT from index 1 -> 3: follow WORKOUT to 3.
        assertEquals(
            3,
            resolveReorderedPageIndex(
                newPages = pinned,
                previousPage = WatchPage.WORKOUT,
                currentIndex = 1
            )
        )

        // Ending workout restores WORKOUT from index 3 -> 1: follow WORKOUT back to 1.
        assertEquals(
            1,
            resolveReorderedPageIndex(
                newPages = idle,
                previousPage = WatchPage.WORKOUT,
                currentIndex = 3
            )
        )

        // User viewing STEPS while workout starts (index 3 -> 2): stay on STEPS.
        assertEquals(
            2,
            resolveReorderedPageIndex(
                newPages = pinned,
                previousPage = WatchPage.STEPS,
                currentIndex = 3
            )
        )

        // Already on the right index -> null (no scroll needed).
        assertNull(
            resolveReorderedPageIndex(
                newPages = pinned,
                previousPage = WatchPage.GOALS,
                currentIndex = 0
            )
        )

        // Hidden WORKOUT removed at index 2 when list shrinks to 2 items -> clamp to 1.
        assertEquals(
            1,
            resolveReorderedPageIndex(
                newPages = listOf(WatchPage.GOALS, WatchPage.WATER),
                previousPage = WatchPage.WORKOUT,
                currentIndex = 2
            )
        )
    }

    // ---- Workout right-edge swipe-left -> system Media Controls state machine ----

    @Test
    fun `WorkoutMediaOverswipe isEnabled enforces active workout, availability, no overlays, and settled rightmost page`() {
        assertTrue(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = true,
                systemMediaControlsAvailable = true,
                hasActiveOverlay = false,
                currentPage = WatchPage.WORKOUT,
                currentPageIndex = 3,
                settledPageIndex = 3,
                lastPageIndex = 3
            )
        )
        // Suppress when idle.
        assertFalse(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = false,
                systemMediaControlsAvailable = true,
                hasActiveOverlay = false,
                currentPage = WatchPage.WORKOUT,
                currentPageIndex = 3,
                settledPageIndex = 3,
                lastPageIndex = 3
            )
        )
        // Suppress when system Media Controls are unavailable.
        assertFalse(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = true,
                systemMediaControlsAvailable = false,
                hasActiveOverlay = false,
                currentPage = WatchPage.WORKOUT,
                currentPageIndex = 3,
                settledPageIndex = 3,
                lastPageIndex = 3
            )
        )
        // Suppress while any workout modal/overlay is open.
        assertFalse(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = true,
                systemMediaControlsAvailable = true,
                hasActiveOverlay = true,
                currentPage = WatchPage.WORKOUT,
                currentPageIndex = 3,
                settledPageIndex = 3,
                lastPageIndex = 3
            )
        )
        // Suppress mid-swipe overshoot when dragging onto WORKOUT from the previous page.
        assertFalse(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = true,
                systemMediaControlsAvailable = true,
                hasActiveOverlay = false,
                currentPage = WatchPage.WORKOUT,
                currentPageIndex = 3,
                settledPageIndex = 2,
                lastPageIndex = 3
            )
        )
        // Suppress on non-WORKOUT pages.
        assertFalse(
            WorkoutMediaOverswipe.isEnabled(
                workoutActive = true,
                systemMediaControlsAvailable = true,
                hasActiveOverlay = false,
                currentPage = WatchPage.STEPS,
                currentPageIndex = 2,
                settledPageIndex = 2,
                lastPageIndex = 3
            )
        )
    }

    @Test
    fun `WorkoutMediaOverswipe launches on trigger drag, immediate drag, or leftward flick and cancels on retract`() {
        val thresholds = WorkoutMediaOverswipe.Thresholds.fromDensity(density = 2f)
        // density = 2f -> trigger=88px, immediate=136px, flingMin=24px, flingVel=700px/s

        // 1. Short drag below trigger + slow release -> cancel, no launch.
        val shortDrag = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = -40f,
            thresholds = thresholds,
            nowElapsedMs = 1_000L
        )
        assertFalse(shortDrag.shouldLaunch)
        assertEquals(-40f, shortDrag.consumedX, 0.01f)
        assertEquals(40f, shortDrag.state.dragPx, 0.01f)
        assertEquals(40f / 88f, WorkoutMediaOverswipe.peekProgress(shortDrag.state.dragPx, thresholds.triggerDragPx), 0.01f)

        val slowCancel = WorkoutMediaOverswipe.onRelease(
            state = shortDrag.state,
            velocityX = -100f,
            thresholds = thresholds,
            nowElapsedMs = 1_050L
        )
        assertFalse(slowCancel.shouldLaunch)
        assertEquals(0f, slowCancel.state.dragPx, 0.01f)

        // 2. Drag past trigger (44dp = 88px) + slow release -> launch!
        val triggerDrag = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = -92f,
            thresholds = thresholds,
            nowElapsedMs = 2_000L
        )
        assertFalse(triggerDrag.shouldLaunch)
        assertEquals(1f, WorkoutMediaOverswipe.peekProgress(triggerDrag.state.dragPx, thresholds.triggerDragPx), 0.01f)

        val triggerRelease = WorkoutMediaOverswipe.onRelease(
            state = triggerDrag.state,
            velocityX = 0f,
            thresholds = thresholds,
            nowElapsedMs = 2_050L
        )
        assertTrue(triggerRelease.shouldLaunch)
        assertEquals(2_050L, triggerRelease.state.lastLaunchElapsedMs)

        // 3. Quick leftward flick (>= 12dp = 24px AND <= -350dp/s = -700px/s) -> launch!
        val flickDrag = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = -30f,
            thresholds = thresholds,
            nowElapsedMs = 3_000L
        )
        val flickRelease = WorkoutMediaOverswipe.onRelease(
            state = flickDrag.state,
            velocityX = -900f,
            thresholds = thresholds,
            nowElapsedMs = 3_020L
        )
        assertTrue(flickRelease.shouldLaunch)

        // Tiny boundary nudge (< 12dp) with fast velocity does NOT accidentally launch.
        val nudgeDrag = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = -10f,
            thresholds = thresholds,
            nowElapsedMs = 4_000L
        )
        val nudgeRelease = WorkoutMediaOverswipe.onRelease(
            state = nudgeDrag.state,
            velocityX = -1200f,
            thresholds = thresholds,
            nowElapsedMs = 4_010L
        )
        assertFalse(nudgeRelease.shouldLaunch)

        // 4. Drag past trigger then drag back right -> smoothly retracts & cancels!
        val retract = WorkoutMediaOverswipe.onPreScrollRetract(
            state = triggerDrag.state, // dragPx = 92f
            availableX = 120f
        )
        assertEquals(92f, retract.consumedX, 0.01f)
        assertEquals(0f, retract.state.dragPx, 0.01f)
        assertFalse(
            WorkoutMediaOverswipe.onRelease(
                state = retract.state,
                velocityX = 0f,
                thresholds = thresholds,
                nowElapsedMs = 5_000L
            ).shouldLaunch
        )
    }

    @Test
    fun `WorkoutMediaOverswipe immediate drag launches once, absorbs jitter, and respects cooldown`() {
        val thresholds = WorkoutMediaOverswipe.Thresholds.fromDensity(density = 2f)
        // immediateDragPx = 136f

        val step1 = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = -80f,
            thresholds = thresholds,
            nowElapsedMs = 10_000L
        )
        assertFalse(step1.shouldLaunch)

        val immediate = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = step1.state,
            availableX = -60f, // total 140 >= 136
            thresholds = thresholds,
            nowElapsedMs = 10_020L
        )
        assertTrue(immediate.shouldLaunch)
        assertTrue(immediate.state.launchedThisGesture)
        assertEquals(0f, immediate.state.dragPx, 0.01f)

        // Trailing deltas and finger release in the same gesture do NOT double-launch.
        val trailingLeft = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = immediate.state,
            availableX = -50f,
            thresholds = thresholds,
            nowElapsedMs = 10_030L
        )
        assertFalse(trailingLeft.shouldLaunch)
        assertEquals(-50f, trailingLeft.consumedX, 0.01f)

        val jitterRight = WorkoutMediaOverswipe.onPreScrollRetract(
            state = trailingLeft.state,
            availableX = 12f
        )
        assertEquals(12f, jitterRight.consumedX, 0.01f)

        val releaseAfterImmediate = WorkoutMediaOverswipe.onRelease(
            state = jitterRight.state,
            velocityX = -1500f,
            thresholds = thresholds,
            nowElapsedMs = 10_040L
        )
        assertFalse(releaseAfterImmediate.shouldLaunch)
        assertFalse(releaseAfterImmediate.state.launchedThisGesture)

        // Cooldown (500ms) blocks immediate re-trigger, even after resetGesture().
        val afterReset = WorkoutMediaOverswipe.resetGesture(releaseAfterImmediate.state)
        assertTrue(WorkoutMediaOverswipe.isCoolingDown(afterReset, nowElapsedMs = 10_400L))
        val blockedByCooldown = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = afterReset,
            availableX = -200f,
            thresholds = thresholds,
            nowElapsedMs = 10_400L
        )
        assertFalse(blockedByCooldown.shouldLaunch)
        assertEquals(0f, blockedByCooldown.consumedX, 0.01f)

        // After cooldown expires (>= 500ms), launching works again.
        assertFalse(WorkoutMediaOverswipe.isCoolingDown(afterReset, nowElapsedMs = 10_520L))
        val afterCooldown = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = afterReset,
            availableX = -150f,
            thresholds = thresholds,
            nowElapsedMs = 10_520L
        )
        assertTrue(afterCooldown.shouldLaunch)
    }

    @Test
    fun `WorkoutMediaOverswipe direction helpers mirror horizontal gestures cleanly for RTL layouts`() {
        val thresholds = WorkoutMediaOverswipe.Thresholds.fromDensity(density = 2f)

        // LTR: identity mapping (+1f), outward swipe is negative X.
        assertEquals(1f, WorkoutMediaOverswipe.directionSign(isRtl = false), 0.001f)
        assertEquals(-50f, WorkoutMediaOverswipe.toLogicalX(-50f, isRtl = false), 0.001f)
        assertEquals(-50f, WorkoutMediaOverswipe.toPhysicalX(-50f, isRtl = false), 0.001f)

        // RTL: negated mapping (-1f), outward swipe past physical left edge is positive X.
        assertEquals(-1f, WorkoutMediaOverswipe.directionSign(isRtl = true), 0.001f)
        val rtlOutwardLogical = WorkoutMediaOverswipe.toLogicalX(physicalX = 92f, isRtl = true)
        assertEquals(-92f, rtlOutwardLogical, 0.001f)

        val rtlDrag = WorkoutMediaOverswipe.onPostScrollLeftEdge(
            state = WorkoutMediaOverswipe.State(),
            availableX = rtlOutwardLogical,
            thresholds = thresholds,
            nowElapsedMs = 20_000L
        )
        assertFalse(rtlDrag.shouldLaunch)
        assertEquals(92f, rtlDrag.state.dragPx, 0.01f)
        assertEquals(92f, WorkoutMediaOverswipe.toPhysicalX(rtlDrag.consumedX, isRtl = true), 0.01f)

        // Dragging back left (negative physical X in RTL) smoothly retracts the pull-peek pill.
        val rtlRetract = WorkoutMediaOverswipe.onPreScrollRetract(
            state = rtlDrag.state,
            availableX = WorkoutMediaOverswipe.toLogicalX(physicalX = -30f, isRtl = true)
        )
        assertEquals(62f, rtlRetract.state.dragPx, 0.01f)
        assertEquals(-30f, WorkoutMediaOverswipe.toPhysicalX(rtlRetract.consumedX, isRtl = true), 0.01f)

        // Rightward flick (positive physical velocity in RTL -> negative logical velocity) launches.
        val rtlRelease = WorkoutMediaOverswipe.onRelease(
            state = rtlRetract.state,
            velocityX = WorkoutMediaOverswipe.toLogicalX(physicalX = 900f, isRtl = true),
            thresholds = thresholds,
            nowElapsedMs = 20_030L
        )
        assertTrue(rtlRelease.shouldLaunch)
    }
}
