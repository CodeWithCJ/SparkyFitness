import asyncio
import concurrent.futures
import contextlib
import json
import sys
import threading
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from starlette.requests import Request

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

import routes
from schemas import (
    CoursePoint,
    GarminLoginRequest,
    HealthAndWellnessRequest,
    PushCourseRequest,
    PushStrengthPlanRequest,
    StrengthExercise,
    StrengthPlanItem,
    StrengthSet,
)
from workout_publish import publish_workout, publish_workout_on_days


@contextlib.contextmanager
def _patch_concurrency(max_concurrent: int):
    """Context manager setting global/class semaphores and dedicated executor for limit `N`."""
    class_limit = routes._class_concurrency_limit(max_concurrent)
    with concurrent.futures.ThreadPoolExecutor(
        max_workers=max_concurrent,
        thread_name_prefix="garmin",
    ) as executor:
        with mock.patch.multiple(
            routes,
            MAX_CONCURRENT_GARMIN_REQUESTS=max_concurrent,
            garmin_concurrency_semaphore=asyncio.Semaphore(max_concurrent),
            garmin_sync_semaphore=asyncio.Semaphore(class_limit),
            garmin_workout_send_semaphore=asyncio.Semaphore(class_limit),
            _garmin_executor=executor,
        ):
            yield


class GarminConcurrencyFairnessTests(unittest.IsolatedAsyncioTestCase):
    async def test_parse_max_concurrency_handles_invalid_and_non_positive_values(self):
        with mock.patch.object(routes, "logger"):
            self.assertEqual(routes._parse_max_concurrency(None), 4)
            self.assertEqual(routes._parse_max_concurrency(""), 4)
            self.assertEqual(routes._parse_max_concurrency("abc"), 4)
            self.assertEqual(routes._parse_max_concurrency("0"), 4)
            self.assertEqual(routes._parse_max_concurrency("-3"), 4)
            self.assertEqual(routes._parse_max_concurrency("6"), 6)

    async def test_sync_burst_does_not_starve_workout_send_when_n_gte_2(self):
        with _patch_concurrency(4):
            loop = asyncio.get_running_loop()
            entered = 0
            all_sync_slots_held = asyncio.Event()
            release_sync = threading.Event()

            def blocking_sync():
                nonlocal entered
                entered += 1
                if entered == 3:
                    loop.call_soon_threadsafe(all_sync_slots_held.set)
                release_sync.wait(timeout=5)
                return "sync-ok"

            sync_tasks = [
                asyncio.create_task(routes.safe_garmin_call(blocking_sync))
                for _ in range(6)
            ]
            try:
                await asyncio.wait_for(all_sync_slots_held.wait(), timeout=2)
                await asyncio.sleep(0)
                self.assertEqual(entered, 3)

                send_result = await asyncio.wait_for(
                    routes.safe_garmin_workout_call(lambda: "send-ok"),
                    timeout=2,
                )
                self.assertEqual(send_result, "send-ok")
            finally:
                release_sync.set()
                results = await asyncio.wait_for(
                    asyncio.gather(*sync_tasks), timeout=2
                )
                self.assertEqual(results, ["sync-ok"] * 6)

    async def test_workout_send_burst_does_not_starve_sync_when_n_gte_2(self):
        with _patch_concurrency(4):
            loop = asyncio.get_running_loop()
            entered = 0
            all_send_slots_held = asyncio.Event()
            release_sends = threading.Event()

            def blocking_send():
                nonlocal entered
                entered += 1
                if entered == 3:
                    loop.call_soon_threadsafe(all_send_slots_held.set)
                release_sends.wait(timeout=5)
                return "send-ok"

            send_tasks = [
                asyncio.create_task(routes.safe_garmin_workout_call(blocking_send))
                for _ in range(6)
            ]
            try:
                await asyncio.wait_for(all_send_slots_held.wait(), timeout=2)
                await asyncio.sleep(0)
                self.assertEqual(entered, 3)

                sync_result = await asyncio.wait_for(
                    routes.safe_garmin_call(lambda: "sync-ok"),
                    timeout=2,
                )
                self.assertEqual(sync_result, "sync-ok")
            finally:
                release_sends.set()
                results = await asyncio.wait_for(
                    asyncio.gather(*send_tasks), timeout=2
                )
                self.assertEqual(results, ["send-ok"] * 6)

    async def test_n_equals_2_allows_concurrent_sync_and_workout_send(self):
        with _patch_concurrency(2):
            loop = asyncio.get_running_loop()
            sync_started = asyncio.Event()
            release_sync = threading.Event()

            def blocking_sync():
                loop.call_soon_threadsafe(sync_started.set)
                release_sync.wait(timeout=5)
                return "sync-ok"

            sync_task = asyncio.create_task(routes.safe_garmin_call(blocking_sync))
            try:
                await asyncio.wait_for(sync_started.wait(), timeout=2)
                send_result = await asyncio.wait_for(
                    routes.safe_garmin_workout_call(lambda: "send-ok"),
                    timeout=2,
                )
                self.assertEqual(send_result, "send-ok")
            finally:
                release_sync.set()
                self.assertEqual(await asyncio.wait_for(sync_task, timeout=2), "sync-ok")

    async def test_global_concurrency_never_exceeds_n(self):
        limit = 3
        with _patch_concurrency(limit):
            lock = threading.Lock()
            active = 0
            peak = 0
            loop = asyncio.get_running_loop()
            peak_reached = asyncio.Event()
            release_all = threading.Event()

            def tracked_work(label: str):
                nonlocal active, peak
                with lock:
                    active += 1
                    peak = max(peak, active)
                    if active == limit:
                        loop.call_soon_threadsafe(peak_reached.set)
                release_all.wait(timeout=5)
                with lock:
                    active -= 1
                return label

            tasks = [
                asyncio.create_task(routes.safe_garmin_call(tracked_work, f"s{i}"))
                for i in range(4)
            ] + [
                asyncio.create_task(
                    routes.safe_garmin_workout_call(tracked_work, f"w{i}")
                )
                for i in range(4)
            ]
            try:
                await asyncio.wait_for(peak_reached.wait(), timeout=2)
                await asyncio.sleep(0)
                self.assertEqual(peak, limit)
            finally:
                release_all.set()
                await asyncio.wait_for(asyncio.gather(*tasks), timeout=2)
            self.assertLessEqual(peak, limit)
            self.assertEqual(active, 0)

    async def test_n_equals_1_works_without_deadlocking(self):
        with _patch_concurrency(1):
            sync_task = asyncio.create_task(routes.safe_garmin_call(lambda: "sync-1"))
            send_task = asyncio.create_task(
                routes.safe_garmin_workout_call(lambda: "send-1")
            )
            results = await asyncio.wait_for(
                asyncio.gather(sync_task, send_task), timeout=2
            )
            self.assertEqual(results, ["sync-1", "send-1"])

    async def test_errors_and_queued_cancellation_release_semaphores_cleanly(self):
        with _patch_concurrency(2):
            def failing_call():
                raise RuntimeError("boom")

            with self.assertRaises(RuntimeError):
                await routes.safe_garmin_workout_call(failing_call)

            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)
            self.assertEqual(routes.garmin_sync_semaphore._value, 1)

            # Cancellation while holding the class semaphore and waiting on global
            # releases the class semaphore cleanly.
            await routes.garmin_concurrency_semaphore.acquire()
            await routes.garmin_concurrency_semaphore.acquire()
            try:
                waiting_task = asyncio.create_task(
                    routes.safe_garmin_workout_call(lambda: "never-runs")
                )
                await asyncio.sleep(0)
                self.assertEqual(routes.garmin_workout_send_semaphore._value, 0)

                waiting_task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await waiting_task

                self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)
            finally:
                routes.garmin_concurrency_semaphore.release()
                routes.garmin_concurrency_semaphore.release()

            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)

    async def test_inflight_cancellation_holds_permits_until_worker_thread_exits(self):
        with _patch_concurrency(1):
            loop = asyncio.get_running_loop()
            worker_entered = asyncio.Event()
            release_worker = threading.Event()
            second_entered = asyncio.Event()

            def slow_worker():
                loop.call_soon_threadsafe(worker_entered.set)
                release_worker.wait(timeout=5)
                return "slow-done"

            def second_worker():
                loop.call_soon_threadsafe(second_entered.set)
                return "second-done"

            first_task = asyncio.create_task(
                routes.safe_garmin_workout_call(slow_worker)
            )
            try:
                await asyncio.wait_for(worker_entered.wait(), timeout=2)
                # Cancel while the worker thread is actively running.
                first_task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await first_task

                # Permits MUST remain held until the running thread finishes.
                self.assertEqual(routes.garmin_concurrency_semaphore._value, 0)
                self.assertEqual(routes.garmin_workout_send_semaphore._value, 0)

                second_task = asyncio.create_task(
                    routes.safe_garmin_call(second_worker)
                )
                await asyncio.sleep(0.05)
                self.assertFalse(second_entered.is_set())
            finally:
                release_worker.set()

            result = await asyncio.wait_for(second_task, timeout=2)
            self.assertEqual(result, "second-done")
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 1)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)
            self.assertEqual(routes.garmin_sync_semaphore._value, 1)

    async def test_multi_day_publish_yields_slots_between_writes_for_waiting_sync(self):
        with _patch_concurrency(1):
            loop = asyncio.get_running_loop()
            first_schedule_started = asyncio.Event()
            allow_first_schedule_finish = threading.Event()
            events: list[str] = []

            class FakeGarmin:
                def get_workouts(self, start, limit, **kwargs):
                    events.append("get_workouts")
                    return []

                def upload_workout(self, workout):
                    events.append("upload_workout")
                    return {"workoutId": 42}

                def get_scheduled_workouts_by_period(self, start, end):
                    events.append("get_scheduled")
                    return []

                def schedule_workout(self, workout_id, day):
                    events.append(f"schedule:{day}")
                    if day == "2026-12-07":
                        loop.call_soon_threadsafe(first_schedule_started.set)
                        allow_first_schedule_finish.wait(timeout=5)
                    return {}

            days = ["2026-12-07", "2026-12-14", "2026-12-21"]
            publish_task = asyncio.create_task(
                publish_workout_on_days(
                    FakeGarmin(),
                    {"workoutName": "Upper A"},
                    days,
                    routes.safe_garmin_workout_call,
                    lock_key="user-1:Upper A",
                )
            )
            try:
                await asyncio.wait_for(first_schedule_started.wait(), timeout=2)

                def sync_call():
                    events.append("sync")
                    return "sync-done"

                sync_task = asyncio.create_task(routes.safe_garmin_call(sync_call))
                await asyncio.sleep(0)
            finally:
                allow_first_schedule_finish.set()

            sync_result, publish_result = await asyncio.wait_for(
                asyncio.gather(sync_task, publish_task), timeout=2
            )
            self.assertEqual(sync_result, "sync-done")
            self.assertEqual(publish_result["scheduled"], days)
            self.assertIn("sync", events)
            self.assertGreater(events.index("sync"), events.index("schedule:2026-12-07"))
            self.assertLess(events.index("sync"), events.index("schedule:2026-12-21"))

    async def test_concurrent_same_workout_publish_does_not_create_duplicates(self):
        with _patch_concurrency(4):
            loop = asyncio.get_running_loop()
            first_find_started = asyncio.Event()
            release_first_find = threading.Event()
            lock = threading.Lock()
            workouts: list[dict] = []
            scheduled: list[dict] = []
            uploads = 0
            updates = 0

            class SharedFakeGarmin:
                def get_workouts(self, start, limit, **kwargs):
                    if not first_find_started.is_set():
                        loop.call_soon_threadsafe(first_find_started.set)
                        release_first_find.wait(timeout=5)
                    with lock:
                        return list(workouts[start : start + limit])

                def upload_workout(self, workout):
                    nonlocal uploads
                    with lock:
                        uploads += 1
                        wid = 100 + uploads
                        workouts.append(
                            {"workoutName": workout["workoutName"], "workoutId": wid}
                        )
                        return {"workoutId": wid}

                def update_workout(self, workout_id, workout):
                    nonlocal updates
                    with lock:
                        updates += 1
                        return {}

                def get_scheduled_workouts_by_period(self, start, end):
                    with lock:
                        return list(scheduled)

                def schedule_workout(self, workout_id, day):
                    with lock:
                        scheduled.append({"workoutId": workout_id, "date": day})
                        return {}

            garmin = SharedFakeGarmin()
            t1 = asyncio.create_task(
                publish_workout(
                    garmin,
                    {"workoutName": "Tempo Run"},
                    "2026-12-10",
                    routes.safe_garmin_workout_call,
                    lock_key="user-1:Tempo Run",
                )
            )
            try:
                await asyncio.wait_for(first_find_started.wait(), timeout=2)
                t2 = asyncio.create_task(
                    publish_workout(
                        garmin,
                        {"workoutName": "Tempo Run"},
                        "2026-12-10",
                        routes.safe_garmin_workout_call,
                        lock_key="user-1:Tempo Run",
                    )
                )
                await asyncio.sleep(0)
            finally:
                release_first_find.set()

            r1, r2 = await asyncio.wait_for(asyncio.gather(t1, t2), timeout=2)
            self.assertEqual(uploads, 1)
            self.assertEqual(updates, 1)
            self.assertEqual(r1["workout_id"], r2["workout_id"])
            self.assertFalse(r1["replaced"])
            self.assertTrue(r2["replaced"])
            self.assertEqual(len(scheduled), 1)

    async def test_cancelled_inflight_upload_keeps_workout_lock_until_thread_exits(self):
        # At N >= 3 plenty of semaphore slots remain, so only the per-workout
        # lock prevents a second publish from racing a cancelled in-flight upload.
        with _patch_concurrency(4):
            loop = asyncio.get_running_loop()
            upload_entered = asyncio.Event()
            release_upload = threading.Event()
            second_find_entered = asyncio.Event()
            lock = threading.Lock()
            workouts: list[dict] = []
            scheduled: list[dict] = []
            uploads = 0
            updates = 0
            find_calls = 0

            class SharedFakeGarmin:
                def get_workouts(self, start, limit, **kwargs):
                    nonlocal find_calls
                    with lock:
                        find_calls += 1
                        if find_calls >= 2:
                            loop.call_soon_threadsafe(second_find_entered.set)
                        return list(workouts[start : start + limit])

                def upload_workout(self, workout):
                    nonlocal uploads
                    loop.call_soon_threadsafe(upload_entered.set)
                    release_upload.wait(timeout=5)
                    with lock:
                        uploads += 1
                        wid = 500 + uploads
                        workouts.append(
                            {"workoutName": workout["workoutName"], "workoutId": wid}
                        )
                        return {"workoutId": wid}

                def update_workout(self, workout_id, workout):
                    nonlocal updates
                    with lock:
                        updates += 1
                        return {}

                def get_scheduled_workouts_by_period(self, start, end):
                    with lock:
                        return list(scheduled)

                def schedule_workout(self, workout_id, day):
                    with lock:
                        scheduled.append({"workoutId": workout_id, "date": day})
                        return {}

            garmin = SharedFakeGarmin()
            t1 = asyncio.create_task(
                publish_workout(
                    garmin,
                    {"workoutName": "Hill Repeats"},
                    "2026-12-12",
                    routes.safe_garmin_workout_call,
                    lock_key="user-1:Hill Repeats",
                )
            )
            try:
                await asyncio.wait_for(upload_entered.wait(), timeout=2)
                # Cancel publish 1 while upload_workout is still running in its thread.
                t1.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await t1

                # Start publish 2 for the same workout: must stay blocked until
                # publish 1's upload thread completes.
                t2 = asyncio.create_task(
                    publish_workout(
                        garmin,
                        {"workoutName": "Hill Repeats"},
                        "2026-12-12",
                        routes.safe_garmin_workout_call,
                        lock_key="user-1:Hill Repeats",
                    )
                )
                await asyncio.sleep(0.05)
                self.assertFalse(second_find_entered.is_set())
            finally:
                release_upload.set()

            r2 = await asyncio.wait_for(t2, timeout=2)
            self.assertEqual(uploads, 1)
            self.assertEqual(updates, 1)
            self.assertEqual(r2["workout_id"], 501)
            self.assertTrue(r2["replaced"])
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 4)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 3)

    async def test_health_and_wellness_sync_runs_concurrently_with_workout_send(self):
        with _patch_concurrency(2):
            loop = asyncio.get_running_loop()
            summary_started = asyncio.Event()
            release_summary = threading.Event()
            schedule_calls: list[str] = []

            class FakeClient:
                def dumps(self):
                    return json.dumps({"di_token": "tok"})

            class FakeGarmin:
                def __init__(self, **kwargs):
                    self.client = FakeClient()

                def login(self, tokens):
                    return None

                def get_user_summary(self, day):
                    loop.call_soon_threadsafe(summary_started.set)
                    release_summary.wait(timeout=5)
                    return {"totalSteps": 8500}

                def get_workouts(self, start, limit, **kwargs):
                    return []

                def upload_workout(self, workout):
                    return {"workoutId": 77}

                def get_scheduled_workouts_by_period(self, start, end):
                    return []

                def schedule_workout(self, workout_id, day):
                    schedule_calls.append(day)
                    return {}

            health_req = HealthAndWellnessRequest(
                user_id="user-1",
                tokens=json.dumps({"di_token": "tok"}),
                start_date="2026-12-07",
                end_date="2026-12-07",
                metric_types=["steps"],
            )
            plan_req = PushStrengthPlanRequest(
                user_id="user-1",
                tokens=json.dumps({"di_token": "tok"}),
                workouts=[
                    StrengthPlanItem(
                        name="Lower A",
                        dates=["2026-12-07", "2026-12-14"],
                        exercises=[
                            StrengthExercise(
                                name="Squat",
                                sets=[StrengthSet(reps=5, weight_kg=100)],
                            )
                        ],
                    )
                ],
            )
            with mock.patch.object(routes, "Garmin", FakeGarmin), mock.patch.object(
                routes, "logger"
            ):
                health_task = asyncio.create_task(
                    routes.get_health_and_wellness(health_req)
                )
                try:
                    await asyncio.wait_for(summary_started.wait(), timeout=2)
                    # While get_health_and_wellness holds the sync slot in a worker
                    # thread, push_strength_plan completes immediately on the workout slot.
                    plan_resp = await asyncio.wait_for(
                        routes.push_strength_plan(plan_req), timeout=2
                    )
                    self.assertEqual(plan_resp["status"], "success")
                    self.assertEqual(schedule_calls, ["2026-12-07", "2026-12-14"])
                finally:
                    release_summary.set()
                health_resp = await asyncio.wait_for(health_task, timeout=2)
                self.assertEqual(
                    health_resp["data"]["steps"],
                    [{"date": "2026-12-07", "value": 8500}],
                )

    async def test_push_course_queue_timeout_releases_class_semaphore_without_leaking(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "COURSE_QUEUE_WAIT_SECONDS", 0.05
        ):
            # Hold both global slots so push_course acquires the workout_send class
            # semaphore, then times out waiting on the global semaphore.
            await routes.garmin_concurrency_semaphore.acquire()
            await routes.garmin_concurrency_semaphore.acquire()
            try:
                with self.assertRaises(routes._GarminQueueTimeoutError):
                    await routes._run_garmin_call(
                        routes.garmin_workout_send_semaphore,
                        lambda: "should-not-run",
                        queue_timeout=0.05,
                    )
                self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)
            finally:
                routes.garmin_concurrency_semaphore.release()
                routes.garmin_concurrency_semaphore.release()
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)

    async def test_garmin_calls_use_dedicated_executor(self):
        with _patch_concurrency(2):
            thread_name = await routes.safe_garmin_call(
                lambda: threading.current_thread().name
            )
            self.assertTrue(thread_name.startswith("garmin"))

    @staticmethod
    def _sample_course_request() -> PushCourseRequest:
        return PushCourseRequest(
            user_id="user-1",
            tokens=json.dumps({"di_token": "tok"}),
            name="Loop",
            activity="run",
            points=[
                CoursePoint(lat=51.0, lon=0.0, alt=10),
                CoursePoint(lat=51.001, lon=0.0, alt=15),
            ],
        )

    @staticmethod
    def _fake_course_garmin(on_login=None):
        class FakeGarmin:
            def __init__(self, is_cn=False):
                self.client = mock.Mock()
                self.client.dumps.return_value = json.dumps({"di_token": "tok"})

            def login(self, tokens):
                if on_login is not None:
                    on_login(tokens)

        return FakeGarmin

    async def test_push_course_route_returns_503_when_login_queue_times_out(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "COURSE_QUEUE_WAIT_SECONDS", 0.05
        ):
            login_called = False
            push_called = False

            def record_login(_tokens):
                nonlocal login_called
                login_called = True

            def fake_push_course(garmin, route):
                nonlocal push_called
                push_called = True
                return 99

            # Occupy the single workout_send slot at N=2 so login queues until expiry.
            await routes.garmin_workout_send_semaphore.acquire()
            try:
                with mock.patch.object(
                    routes, "Garmin", self._fake_course_garmin(record_login)
                ), mock.patch.object(routes, "push_course", fake_push_course):
                    with self.assertRaises(HTTPException) as ctx:
                        await routes.push_course_route(self._sample_course_request())
                    self.assertEqual(ctx.exception.status_code, 503)
                    self.assertFalse(login_called)
                    self.assertFalse(push_called)
            finally:
                routes.garmin_workout_send_semaphore.release()
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_workout_send_semaphore._value, 1)

    async def test_push_course_route_returns_503_when_deadline_expires_after_login(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "COURSE_QUEUE_WAIT_SECONDS", 0.05
        ):
            push_called = False

            def slow_login(_tokens):
                time.sleep(0.08)

            def fake_push_course(garmin, route):
                nonlocal push_called
                push_called = True
                return 99

            with mock.patch.object(
                routes, "Garmin", self._fake_course_garmin(slow_login)
            ), mock.patch.object(routes, "push_course", fake_push_course):
                with self.assertRaises(HTTPException) as ctx:
                    await routes.push_course_route(self._sample_course_request())
                self.assertEqual(ctx.exception.status_code, 503)
                self.assertFalse(push_called)

    async def test_push_course_route_does_not_interrupt_running_course_creation(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "COURSE_QUEUE_WAIT_SECONDS", 0.05
        ):
            def slow_push_course(garmin, route):
                # Exceeds COURSE_QUEUE_WAIT_SECONDS once running; must finish cleanly.
                time.sleep(0.1)
                return 42

            with mock.patch.object(
                routes, "Garmin", self._fake_course_garmin()
            ), mock.patch.object(routes, "push_course", slow_push_course):
                resp = await routes.push_course_route(self._sample_course_request())
                self.assertEqual(resp["status"], "success")
                self.assertEqual(resp["course_id"], 42)

    async def test_garmin_login_and_resume_login_run_in_worker_thread(self):
        with _patch_concurrency(2):
            threads: list[str] = []

            class FakeClient:
                def dumps(self):
                    return json.dumps({"di_token": "tok"})

            class FakeGarmin:
                def __init__(self, **kwargs):
                    self.client = FakeClient()

                def login(self):
                    threads.append(threading.current_thread().name)
                    return ("needs_mfa", {"cookie": "abc"})

                def resume_login(self, client_state, mfa_code):
                    threads.append(threading.current_thread().name)
                    return None

            async def _receive():
                return {
                    "type": "http.request",
                    "body": json.dumps(
                        {
                            "user_id": "user-1",
                            "client_state": {"cookie": "abc"},
                            "mfa_code": "123456",
                        }
                    ).encode(),
                    "more_body": False,
                }

            fake_request = Request(
                {"type": "http", "method": "POST", "path": "/auth/garmin/resume_login", "headers": []},
                _receive,
            )

            with mock.patch.object(routes, "Garmin", FakeGarmin), mock.patch.object(
                routes, "logger"
            ):
                login_resp = await routes.garmin_login(
                    GarminLoginRequest(
                        user_id="user-1",
                        email="u@example.com",
                        password="pw",
                    )
                )
                resume_resp = await routes.garmin_resume_login(fake_request)

            self.assertEqual(login_resp["status"], "needs_mfa")
            self.assertEqual(resume_resp["status"], "success")
            self.assertEqual(len(threads), 2)
            self.assertTrue(all(name.startswith("garmin") for name in threads))
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_sync_semaphore._value, 1)

    async def test_garmin_resume_login_returns_503_when_queue_times_out(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "MFA_QUEUE_WAIT_SECONDS", 0.05
        ):
            resume_called = False

            class FakeClient:
                def dumps(self):
                    return json.dumps({"di_token": "tok"})

            class FakeGarmin:
                def __init__(self, **kwargs):
                    self.client = FakeClient()

                def resume_login(self, client_state, mfa_code):
                    nonlocal resume_called
                    resume_called = True

            async def _receive():
                return {
                    "type": "http.request",
                    "body": json.dumps(
                        {
                            "user_id": "user-1",
                            "client_state": {"cookie": "abc"},
                            "mfa_code": "123456",
                        }
                    ).encode(),
                    "more_body": False,
                }

            fake_request = Request(
                {"type": "http", "method": "POST", "path": "/auth/garmin/resume_login", "headers": []},
                _receive,
            )

            # Hold the single sync slot at N=2 so resume_login cannot be admitted in time.
            await routes.garmin_sync_semaphore.acquire()
            try:
                with mock.patch.object(routes, "Garmin", FakeGarmin), mock.patch.object(
                    routes, "logger"
                ):
                    with self.assertRaises(HTTPException) as ctx:
                        await asyncio.wait_for(
                            routes.garmin_resume_login(fake_request), timeout=2
                        )
                    self.assertEqual(ctx.exception.status_code, 503)
                    self.assertFalse(resume_called)
            finally:
                routes.garmin_sync_semaphore.release()
            self.assertEqual(routes.garmin_concurrency_semaphore._value, 2)
            self.assertEqual(routes.garmin_sync_semaphore._value, 1)

    async def test_garmin_resume_login_rechecks_deadline_and_does_not_interrupt_running_call(self):
        with _patch_concurrency(2), mock.patch.object(
            routes, "MFA_QUEUE_WAIT_SECONDS", 0.15
        ):
            resume_called = False

            class FakeClient:
                def dumps(self):
                    return json.dumps({"di_token": "tok"})

            class SlowFakeGarmin:
                def __init__(self, **kwargs):
                    self.client = FakeClient()

                def resume_login(self, client_state, mfa_code):
                    nonlocal resume_called
                    resume_called = True
                    # Exceeds MFA_QUEUE_WAIT_SECONDS once running; must finish cleanly.
                    time.sleep(0.25)

            async def _receive():
                return {
                    "type": "http.request",
                    "body": json.dumps(
                        {
                            "user_id": "user-1",
                            "client_state": {"cookie": "abc"},
                            "mfa_code": "123456",
                        }
                    ).encode(),
                    "more_body": False,
                }

            fake_request = Request(
                {"type": "http", "method": "POST", "path": "/auth/garmin/resume_login", "headers": []},
                _receive,
            )

            with mock.patch.object(routes, "Garmin", SlowFakeGarmin), mock.patch.object(
                routes, "logger"
            ):
                resp = await routes.garmin_resume_login(fake_request)
            self.assertEqual(resp["status"], "success")
            self.assertTrue(resume_called)

            # Delay dispatch past the admission deadline after the handler starts:
            # the worker rechecks the deadline and returns 503 without calling resume_login.
            resume_called = False
            original_safe_call = routes.safe_garmin_call

            async def _delayed_call(fn, *args, **kwargs):
                await asyncio.sleep(0.2)
                return await original_safe_call(fn, *args, **kwargs)

            with mock.patch.object(
                routes, "Garmin", SlowFakeGarmin
            ), mock.patch.object(routes, "logger"), mock.patch.object(
                routes, "safe_garmin_call", _delayed_call
            ):
                with self.assertRaises(HTTPException) as ctx:
                    await routes.garmin_resume_login(fake_request)
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertFalse(resume_called)

    async def test_summary_captured_at_excludes_slot_queue_wait(self):
        with _patch_concurrency(2):
            loop = asyncio.get_running_loop()
            login_entered = asyncio.Event()
            release_login = threading.Event()
            blocker_acquired = asyncio.Event()
            release_blocker = asyncio.Event()
            released_at = None

            class FakeClient:
                def dumps(self):
                    return json.dumps({"di_token": "tok"})

            class FakeGarmin:
                def __init__(self, **kwargs):
                    self.client = FakeClient()

                def login(self, tokens):
                    loop.call_soon_threadsafe(login_entered.set)
                    release_login.wait(timeout=5)
                    return None

                def get_user_summary(self, day):
                    return {"totalKilocalories": 1800, "activeKilocalories": 300}

            async def _hold_sync_slot():
                nonlocal released_at
                await routes.garmin_sync_semaphore.acquire()
                try:
                    blocker_acquired.set()
                    await release_blocker.wait()
                    released_at = datetime.now(timezone.utc)
                    released_at = released_at.replace(
                        microsecond=(released_at.microsecond // 1000) * 1000
                    )
                finally:
                    routes.garmin_sync_semaphore.release()

            health_req = HealthAndWellnessRequest(
                user_id="user-1",
                tokens=json.dumps({"di_token": "tok"}),
                start_date="2026-12-07",
                end_date="2026-12-07",
                metric_types=["daily_summary"],
            )

            with mock.patch.object(routes, "Garmin", FakeGarmin), mock.patch.object(
                routes, "logger"
            ):
                health_task = asyncio.create_task(
                    routes.get_health_and_wellness(health_req)
                )
                blocker_task = None
                try:
                    await asyncio.wait_for(login_entered.wait(), timeout=2)
                    # Queue the contender while login still holds the single sync
                    # slot so FIFO hands it the slot before get_user_summary runs.
                    blocker_task = asyncio.create_task(_hold_sync_slot())
                    await asyncio.sleep(0)
                    release_login.set()
                    await asyncio.wait_for(blocker_acquired.wait(), timeout=2)
                    # Let get_health_and_wellness reach and queue at get_user_summary.
                    await asyncio.sleep(0.08)
                    release_blocker.set()
                    await asyncio.wait_for(blocker_task, timeout=2)
                    health_resp = await asyncio.wait_for(health_task, timeout=2)
                finally:
                    release_login.set()
                    release_blocker.set()
                    for task in (blocker_task, health_task):
                        if task is not None and not task.done():
                            task.cancel()
                            with contextlib.suppress(BaseException):
                                await task

            captured_str = health_resp["data"]["daily_summary"][0]["captured_at"]
            captured_at = datetime.fromisoformat(captured_str)
            assert released_at is not None
            self.assertGreaterEqual(captured_at, released_at)


if __name__ == "__main__":
    unittest.main()
