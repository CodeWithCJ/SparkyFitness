# routes.py
from __future__ import annotations

import asyncio
import concurrent.futures
import contextvars
import functools
import json
import logging
import os
import time
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request
from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminConnectTooManyRequestsError,
)

# Import from your new files
from weight_push import push_weigh_in
from water_push import PartialWaterPush, push_water_change
from schemas import (
    GarminLoginRequest,
    PersonalApiTokenRequest,
    GearRequest,
    PushWeightRequest,
    PushWaterRequest,
    HealthAndWellnessRequest,
    HeartRateZonesRequest,
    ActivitiesAndWorkoutsRequest,
    NutritionDiaryRequest,
    PushCourseRequest,
    PushRunWeekRequest,
    PushRunWorkoutRequest,
    PushStrengthPlanRequest,
    PushStrengthWorkoutRequest,
)
from course_push import push_course
from personal_api import (
    PERSONAL_API_HEALTH_METRICS,
    PERSONAL_API_ORIGINAL_FILE_FIELD,
    PersonalApiAuthError,
    PersonalApiGarmin,
    PersonalApiRateLimitError,
    exchange_api_key,
)
from strength import build_strength_workout, garmin_matches
from workout_publish import (
    publish_workout,
    publish_workout_on_days,
    track_active_workout_worker,
)
from workouts import build_running_workout
from service import (
    ALL_HEALTH_METRICS,
    body_composition_record,
    GARMIN_DATA_SOURCE,
    IS_CN,
    SAVE_MOCK_DATA,
    _load_from_local_file,
    _save_to_local_file,
    clean_garmin_data,
    convert_activities_units,
    extract_sleep_details,
    extract_step_goal,
    get_dates_in_range,
    validate_date_range,
    grams_to_kg,
    map_garmin_stress_to_mood,
    project_race_predictions,
    mock_filename,
    meters_to_km,
    project_body_battery_fallback,
    project_intraday_steps,
    project_naps,
    project_workout_effort,
    project_daily_calorie_metrics,
    safe_convert,
    seconds_to_minutes,
    totals_captured_at,
)

logging.basicConfig(level=logging.DEBUG)
logger = logging.getLogger(__name__)

# Create the router
router = APIRouter()

DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS = 4


def _parse_max_concurrency(raw: str | None) -> int:
    """Parse `GARMIN_MAX_CONCURRENCY`, falling back to the default on invalid values."""
    if not raw or not raw.strip():
        return DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS
    try:
        value = int(raw.strip())
    except ValueError:
        logger.warning(
            "Invalid GARMIN_MAX_CONCURRENCY=%r; falling back to %d.",
            raw,
            DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS,
        )
        return DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS
    if value <= 0:
        logger.warning(
            "Non-positive GARMIN_MAX_CONCURRENCY=%r; falling back to %d.",
            raw,
            DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS,
        )
        return DEFAULT_MAX_CONCURRENT_GARMIN_REQUESTS
    return value


def _class_concurrency_limit(max_concurrent: int) -> int:
    """Return the per-class concurrency cap derived from the global limit `N`."""
    return max(1, max_concurrent - 1)


# Bounded concurrency & cross-class fairness policy:
# - Global limit `N` (`GARMIN_MAX_CONCURRENCY`, default 4) caps total in-flight
#   Garmin Connect worker threads across all routes.
# - Each workload class (`garmin_sync_semaphore` for sync/read traffic,
#   `garmin_workout_send_semaphore` for workout/course sends) is capped at
#   `max(1, N - 1)` and acquired BEFORE `garmin_concurrency_semaphore`.
# - Consistent lock ordering (class -> global) prevents deadlocks.
# - Trade-offs:
#   * For N >= 2, neither class can monopolize all N global slots, leaving at
#     least 1 slot immediately available for the other class (at N == 2, each
#     class alone runs at concurrency 1 so the 2nd slot stays reserved).
#   * For N == 1, both class caps clamp to 1 so neither class deadlocks; cross-
#     class progress then relies on per-call slot yielding between API calls.
MAX_CONCURRENT_GARMIN_REQUESTS = _parse_max_concurrency(
    os.getenv("GARMIN_MAX_CONCURRENCY")
)
garmin_concurrency_semaphore = asyncio.Semaphore(MAX_CONCURRENT_GARMIN_REQUESTS)
garmin_sync_semaphore = asyncio.Semaphore(
    _class_concurrency_limit(MAX_CONCURRENT_GARMIN_REQUESTS)
)
garmin_workout_send_semaphore = asyncio.Semaphore(
    _class_concurrency_limit(MAX_CONCURRENT_GARMIN_REQUESTS)
)
_garmin_executor = concurrent.futures.ThreadPoolExecutor(
    max_workers=MAX_CONCURRENT_GARMIN_REQUESTS,
    thread_name_prefix="garmin",
)
# Shorter than the phone's 30 s request timeout, so a queued send gives up first.
COURSE_QUEUE_WAIT_SECONDS = 20
# Well below the server's 120 s timeout so a queued MFA continuation fails with
# HTTP 503 before the server stops waiting, avoiding burning a one-shot code.
MFA_QUEUE_WAIT_SECONDS = 20


def _metric_counts(data) -> dict:
    """Metric names with record counts, so logs never carry health values."""
    if not isinstance(data, dict):
        return {}
    return {
        key: len(value) if isinstance(value, (list, dict)) else 1
        for key, value in data.items()
    }


class _GarminQueueTimeoutError(Exception):
    """Raised when waiting for a Garmin concurrency slot exceeds the caller's budget."""


async def _acquire_garmin_permits(
    class_semaphore: asyncio.Semaphore,
    global_semaphore: asyncio.Semaphore,
    queue_timeout: float | None = None,
) -> None:
    """Acquire `class_semaphore` then `global_semaphore` without leaking on cancel/timeout."""
    async def _acquire() -> None:
        await class_semaphore.acquire()
        try:
            await global_semaphore.acquire()
        except BaseException:
            class_semaphore.release()
            raise

    if queue_timeout is None:
        await _acquire()
    else:
        try:
            async with asyncio.timeout(queue_timeout):
                await _acquire()
        except TimeoutError:
            raise _GarminQueueTimeoutError() from None


async def _run_garmin_call(
    class_semaphore: asyncio.Semaphore,
    fn,
    *args,
    queue_timeout: float | None = None,
    **kwargs,
):
    """Run a blocking Garmin call in a worker thread while preserving the concurrency bound.

    Permits are acquired in fixed order (class -> global). If the awaiting
    coroutine is cancelled while queued, permits are never leaked. If it is
    cancelled after the worker thread has started, permits remain held until
    the worker thread actually completes so active calls never exceed `N`.
    """
    global_semaphore = garmin_concurrency_semaphore
    await _acquire_garmin_permits(
        class_semaphore, global_semaphore, queue_timeout=queue_timeout
    )

    released = False

    def _release_permits(fut=None):
        nonlocal released
        if fut is not None and not fut.cancelled():
            # Mark any worker exception retrieved in case the caller was
            # cancelled before awaiting, preventing asyncio warnings.
            fut.exception()
        if not released:
            released = True
            global_semaphore.release()
            class_semaphore.release()

    try:
        loop = asyncio.get_running_loop()
        ctx = contextvars.copy_context()
        worker_future = loop.run_in_executor(
            _garmin_executor, ctx.run, functools.partial(fn, *args, **kwargs)
        )
    except BaseException:
        _release_permits()
        raise

    worker_future.add_done_callback(_release_permits)
    track_active_workout_worker(worker_future)
    try:
        return await asyncio.shield(worker_future)
    finally:
        # Release synchronously if the worker already finished so callers never
        # observe a 1-tick callback delay; if cancelled mid-flight, the done
        # callback releases once the thread exits.
        if worker_future.done():
            _release_permits(worker_future)


async def safe_garmin_call(fn, *args, **kwargs):
    """Execute a blocking Garmin Connect sync/read call bounded by the sync and global semaphores."""
    return await _run_garmin_call(garmin_sync_semaphore, fn, *args, **kwargs)


async def safe_garmin_workout_call(fn, *args, **kwargs):
    """Execute a blocking Garmin Connect workout-send call bounded by the workout-send and global semaphores."""
    return await _run_garmin_call(garmin_workout_send_semaphore, fn, *args, **kwargs)


PERSONAL_API_CN_MESSAGE = (
    "The Garmin Personal API is not available for Garmin China accounts."
)


async def _data_client(request_data):
    """The client a data request reads with.

    A connection made with a Personal API key sends `personal_api_token`; one
    made by signing in sends garminconnect's `tokens`.
    """
    if request_data.personal_api_token:
        if IS_CN:
            raise HTTPException(status_code=400, detail=PERSONAL_API_CN_MESSAGE)
        return PersonalApiGarmin(request_data.personal_api_token)
    if not request_data.tokens:
        raise HTTPException(status_code=400, detail="Missing tokens.")
    garmin = Garmin(is_cn=IS_CN)
    await safe_garmin_call(garmin.login, request_data.tokens)
    return garmin


def _reraise_personal_rejection(error: Exception) -> None:
    """Let a refused Personal API token or a rate limit reach the caller.

    A per-metric handler that logs and moves on would otherwise turn a rejected
    token into an empty 200, and the server could not refresh the token and
    retry. Other failures stay per-metric.
    """
    if isinstance(error, (PersonalApiAuthError, PersonalApiRateLimitError)):
        raise error


def _is_personal_api(garmin) -> bool:
    return isinstance(garmin, PersonalApiGarmin)


def _new_tokens(garmin):
    """Tokens garminconnect refreshed while serving the request.

    A Personal API token cannot be refreshed, so there is nothing to send back.
    """
    if _is_personal_api(garmin):
        return None
    return json.loads(garmin.client.dumps())


@router.post("/auth/garmin/personal/token")
async def garmin_personal_api_token(request_data: PersonalApiTokenRequest):
    """Exchanges a Garmin Personal API key for a 24-hour bearer token."""
    if IS_CN:
        raise HTTPException(status_code=400, detail=PERSONAL_API_CN_MESSAGE)
    try:
        token = await safe_garmin_call(exchange_api_key, request_data.api_key)
        logger.info(
            f"Exchanged a Garmin Personal API key for user {request_data.user_id}."
        )
        return {"status": "success", **token}
    except GarminConnectAuthenticationError as e:
        raise HTTPException(
            status_code=401, detail=f"Garmin authentication failed: {e}"
        )
    except GarminConnectTooManyRequestsError as e:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except GarminConnectConnectionError as e:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {e}")


def _check_date_range(start_date, end_date):
    """Refuse a reversed or too long range with a 400, before any Garmin login."""
    if not start_date or not end_date:
        return  # the handler reports missing fields itself
    try:
        validate_date_range(start_date, end_date)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.post("/auth/garmin/login")
async def garmin_login(request_data: GarminLoginRequest):
    """
    Performs direct login to Garmin Connect using email and password.
    Returns JSON tokens or an MFA challenge.
    """
    try:
        garmin = Garmin(
            email=request_data.email,
            password=request_data.password,
            is_cn=IS_CN,
            return_on_mfa=True,
        )
        result1, result2 = await safe_garmin_call(garmin.login)

        if result1 == "needs_mfa":
            # result2 is the pending sign-in as plain data. It holds Garmin's
            # session cookies, so it is never logged; the main server seals it
            # before it leaves for the browser.
            logger.info(f"MFA required for user {request_data.user_id}.")
            return {"status": "needs_mfa", "client_state": result2}
        else:
            tokens = json.loads(garmin.client.dumps())
            logger.info(
                f"Successfully obtained Garmin tokens for user {request_data.user_id}."
            )
            return {"status": "success", "tokens": tokens}

    except GarminConnectAuthenticationError as e:
        logger.error(f"Garmin auth error: {e}")
        raise HTTPException(
            status_code=401, detail=f"Garmin authentication failed: {e}"
        )
    except GarminConnectTooManyRequestsError as e:
        logger.error(f"Garmin rate limit error: {e}")
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except GarminConnectConnectionError as e:
        logger.error(f"Garmin connection error: {e}")
        raise HTTPException(status_code=500, detail=f"Garmin connection error: {e}")
    except Exception as e:
        logger.error(f"Unexpected error during Garmin login: {e}")
        raise HTTPException(
            status_code=500, detail=f"An unexpected error occurred: {e}"
        )


@router.post("/auth/garmin/resume_login")
async def garmin_resume_login(request: Request):
    data = await request.json()
    client_state = data.get("client_state")
    mfa_code = data.get("mfa_code")
    user_id = data.get("user_id")

    if not isinstance(client_state, dict) or not mfa_code or not user_id:
        raise HTTPException(
            status_code=400, detail="Missing client_state, mfa_code, or user_id."
        )

    try:
        # Any instance can finish the sign-in from the state login() returned,
        # so it survives a restart and works with more than one replica.
        garmin = Garmin(is_cn=IS_CN, return_on_mfa=True)
        queue_deadline = time.monotonic() + MFA_QUEUE_WAIT_SECONDS

        def _resume_login_before_deadline():
            if time.monotonic() >= queue_deadline:
                raise _GarminQueueTimeoutError()
            return garmin.resume_login(client_state, str(mfa_code))

        await safe_garmin_call(
            _resume_login_before_deadline,
            queue_timeout=MFA_QUEUE_WAIT_SECONDS,
        )
        tokens = json.loads(garmin.client.dumps())

        logger.info(f"Successfully resumed Garmin login for user {user_id}.")
        return {"status": "success", "tokens": tokens}

    except _GarminQueueTimeoutError:
        raise HTTPException(
            status_code=503, detail="Garmin service is busy. Try again in a moment."
        )
    # A wrong code or an unusable state is the user's to fix, not a server
    # fault: a 5xx here would make the main server retry and send the same
    # code to Garmin again.
    except GarminConnectAuthenticationError as e:
        logger.error(f"Garmin MFA auth error: {e}")
        raise HTTPException(status_code=401, detail=f"Garmin MFA failed: {e}")
    except GarminConnectTooManyRequestsError as e:
        logger.error(f"Garmin MFA rate limit error: {e}")
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except Exception as e:
        logger.error(f"Unexpected error during Garmin MFA: {e}")
        raise HTTPException(
            status_code=500, detail=f"An unexpected error occurred: {e}"
        )


@router.post("/data/heart_rate_zones")
async def get_heart_rate_zones(request_data: HeartRateZonesRequest):
    """The heart rate zones configured on the person's Garmin account, per sport."""
    try:
        garmin = await _data_client(request_data)
        zones = await safe_garmin_call(garmin.get_heart_rate_zones_v2)
        return {
            "status": "success",
            "zones": zones or [],
            "new_tokens": _new_tokens(garmin),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")


@router.post("/data/push_course")
async def push_course_route(request_data: PushCourseRequest):
    """Create a course on the person's Garmin account from a Sparky route."""
    if not request_data.tokens:
        raise HTTPException(status_code=400, detail="Missing tokens.")
    try:
        garmin = Garmin(is_cn=IS_CN)
        queue_deadline = time.monotonic() + COURSE_QUEUE_WAIT_SECONDS
        # Wait for a slot no longer than the caller will, and give up before
        # starting: a send that starts after the caller has stopped waiting
        # would create a course the person was told did not happen.
        try:
            await _run_garmin_call(
                garmin_workout_send_semaphore,
                garmin.login,
                request_data.tokens,
                queue_timeout=COURSE_QUEUE_WAIT_SECONDS,
            )
            route = {
                "name": request_data.name,
                "activity": request_data.activity,
                "points": [point.model_dump() for point in request_data.points],
            }
            remaining_wait = queue_deadline - time.monotonic()
            if remaining_wait <= 0:
                raise _GarminQueueTimeoutError()

            def _push_course_before_deadline():
                if time.monotonic() >= queue_deadline:
                    raise _GarminQueueTimeoutError()
                return push_course(garmin, route)

            course_id = await _run_garmin_call(
                garmin_workout_send_semaphore,
                _push_course_before_deadline,
                queue_timeout=remaining_wait,
            )
        except _GarminQueueTimeoutError:
            raise HTTPException(
                status_code=503, detail="Garmin service is busy. Try again in a moment."
            )
        # The course exists now: never let refreshed-token handling turn the
        # answer into an error.
        try:
            new_tokens = json.loads(garmin.client.dumps())
        except Exception:
            new_tokens = None
        return {
            "status": "success",
            "course_id": course_id,
            "new_tokens": new_tokens,
        }
    except ValueError as error:
        raise HTTPException(status_code=502, detail=f"Garmin rejected the course: {error}")
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")


GEAR_PAGE_SIZE = 100
GEAR_MAX_PAGES = 20


@router.post("/data/gear")
async def get_gear(request_data: GearRequest):
    """The gear (shoes, bikes, ...) on the person's Garmin account."""
    if not request_data.tokens:
        raise HTTPException(status_code=400, detail="Missing tokens.")
    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_call(garmin.login, request_data.tokens)
        # Read every page: an account can hold more gear than one request returns.
        gear = []
        for start in range(0, GEAR_MAX_PAGES * GEAR_PAGE_SIZE, GEAR_PAGE_SIZE):
            page = await safe_garmin_call(garmin.get_gear_list, start, GEAR_PAGE_SIZE)
            gear.extend(page or [])
            if not page or len(page) < GEAR_PAGE_SIZE:
                break
        else:
            # Every page up to the cap was full: fail only if a record exists
            # beyond it, so an account with exactly the cap is read in full.
            beyond = await safe_garmin_call(
                garmin.get_gear_list, GEAR_MAX_PAGES * GEAR_PAGE_SIZE, 1
            )
            if beyond:
                raise HTTPException(
                    status_code=502,
                    detail=f"Garmin gear list exceeds {GEAR_MAX_PAGES * GEAR_PAGE_SIZE} items.",
                )
        return {
            "status": "success",
            "gear": gear,
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    except HTTPException:
        raise
    except Exception as error:
        # Anything else (an unexpected answer from Garmin's gear service) is
        # logged with its trace and reported with its cause, not as a bare 500.
        logger.exception("Reading Garmin gear failed")
        raise HTTPException(
            status_code=502,
            detail=f"Garmin gear read failed: {type(error).__name__}: {error}",
        )


MAX_WEIGH_INS = 14


@router.post("/data/push_weight")
async def push_weight(request_data: PushWeightRequest):
    """Send weigh-ins to the person's Garmin account, skipping ones it already has."""
    if not request_data.tokens:
        raise HTTPException(status_code=400, detail="Missing tokens.")
    if len(request_data.entries) > MAX_WEIGH_INS:
        raise HTTPException(status_code=400, detail=f"At most {MAX_WEIGH_INS} weigh-ins per request.")
    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_call(garmin.login, request_data.tokens)
        results = []
        for entry in request_data.entries:
            outcome = await safe_garmin_call(push_weigh_in, garmin, entry.model_dump())
            results.append({"date": entry.date, "status": outcome})
        return {
            "status": "success",
            "results": results,
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except ValueError as error:
        raise HTTPException(status_code=502, detail=f"Garmin rejected the weigh-in: {error}")
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")


MAX_WATER_DAYS = 14


@router.post("/data/push_water")
async def push_water(request_data: PushWaterRequest):
    """Add each day's change in water to the person's Garmin hydration total.

    Garmin adds every log to the day, so a day must never be sent twice. The
    days are sent one by one and the answer lists only the days Garmin took:
    the first one that fails stops the rest, and its error is returned beside
    them, so the server records exactly what Garmin now holds."""
    if not request_data.tokens:
        raise HTTPException(status_code=400, detail="Missing tokens.")
    if len(request_data.entries) > MAX_WATER_DAYS:
        raise HTTPException(status_code=400, detail=f"At most {MAX_WATER_DAYS} days per request.")
    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_call(garmin.login, request_data.tokens)
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    results = []
    error_text = None
    for entry in request_data.entries:
        try:
            outcome = await safe_garmin_call(push_water_change, garmin, entry.model_dump())
        except PartialWaterPush as error:
            # Part of a split change was taken: report that part so the
            # server records it, then stop like any other failure.
            logger.warning(f"Garmin took only part of the water for {entry.date}")
            error_text = f"Garmin refused part of the water for {entry.date}: {error}"
            results.append({"date": entry.date, "status": "partial", "change_ml": error.accepted_ml})
            break
        except Exception as error:  # noqa: BLE001 - reported to the server, not raised
            logger.warning(f"Garmin refused the water for {entry.date}: {type(error).__name__}")
            error_text = f"Garmin refused the water for {entry.date}: {error}"
            break
        results.append({"date": entry.date, "status": outcome, "change_ml": entry.change_ml})
    return {
        "status": "success" if error_text is None else "partial",
        "results": results,
        "error": error_text,
        "new_tokens": json.loads(garmin.client.dumps()),
    }


@router.post("/data/health_and_wellness")
async def get_health_and_wellness(request_data: HealthAndWellnessRequest):
    """
    Retrieves a wide range of health, wellness, and achievement metrics from Garmin.
    """
    user_id = request_data.user_id
    start_date = request_data.start_date
    end_date = request_data.end_date

    _check_date_range(start_date, end_date)

    # syncGarminData splits a request into seven-day chunks, so a single
    # fixed filename would keep only the last chunk on capture and replay
    # that one chunk for every iteration. Key the bundle by its range.
    filename = mock_filename("health_and_wellness_data", start_date, end_date)

    data_source = (request_data.data_source or GARMIN_DATA_SOURCE).lower()
    save_mock_data = (
        request_data.save_mock_data
        if request_data.save_mock_data is not None
        else SAVE_MOCK_DATA
    )

    if data_source == "local":
        local_data = _load_from_local_file(filename)
        if local_data:
            logger.info(
                f"Returning local health and wellness data for user {user_id} from {start_date} to {end_date}."
            )
            return local_data
        else:
            raise HTTPException(
                status_code=404,
                detail=f"Local data not found for {start_date} to {end_date}. Run a sync with 'Save provider responses locally' enabled first to capture it.",
            )

    try:
        metric_types_to_fetch = (
            request_data.metric_types
            if request_data.metric_types
            else ALL_HEALTH_METRICS
        )

        if not user_id or not start_date or not end_date:
            raise HTTPException(
                status_code=400,
                detail="Missing user_id, tokens, start_date, or end_date.",
            )

        garmin = await _data_client(request_data)
        if _is_personal_api(garmin):
            # Ask the Personal API only for what it serves; the rest would fail
            # once per day of the range.
            metric_types_to_fetch = [
                metric
                for metric in metric_types_to_fetch
                if metric in PERSONAL_API_HEALTH_METRICS
            ]

        # Initialize health_data as a dictionary where each key is a metric type and the value is a list of daily entries
        health_data = {metric: [] for metric in ALL_HEALTH_METRICS}
        dates_to_fetch = get_dates_in_range(start_date, end_date)

        # Fetch metrics that are not date-dependent once
        if "lactate_threshold" in metric_types_to_fetch:
            try:
                lactate_threshold_data = await safe_garmin_call(
                    garmin.get_lactate_threshold
                )
                if lactate_threshold_data:
                    # Associate with the start_date for consistency, or handle as a single entry
                    health_data["lactate_threshold"].append(
                        {
                            "date": start_date,
                            "lactate_threshold_hr": lactate_threshold_data.get(
                                "speed_and_heart_rate", {}
                            ).get("heartRate"),
                        }
                    )
            except Exception as e:
                _reraise_personal_rejection(e)
                logger.warning(f"Could not retrieve lactate threshold data: {e}")

        if "race_predictions" in metric_types_to_fetch:
            try:
                # The no-argument call returns the latest estimate, so it is dated
                # by when it was observed, never by the requested range.
                race_entry = project_race_predictions(
                    await safe_garmin_call(garmin.get_race_predictions),
                    datetime.now(timezone.utc).date().isoformat(),
                )
                if race_entry:
                    health_data["race_predictions"].append(race_entry)
            except Exception as e:
                _reraise_personal_rejection(e)
                logger.warning(f"Could not retrieve race predictions data: {e}")

        if "pregnancy_summary" in metric_types_to_fetch:
            try:
                pregnancy_summary_data = await safe_garmin_call(
                    garmin.get_pregnancy_summary
                )
                if pregnancy_summary_data:
                    # Associate with the start_date for consistency
                    health_data["pregnancy_summary"].append(
                        {"date": start_date, "data": pregnancy_summary_data}
                    )
            except Exception as e:
                _reraise_personal_rejection(e)
                logger.warning(f"Could not retrieve pregnancy summary data: {e}")

        for current_date in dates_to_fetch:
            logger.info(f"[GARMIN_SYNC] Fetching data for date: {current_date}")

            # Daily Summary (steps, distance, activity time, calories, body battery)
            if any(
                metric in metric_types_to_fetch
                for metric in [
                    "steps",
                    "total_distance",
                    "highly_active_seconds",
                    "active_seconds",
                    "sedentary_seconds",
                    "active_calories",
                    "bmr_calories",
                    "total_calories",
                    "body_battery",
                    "daily_summary",
                ]
            ):
                steps_value = None
                summary_data = None
                summary_captured_at = None
                try:

                    def _fetch_user_summary(target_date: str):
                        # Fallback stamp, taken right before the fetch starts
                        # (after waiting for a slot). When Garmin says how far
                        # its totals run (the watch's last upload), that wins below.
                        return (
                            datetime.now(timezone.utc),
                            garmin.get_user_summary(target_date),
                        )

                    summary_captured_at, summary_data = await safe_garmin_call(
                        _fetch_user_summary, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_user_summary({current_date}) RAW RESPONSE KEYS: {list(summary_data.keys()) if summary_data else None}"
                    )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve daily summary for {current_date}: {e}"
                    )

                if summary_data:
                    summary_captured_at = totals_captured_at(
                        summary_data, summary_captured_at
                    )
                    if "steps" in metric_types_to_fetch:
                        steps_value = summary_data.get("totalSteps")
                        if steps_value is None:
                            steps_value = summary_data.get("steps")
                        if steps_value is None:
                            steps_value = summary_data.get("dailySteps")
                        if steps_value is None:
                            steps_value = summary_data.get("stepCount")
                        if steps_value is None:
                            steps_value = summary_data.get("total_steps")
                        if steps_value is None:
                            steps_value = summary_data.get("step_count")
                    if "total_distance" in metric_types_to_fetch:
                        distance = (
                            summary_data.get("totalDistance")
                            or summary_data.get("totalDistanceMeters")
                            or summary_data.get("distance")
                        )
                        health_data["total_distance"].append(
                            {
                                "date": current_date,
                                "value": safe_convert(distance, meters_to_km),
                            }
                        )
                    if "highly_active_seconds" in metric_types_to_fetch:
                        health_data["highly_active_seconds"].append(
                            {
                                "date": current_date,
                                "value": safe_convert(
                                    summary_data.get("highlyActiveSeconds"),
                                    seconds_to_minutes,
                                ),
                            }
                        )
                    if "active_seconds" in metric_types_to_fetch:
                        health_data["active_seconds"].append(
                            {
                                "date": current_date,
                                "value": safe_convert(
                                    summary_data.get("activeSeconds"),
                                    seconds_to_minutes,
                                ),
                            }
                        )
                    if "sedentary_seconds" in metric_types_to_fetch:
                        health_data["sedentary_seconds"].append(
                            {
                                "date": current_date,
                                "value": safe_convert(
                                    summary_data.get("sedentarySeconds"),
                                    seconds_to_minutes,
                                ),
                            }
                        )
                    calorie_metrics = project_daily_calorie_metrics(
                        summary_data,
                        current_date,
                        set(metric_types_to_fetch),
                    )
                    for metric, records in calorie_metrics.items():
                        health_data[metric].extend(records)
                    # Body Battery from user_summary (preferred source)
                    if "body_battery" in metric_types_to_fetch:
                        bb_highest = summary_data.get("bodyBatteryHighestValue")
                        bb_lowest = summary_data.get("bodyBatteryLowestValue")
                        bb_at_wake = summary_data.get("bodyBatteryAtWakeTime")
                        bb_charged = summary_data.get("bodyBatteryChargedValue")
                        bb_drained = summary_data.get("bodyBatteryDrainedValue")
                        bb_current = summary_data.get("bodyBatteryMostRecentValue")
                        if any(
                            [
                                bb_highest,
                                bb_lowest,
                                bb_at_wake,
                                bb_charged,
                                bb_drained,
                            ]
                        ):
                            logger.info(
                                f"[GARMIN_SYNC] Body battery read from user_summary"
                            )
                            health_data["body_battery"].append(
                                {
                                    "date": current_date,
                                    "body_battery_highest": bb_highest,
                                    "body_battery_lowest": bb_lowest,
                                    "body_battery_at_wake": bb_at_wake,
                                    "body_battery_charged": bb_charged,
                                    "body_battery_drained": bb_drained,
                                    "body_battery_current": bb_current,
                                }
                            )

                    # Daily summary scalars (calories, resting HR, stress) — sourced
                    # from the same get_user_summary() call as steps/body battery
                    # above, since Garmin returns them together. Field names here
                    # match what garminHealthProcessor.ts (Node) reads from
                    # healthData.daily_summary.
                    if "daily_summary" in metric_types_to_fetch:
                        total_kcal = summary_data.get("totalKilocalories")
                        active_kcal = summary_data.get("activeKilocalories")
                        bmr_kcal = summary_data.get("bmrKilocalories")
                        resting_hr = summary_data.get("restingHeartRate")
                        avg_stress = summary_data.get("averageStressLevel")
                        max_stress = summary_data.get("maxStressLevel")
                        step_goal = extract_step_goal(summary_data)
                        if any(
                            v is not None
                            for v in [
                                total_kcal,
                                active_kcal,
                                bmr_kcal,
                                resting_hr,
                                avg_stress,
                                max_stress,
                                step_goal,
                            ]
                        ):
                            health_data["daily_summary"].append(
                                {
                                    "date": current_date,
                                    "total_calories": total_kcal,
                                    "active_calories": active_kcal,
                                    "bmr_calories": bmr_kcal,
                                    "captured_at": summary_captured_at.isoformat(
                                        timespec="milliseconds"
                                    ),
                                    "resting_heart_rate": resting_hr,
                                    "avg_stress_level": avg_stress,
                                    "max_stress_level": max_stress,
                                    "step_goal": step_goal,
                                }
                            )

                # Fallback: if summary failed/omitted steps, use the daily steps endpoint.
                if "steps" in metric_types_to_fetch and steps_value is None:
                    try:
                        daily_steps = await safe_garmin_call(
                            garmin.get_daily_steps, current_date, current_date
                        )
                        logger.info(
                            f"[GARMIN_SYNC] get_daily_steps({current_date}, {current_date}) RAW RESPONSE received: {bool(daily_steps)}"
                        )
                        if isinstance(daily_steps, list):
                            for day_entry in daily_steps:
                                if not isinstance(day_entry, dict):
                                    continue
                                day_date = (
                                    day_entry.get("date")
                                    or day_entry.get("calendarDate")
                                    or day_entry.get("startDate")
                                )
                                if day_date and str(day_date)[:10] != current_date:
                                    continue

                                for source in (day_entry, day_entry.get("values", {})):
                                    if not isinstance(source, dict):
                                        continue
                                    for key in (
                                        "totalSteps",
                                        "steps",
                                        "dailySteps",
                                        "stepCount",
                                        "total_steps",
                                        "step_count",
                                    ):
                                        value = source.get(key)
                                        if value is not None:
                                            steps_value = value
                                            break
                                    if steps_value is not None:
                                        break
                                if steps_value is not None:
                                    break
                    except Exception as e:
                        _reraise_personal_rejection(e)
                        logger.warning(
                            f"Could not retrieve steps via get_daily_steps for {current_date}: {e}"
                        )

                if "steps" in metric_types_to_fetch and steps_value is not None:
                    health_data["steps"].append(
                        {
                            "date": current_date,
                            "value": steps_value,
                        }
                    )

            # Hydration
            if "hydration" in metric_types_to_fetch:
                try:
                    hydration_data = await safe_garmin_call(
                        garmin.get_hydration_data, current_date
                    )
                    if (
                        hydration_data
                        and hydration_data.get("valueInML") is not None
                        and hydration_data.get("valueInML") > 0
                    ):
                        health_data["hydration"].append(
                            {
                                "date": current_date,
                                "hydration": hydration_data["valueInML"],
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve hydration data for {current_date}: {e}"
                    )

            # Floors
            if "floors" in metric_types_to_fetch:
                try:
                    floors_data = await safe_garmin_call(
                        garmin.get_floors, current_date
                    )
                    if floors_data:
                        ascended = None
                        descended = None

                        # First try direct totals
                        ascended = floors_data.get(
                            "totalFloorsAscended"
                        ) or floors_data.get("floorsAscended")
                        descended = floors_data.get(
                            "totalFloorsDescended"
                        ) or floors_data.get("floorsDescended")

                        # If not found, sum from floorValuesArray (intraday data)
                        # Format: [startTime, endTime, floorsAscended, floorsDescended]
                        if ascended is None and floors_data.get("floorValuesArray"):
                            floor_values = floors_data.get("floorValuesArray", [])
                            ascended = sum(
                                entry[2]
                                for entry in floor_values
                                if len(entry) > 2 and entry[2] is not None
                            )
                            descended = sum(
                                entry[3]
                                for entry in floor_values
                                if len(entry) > 3 and entry[3] is not None
                            )
                            logger.info(
                                f"[GARMIN_SYNC] Floors summed from floorValuesArray"
                            )

                        if ascended is not None or descended is not None:
                            health_data["floors"].append(
                                {
                                    "date": current_date,
                                    "floors_ascended": ascended,
                                    "floors_descended": descended,
                                }
                            )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve floors data for {current_date}: {e}"
                    )

            # Fitness Age
            if "fitness_age" in metric_types_to_fetch:
                try:
                    fitness_age_data = await safe_garmin_call(
                        garmin.get_fitnessage_data, current_date
                    )
                    if fitness_age_data:
                        health_data["fitness_age"].append(
                            {
                                "date": current_date,
                                "fitness_age": fitness_age_data.get("fitnessAge"),
                                "chronological_age": fitness_age_data.get(
                                    "chronologicalAge"
                                ),
                                "achievable_fitness_age": fitness_age_data.get(
                                    "achievableFitnessAge"
                                ),
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve fitness age data for {current_date}: {e}"
                    )

            # Heart Rates
            if "heart_rates" in metric_types_to_fetch:
                try:
                    data = {"date": current_date, "HeartRate": []}  # Initialize as dict
                    hr_response = await safe_garmin_call(
                        garmin.get_heart_rates, current_date
                    )
                    hr_list = hr_response.get("heartRateValues") or []
                    for entry in hr_list:
                        if entry[1]:
                            data["HeartRate"].append(
                                {
                                    "time": datetime.fromtimestamp(
                                        entry[0] / 1000, tz=timezone.utc
                                    ).isoformat(),
                                    "data": entry[1],
                                }
                            )
                    health_data["heart_rates"].append(data)
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve heart rate data for {current_date}: {e}"
                    )

            # Intraday steps (15-minute blocks), for Strain's brisk walking credit
            if request_data.include_intraday_steps and (
                "steps_intraday" in metric_types_to_fetch
            ):
                try:
                    steps_day = project_intraday_steps(
                        await safe_garmin_call(garmin.get_steps_data, current_date),
                        current_date,
                    )
                    if steps_day:
                        health_data["steps_intraday"].append(steps_day)
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve intraday steps for {current_date}: {e}"
                    )

            # Sleep
            if "sleep" in metric_types_to_fetch:
                try:
                    sleep_rows_before = len(health_data["sleep"])
                    sleep_data_raw = await safe_garmin_call(
                        garmin.get_sleep_data, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_sleep_data({current_date}) dailySleepDTO keys: {list(sleep_data_raw.get('dailySleepDTO', {}).keys()) if sleep_data_raw else None}"
                    )
                    if sleep_data_raw:
                        sleep_summary = sleep_data_raw.get("dailySleepDTO", {})

                        bedtime_dt = None
                        wake_time_dt = None
                        record_utc_offset_minutes = None

                        # Prioritize sleep_summary's sleepStartTimestampGMT and sleepEndTimestampGMT
                        if sleep_summary.get(
                            "sleepStartTimestampGMT"
                        ) and sleep_summary.get("sleepEndTimestampGMT"):
                            bedtime_dt = datetime.fromtimestamp(
                                sleep_summary["sleepStartTimestampGMT"] / 1000,
                                tz=timezone.utc,
                            )
                            wake_time_dt = datetime.fromtimestamp(
                                sleep_summary["sleepEndTimestampGMT"] / 1000,
                                tz=timezone.utc,
                            )
                            # The Local/GMT timestamp pair encodes the watch's
                            # UTC offset at recording time; the server uses it
                            # to display bed/wake in the recording zone.
                            start_local = sleep_summary.get(
                                "sleepStartTimestampLocal"
                            )
                            start_gmt = sleep_summary.get("sleepStartTimestampGMT")
                            if isinstance(start_local, (int, float)) and isinstance(
                                start_gmt, (int, float)
                            ):
                                offset_min = round((start_local - start_gmt) / 60000)
                                # Real-world offsets top out at +/-14:00; a
                                # pair outside that range is corrupt data.
                                if -840 <= offset_min <= 840:
                                    record_utc_offset_minutes = offset_min
                        else:
                            # Fallback to SleepStageLevel timestamps if summary timestamps are missing
                            stage_events_raw = sleep_data_raw.get("sleepLevels", [])
                            if stage_events_raw:
                                # Sort by startGMT to ensure correct order
                                sorted_stages = sorted(
                                    stage_events_raw,
                                    key=lambda x: datetime.strptime(
                                        x["startGMT"], "%Y-%m-%dT%H:%M:%S.%f"
                                    ),
                                )
                                if sorted_stages:
                                    bedtime_dt = datetime.strptime(
                                        sorted_stages[0]["startGMT"],
                                        "%Y-%m-%dT%H:%M:%S.%f",
                                    ).replace(tzinfo=timezone.utc)
                                    wake_time_dt = datetime.strptime(
                                        sorted_stages[-1]["endGMT"],
                                        "%Y-%m-%dT%H:%M:%S.%f",
                                    ).replace(tzinfo=timezone.utc)

                        # If we still don't have valid bedtime/wake_time, skip this sleep entry (but continue with other metrics)
                        if not bedtime_dt or not wake_time_dt:
                            logger.warning(
                                f"Skipping sleep entry for {current_date} due to missing or invalid bedtime/wake_time."
                            )
                        else:
                            # Ensure duration_in_seconds is not None before using it
                            duration_in_seconds = sleep_summary.get("sleepTimeSeconds")
                            if duration_in_seconds is None:
                                duration_in_seconds = int(
                                    (wake_time_dt - bedtime_dt).total_seconds()
                                )
                                logger.warning(
                                    f"sleepTimeSeconds is None for {current_date}. Calculated duration: {duration_in_seconds} seconds."
                                )

                            # Get sleep stage durations from dailySleepDTO first (preferred)
                            deep_sleep = sleep_summary.get("deepSleepSeconds") or 0
                            light_sleep = sleep_summary.get("lightSleepSeconds") or 0
                            rem_sleep = sleep_summary.get("remSleepSeconds") or 0
                            awake_sleep = (
                                sleep_summary.get("awakeSleepSeconds")
                                or sleep_summary.get("awakeDuringSleepSeconds")
                                or 0
                            )
                            logger.info(
                                f"[GARMIN_SYNC] Sleep stages read from dailySleepDTO"
                            )

                            sleep_entry_data = {
                                "entry_date": current_date,  # This is the date the sleep record is associated with
                                "bedtime": bedtime_dt.isoformat(),
                                "wake_time": wake_time_dt.isoformat(),
                                "duration_in_seconds": duration_in_seconds,
                                "time_asleep_in_seconds": None,  # Will be calculated from stage_events
                                "source": "garmin",
                                "sleep_score": (
                                    (sleep_summary.get("sleepScores") or {}).get(
                                        "overall"
                                    )
                                    or {}
                                ).get("value"),
                                # Sleep stage durations from dailySleepDTO (snake_case for database)
                                "deep_sleep_seconds": deep_sleep,
                                "light_sleep_seconds": light_sleep,
                                "rem_sleep_seconds": rem_sleep,
                                "awake_sleep_seconds": awake_sleep,
                                # SpO2 data (snake_case for database)
                                "average_spo2_value": sleep_summary.get(
                                    "averageSpO2Value"
                                ),
                                "lowest_spo2_value": sleep_summary.get(
                                    "lowestSpO2Value"
                                ),
                                "highest_spo2_value": sleep_summary.get(
                                    "highestSpO2Value"
                                ),
                                # Respiration data (snake_case for database)
                                "average_respiration_value": sleep_summary.get(
                                    "averageRespirationValue"
                                ),
                                "lowest_respiration_value": sleep_summary.get(
                                    "lowestRespirationValue"
                                ),
                                "highest_respiration_value": sleep_summary.get(
                                    "highestRespirationValue"
                                ),
                                # Other sleep metrics (snake_case for database)
                                "awake_count": sleep_summary.get("awakeCount"),
                                "avg_sleep_stress": sleep_summary.get("avgSleepStress"),
                                "restless_moments_count": sleep_data_raw.get(
                                    "restlessMomentsCount"
                                ),
                                "avg_overnight_hrv": sleep_data_raw.get(
                                    "avgOvernightHrv"
                                ),
                                "body_battery_change": sleep_data_raw.get(
                                    "bodyBatteryChange"
                                ),
                                "resting_heart_rate": sleep_data_raw.get(
                                    "restingHeartRate"
                                ),
                                "stage_events": [],  # This will be populated below
                            }
                            # Score breakdown, sleep need, naps, breathing,
                            # skin temperature and the overnight series.
                            garmin_details = extract_sleep_details(sleep_data_raw)
                            if garmin_details:
                                sleep_entry_data["device_details"] = garmin_details[
                                    "details"
                                ]
                                sleep_entry_data["overnight_series"] = garmin_details[
                                    "series"
                                ]
                            logger.info(
                                f"[GARMIN_SYNC] sleep {current_date} top-level keys: {sorted(sleep_data_raw.keys())}"
                            )
                            if record_utc_offset_minutes is not None:
                                sleep_entry_data["record_utc_offset_minutes"] = (
                                    record_utc_offset_minutes
                                )

                            # Process Sleep Levels (Stages) - only sum if dailySleepDTO didn't have the values
                            sleep_levels_intraday = sleep_data_raw.get("sleepLevels")
                            needs_stage_sum = (
                                deep_sleep == 0 and light_sleep == 0 and rem_sleep == 0
                            )

                            if sleep_levels_intraday:
                                for entry in sleep_levels_intraday:
                                    if (
                                        entry.get("activityLevel") is not None
                                    ):  # Include 0 for Deepsleep but not None
                                        start_time_dt = datetime.strptime(
                                            entry["startGMT"], "%Y-%m-%dT%H:%M:%S.%f"
                                        ).replace(tzinfo=timezone.utc)
                                        end_time_dt = datetime.strptime(
                                            entry["endGMT"], "%Y-%m-%dT%H:%M:%S.%f"
                                        ).replace(tzinfo=timezone.utc)
                                        duration_in_seconds_stage = int(
                                            (
                                                end_time_dt - start_time_dt
                                            ).total_seconds()
                                        )

                                        # Garmin activityLevel: 0=deep, 1=light, 2=rem, 3+=awake
                                        stage_type_map = {
                                            0: "deep",
                                            1: "light",
                                            2: "rem",
                                            3: "awake",
                                        }
                                        stage_type = stage_type_map.get(
                                            entry["activityLevel"], "unknown"
                                        )

                                        sleep_entry_data["stage_events"].append(
                                            {
                                                "stage_type": stage_type,
                                                "start_time": start_time_dt.isoformat(),
                                                "end_time": end_time_dt.isoformat(),
                                                "duration_in_seconds": duration_in_seconds_stage,
                                            }
                                        )

                                        # Only sum from sleepLevels if dailySleepDTO didn't have values
                                        if needs_stage_sum:
                                            if stage_type == "deep":
                                                sleep_entry_data[
                                                    "deep_sleep_seconds"
                                                ] += duration_in_seconds_stage
                                            elif stage_type == "light":
                                                sleep_entry_data[
                                                    "light_sleep_seconds"
                                                ] += duration_in_seconds_stage
                                            elif stage_type == "rem":
                                                sleep_entry_data[
                                                    "rem_sleep_seconds"
                                                ] += duration_in_seconds_stage
                                            elif stage_type == "awake":
                                                sleep_entry_data[
                                                    "awake_sleep_seconds"
                                                ] += duration_in_seconds_stage

                            # Calculate total time_asleep_in_seconds
                            sleep_entry_data["time_asleep_in_seconds"] = (
                                sleep_entry_data["deep_sleep_seconds"]
                                + sleep_entry_data["light_sleep_seconds"]
                                + sleep_entry_data["rem_sleep_seconds"]
                            )

                            # Only add to health_data if it's a valid sleep entry with at least basic info
                            if (
                                sleep_entry_data["duration_in_seconds"] is not None
                                and sleep_entry_data["duration_in_seconds"] > 0
                            ):
                                health_data["sleep"].append(sleep_entry_data)
                            else:
                                logger.warning(
                                    f"Skipping sleep entry for {current_date} due to invalid duration_in_seconds or missing sleep data."
                                )

                    # Naps are their own sessions. Asked only once the day's
                    # night was stored, since the server clears a returned
                    # day's Garmin sleep before storing it: a nap alone must
                    # not stand for a day whose night failed to load. A
                    # summary that says there was no nap saves the call.
                    # The Personal API has no naps endpoint.
                    nap_seconds = (
                        (sleep_data_raw or {}).get("dailySleepDTO") or {}
                    ).get("napTimeSeconds")
                    night_loaded = len(health_data["sleep"]) > sleep_rows_before
                    if (
                        night_loaded
                        and not _is_personal_api(garmin)
                        and (nap_seconds is None or nap_seconds > 0)
                    ):
                        try:
                            health_data["sleep"].extend(
                                project_naps(
                                    await safe_garmin_call(
                                        garmin.get_naps, current_date
                                    ),
                                    current_date,
                                )
                            )
                        except Exception as e:
                            _reraise_personal_rejection(e)
                            logger.warning(
                                f"Could not retrieve naps for {current_date}: {e}"
                            )

                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve sleep data for {current_date}: {e}"
                    )

            # Stress
            if "stress" in metric_types_to_fetch:
                try:
                    stress_data_entry = {
                        "date": current_date,
                        "stressLevel": [],
                        "BodyBatteryLevel": [],
                    }

                    # Fetch stress data once and extract both arrays
                    stress_response = await safe_garmin_call(
                        garmin.get_stress_data, current_date
                    )
                    stress_list = stress_response.get("stressValuesArray") or []
                    bb_list = stress_response.get("bodyBatteryValuesArray") or []

                    valid_stress_values = []
                    for entry in stress_list:
                        # Only include valid stress data points (0-100)
                        if entry[1] is not None and entry[1] >= 0:
                            stress_data_entry["stressLevel"].append(
                                {
                                    "time": datetime.fromtimestamp(
                                        entry[0] / 1000, tz=timezone.utc
                                    ).isoformat(),
                                    "stress_level": entry[1],
                                }
                            )
                            valid_stress_values.append(entry[1])

                    for entry in bb_list:
                        if (
                            entry[2] is not None and entry[2] >= 0
                        ):  # Assuming BodyBatteryLevel is also non-negative
                            stress_data_entry["BodyBatteryLevel"].append(
                                {
                                    "time": datetime.fromtimestamp(
                                        entry[0] / 1000, tz=timezone.utc
                                    ).isoformat(),
                                    "stress_level": entry[2],
                                }
                            )

                    # Calculate average stress and map to mood
                    average_stress = None
                    derived_mood_value = None
                    derived_mood_notes = None

                    if valid_stress_values:
                        average_stress = sum(valid_stress_values) / len(
                            valid_stress_values
                        )
                        derived_mood_value, derived_mood_category = (
                            map_garmin_stress_to_mood(average_stress)
                        )
                        if derived_mood_value is not None:
                            derived_mood_notes = f"Derived from Garmin Stress: Average {average_stress:.0f} ({derived_mood_category})"

                    # Add derived mood and raw stress data to the stress entry
                    stress_data_entry["raw_stress_data"] = stress_data_entry[
                        "stressLevel"
                    ]  # Store raw stressLevel as list of dicts directly
                    stress_data_entry["derived_mood_value"] = derived_mood_value
                    stress_data_entry["derived_mood_notes"] = derived_mood_notes
                    # The actual 0-100 stress percentage (not the inverted mood-scale
                    # derived_mood_value above, which is a different feature and must
                    # not be read as a stress level).
                    stress_data_entry["average_stress_level"] = (
                        round(average_stress) if average_stress is not None else None
                    )

                    # Only append stress_data_entry if there's valid raw stress data or derived mood data
                    if (
                        stress_data_entry["stressLevel"]
                        or stress_data_entry["derived_mood_value"] is not None
                    ):
                        health_data["stress"].append(stress_data_entry)
                    else:
                        logger.info(
                            f"No valid stress data or derived mood for {current_date}, skipping entry."
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve stress data for {current_date}: {e}"
                    )

            # Respiration
            if "respiration" in metric_types_to_fetch:
                try:
                    respiration_data = await safe_garmin_call(
                        garmin.get_respiration_data, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_respiration_data({current_date}) RAW RESPONSE received: {bool(respiration_data)}"
                    )
                    if respiration_data:
                        # Try to get both sleep and awake respiration values
                        sleep_resp = respiration_data.get("avgSleepRespirationValue")
                        awake_resp = respiration_data.get("avgWakingRespirationValue")
                        avg_resp = respiration_data.get("avgRespiration")

                        logger.info(
                            f"[GARMIN_SYNC] Respiration values read"
                        )

                        if sleep_resp or awake_resp or avg_resp:
                            # Each key is stored as its own sample (contexts
                            # sleep/awake/daily_average). No cross-key
                            # fallback: substituting the sleep value for a
                            # missing daily average would store the same
                            # reading twice under two contexts.
                            health_data["respiration"].append(
                                {
                                    "date": current_date,
                                    "sleep_respiration_avg": sleep_resp,
                                    "awake_respiration_avg": awake_resp,
                                    "average_respiration_rate": avg_resp,
                                }
                            )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve respiration data for {current_date}: {e}"
                    )

            # SpO2
            if "spo2" in metric_types_to_fetch:
                try:
                    spo2_data = await safe_garmin_call(
                        garmin.get_spo2_data, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_spo2_data({current_date}) RAW RESPONSE received: {bool(spo2_data)}"
                    )
                    avg_spo2 = None

                    if spo2_data:
                        # Try multiple possible field names for SpO2 average
                        avg_spo2 = (
                            spo2_data.get("avgSpO2")
                            or spo2_data.get("averageSpO2")
                            or spo2_data.get("average")
                            or spo2_data.get("latestSpO2Value")
                        )

                        # Check if data is in nested structure
                        if not avg_spo2 and spo2_data.get("dailySpO2Values"):
                            daily_values = spo2_data.get("dailySpO2Values", [])
                            if daily_values:
                                # Get average from daily values
                                spo2_readings = [
                                    v.get("spO2") or v.get("value")
                                    for v in daily_values
                                    if v.get("spO2") or v.get("value")
                                ]
                                if spo2_readings:
                                    avg_spo2 = sum(spo2_readings) / len(spo2_readings)
                                    logger.info(
                                        f"[GARMIN_SYNC] SpO2 calculated from dailySpO2Values"
                                    )

                        # Check for allDaySpO2 structure
                        if not avg_spo2 and spo2_data.get("allDaySpO2"):
                            all_day = spo2_data.get("allDaySpO2", {})
                            avg_spo2 = (
                                all_day.get("averageValue")
                                or all_day.get("avg")
                                or all_day.get("avgSpO2")
                            )
                            if avg_spo2:
                                logger.info(
                                    f"[GARMIN_SYNC] SpO2 read from allDaySpO2"
                                )

                    # Fallback: Try to get SpO2 from sleep data (already fetched)
                    if not avg_spo2 and health_data.get("sleep"):
                        for sleep_entry in health_data["sleep"]:
                            if sleep_entry.get(
                                "entry_date"
                            ) == current_date and sleep_entry.get("average_spo2_value"):
                                avg_spo2 = sleep_entry.get("average_spo2_value")
                                logger.info(
                                    f"[GARMIN_SYNC] SpO2 read from sleep data fallback"
                                )
                                break

                    if avg_spo2:
                        health_data["spo2"].append(
                            {"date": current_date, "average_spo2": avg_spo2}
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve SPO2 data for {current_date}: {e}"
                    )

            # Intensity Minutes
            if "intensity_minutes" in metric_types_to_fetch:
                try:
                    intensity_minutes_data = await safe_garmin_call(
                        garmin.get_intensity_minutes_data, current_date
                    )
                    if intensity_minutes_data:
                        health_data["intensity_minutes"].append(
                            {
                                "date": current_date,
                                "total_intensity_minutes": intensity_minutes_data.get(
                                    "total"
                                ),
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve intensity minutes data for {current_date}: {e}"
                    )

            # Training Readiness
            if "training_readiness" in metric_types_to_fetch:
                try:
                    training_readiness_data = await safe_garmin_call(
                        garmin.get_training_readiness, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_training_readiness({current_date}) RAW RESPONSE received: {bool(training_readiness_data)}"
                    )
                    if training_readiness_data:
                        # API returns a list, not a dict
                        if (
                            isinstance(training_readiness_data, list)
                            and len(training_readiness_data) > 0
                        ):
                            first_item = training_readiness_data[0]
                            score = (
                                first_item.get("score")
                                or first_item.get("trainingReadinessScore")
                                or first_item.get("value")
                            )
                            if score:
                                health_data["training_readiness"].append(
                                    {
                                        "date": current_date,
                                        "training_readiness_score": score,
                                    }
                                )
                        elif isinstance(training_readiness_data, dict):
                            score = training_readiness_data.get(
                                "score"
                            ) or training_readiness_data.get("trainingReadinessScore")
                            if score:
                                health_data["training_readiness"].append(
                                    {
                                        "date": current_date,
                                        "training_readiness_score": score,
                                    }
                                )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve training readiness data for {current_date}: {e}"
                    )

            # Training Status
            if "training_status" in metric_types_to_fetch:
                try:
                    training_status_data = await safe_garmin_call(
                        garmin.get_training_status, current_date
                    )
                    if training_status_data:
                        health_data["training_status"].append(
                            {
                                "date": current_date,
                                "training_status": training_status_data.get("status"),
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve training status data for {current_date}: {e}"
                    )

            # Max Metrics (VO2 Max)
            if "max_metrics" in metric_types_to_fetch:
                try:
                    max_metrics_data = await safe_garmin_call(
                        garmin.get_max_metrics, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_max_metrics({current_date}) RAW RESPONSE received: {bool(max_metrics_data)}"
                    )
                    vo2_max_value = None

                    # Try to extract VO2 Max from REST response
                    if max_metrics_data:
                        if (
                            isinstance(max_metrics_data, list)
                            and len(max_metrics_data) > 0
                        ):
                            # If it's a list, get first item
                            first_item = max_metrics_data[0]
                            vo2_max_value = (
                                first_item.get("vo2Max")
                                or first_item.get("vo2MaxValue")
                                or first_item.get("generic", {}).get(
                                    "vo2MaxPreciseValue"
                                )
                            )
                            logger.info(
                                f"[GARMIN_SYNC] VO2 Max read from list"
                            )
                        elif isinstance(max_metrics_data, dict):
                            vo2_max_value = (
                                max_metrics_data.get("vo2Max")
                                or max_metrics_data.get("vo2MaxValue")
                                or max_metrics_data.get("generic", {}).get(
                                    "vo2MaxPreciseValue"
                                )
                            )
                            logger.info(
                                f"[GARMIN_SYNC] VO2 Max read from dict"
                            )

                    # If REST didn't work, try GraphQL endpoint
                    if not vo2_max_value:
                        try:
                            graphql_query = f'query{{vo2MaxScalar(startDate:"{current_date}", endDate:"{current_date}")}}'
                            graphql_result = await safe_garmin_call(
                                garmin.query_garmin_graphql,
                                {"query": graphql_query},
                            )
                            logger.info(
                                f"[GARMIN_SYNC] VO2 Max GraphQL RAW RESPONSE received: {bool(graphql_result)}"
                            )
                            if graphql_result and isinstance(graphql_result, dict):
                                vo2_data = graphql_result.get("data", {}).get(
                                    "vo2MaxScalar", []
                                )
                                if vo2_data and len(vo2_data) > 0:
                                    vo2_max_value = vo2_data[0].get(
                                        "vo2Max"
                                    ) or vo2_data[0].get("value")
                                    logger.info(
                                        f"[GARMIN_SYNC] VO2 Max read from GraphQL"
                                    )
                        except Exception as gql_e:
                            _reraise_personal_rejection(gql_e)
                            logger.warning(f"GraphQL VO2 Max query failed: {gql_e}")

                    if vo2_max_value:
                        health_data["max_metrics"].append(
                            {"date": current_date, "vo2_max": vo2_max_value}
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve max metrics data for {current_date}: {e}"
                    )

            # HRV
            if "hrv" in metric_types_to_fetch:
                try:
                    data = {}
                    data["date"] = current_date
                    data["hrvValue"] = []
                    hrv_raw = (
                        await safe_garmin_call(garmin.get_hrv_data, current_date)
                        or {}
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_hrv_data({current_date}) RAW KEYS: {list(hrv_raw.keys()) if hrv_raw else None}"
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_hrv_data({current_date}) RAW RESPONSE received: {bool(hrv_raw)}"
                    )
                    hrv_list = hrv_raw.get("hrvReadings") or []
                    hrv_values = []
                    for entry in hrv_list:
                        if entry.get("hrvValue"):
                            data["hrvValue"].append(
                                {
                                    "time": datetime.strptime(
                                        entry["readingTimeGMT"], "%Y-%m-%dT%H:%M:%S.%f"
                                    )
                                    .replace(tzinfo=timezone.utc)
                                    .isoformat(),
                                    "data": entry.get("hrvValue"),
                                }
                            )
                            hrv_values.append(entry.get("hrvValue"))

                    # Calculate average overnight HRV for the mapping
                    if hrv_values:
                        data["average_overnight_hrv"] = sum(hrv_values) / len(
                            hrv_values
                        )

                    # Capture additional HRV fields from API if available
                    data["hrv_status"] = hrv_raw.get("hrvStatus") or hrv_raw.get(
                        "status"
                    )
                    data["weekly_avg"] = hrv_raw.get("weeklyAvg") or hrv_raw.get(
                        "sevenDayAvg"
                    )
                    data["baseline_low"] = hrv_raw.get(
                        "baselineLowUpper"
                    ) or hrv_raw.get("baselineLow")
                    data["baseline_high"] = hrv_raw.get(
                        "baselineBalancedLow"
                    ) or hrv_raw.get("baselineHigh")

                    # Also check for lastNight and baseline in summary
                    hrv_summary = hrv_raw.get("hrvSummary") or {}
                    if hrv_summary:
                        data["last_night_avg"] = hrv_summary.get(
                            "lastNightAvg"
                        ) or hrv_summary.get("lastNight")
                        data["last_night_5min_high"] = hrv_summary.get(
                            "lastNight5MinHigh"
                        )
                        data["baseline_balanced_low"] = hrv_summary.get(
                            "baselineBalancedLow"
                        )
                        data["baseline_balanced_upper"] = hrv_summary.get(
                            "baselineBalancedUpper"
                        )
                        data["status"] = hrv_summary.get("status")
                        logger.info(
                            f"[GARMIN_SYNC] HRV summary read"
                        )

                    health_data["hrv"].append(data)
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve HRV data for {current_date}: {e}"
                    )

            # Endurance Score
            if "endurance_score" in metric_types_to_fetch:
                try:
                    endurance_score_data = await safe_garmin_call(
                        garmin.get_endurance_score, current_date, current_date
                    )
                    if endurance_score_data:
                        health_data["endurance_score"].append(
                            {
                                "date": current_date,
                                "endurance_score": endurance_score_data.get("score"),
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve endurance score data for {current_date}: {e}"
                    )

            # Hill Score
            if "hill_score" in metric_types_to_fetch:
                try:
                    hill_score_data = await safe_garmin_call(
                        garmin.get_hill_score, current_date, current_date
                    )
                    if hill_score_data:
                        health_data["hill_score"].append(
                            {
                                "date": current_date,
                                "hill_score": hill_score_data.get("overall"),
                            }
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve hill score data for {current_date}: {e}"
                    )

            # Blood Pressure
            if "blood_pressure" in metric_types_to_fetch:
                try:
                    blood_pressure_data = await safe_garmin_call(
                        garmin.get_blood_pressure, current_date, current_date
                    )
                    logger.debug(
                        f"Blood pressure data for {current_date} received: {bool(blood_pressure_data)}"
                    )
                    if blood_pressure_data and blood_pressure_data.get(
                        "measurementSummaries"
                    ):
                        for summary in blood_pressure_data["measurementSummaries"]:
                            if summary.get("measurements"):
                                for bp_entry in summary["measurements"]:
                                    systolic = bp_entry.get("systolic")
                                    diastolic = bp_entry.get("diastolic")
                                    pulse = bp_entry.get("pulse")
                                    if systolic is not None and diastolic is not None:
                                        bp_value = f"{systolic}/{diastolic}"
                                        if pulse is not None:
                                            bp_value += f", {pulse} bpm"
                                        # Carry the reading's own instant so two
                                        # measurements on the same day don't
                                        # collapse onto the fixed noon anchor
                                        # garminHealthProcessor falls back to.
                                        measurement_timestamp = bp_entry.get(
                                            "measurementTimestampGMT"
                                        ) or bp_entry.get(
                                            "measurementTimestampLocal"
                                        )
                                        health_data["blood_pressure"].append(
                                            {
                                                "date": current_date,
                                                "value": bp_value,
                                                "timestamp": measurement_timestamp,
                                            }
                                        )
                                    else:
                                        logger.warning(
                                            f"Incomplete blood pressure data for {current_date}; entry skipped"
                                        )
                            else:
                                logger.warning(
                                    f"No measurements found in blood pressure summary for {current_date}"
                                )
                    else:
                        logger.debug(
                            f"No blood pressure measurement summaries found for {current_date}."
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve blood pressure data for {current_date}: {e}"
                    )

            # Body Battery fallback (only if not already fetched from user_summary)
            if "body_battery" in metric_types_to_fetch:
                # Check if we already have body battery data for this date from user_summary
                has_bb_for_date = any(
                    bb.get("date") == current_date
                    for bb in health_data.get("body_battery", [])
                )
                if not has_bb_for_date:
                    try:
                        body_battery_data = await safe_garmin_call(
                            garmin.get_body_battery, current_date, current_date
                        )
                        logger.info(
                            f"[GARMIN_SYNC] get_body_battery({current_date}) fallback RAW RESPONSE received: {bool(body_battery_data)}"
                        )
                        for entry in project_body_battery_fallback(
                            body_battery_data, current_date
                        ):
                            logger.info(
                                f"[GARMIN_SYNC] Body battery fallback entry read"
                            )
                            health_data["body_battery"].append(entry)
                    except Exception as e:
                        _reraise_personal_rejection(e)
                        logger.warning(
                            f"Could not retrieve body battery data for {current_date}: {e}"
                        )

            # Menstrual Data
            if "menstrual_data" in metric_types_to_fetch:
                try:
                    menstrual_data = await safe_garmin_call(
                        garmin.get_menstrual_data_for_date, current_date
                    )
                    if menstrual_data:
                        health_data["menstrual_data"].append(
                            {"date": current_date, "data": menstrual_data}
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve menstrual data for {current_date}: {e}"
                    )

            # Menstrual Calendar Data
            if "menstrual_calendar_data" in metric_types_to_fetch:
                try:
                    menstrual_calendar_data = await safe_garmin_call(
                        garmin.get_menstrual_calendar_data,
                        current_date,
                        current_date,
                    )
                    if menstrual_calendar_data:
                        health_data["menstrual_calendar_data"].append(
                            {"date": current_date, "data": menstrual_calendar_data}
                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve menstrual calendar data for {current_date}: {e}"
                    )

            # Body Composition (weight, body fat, bone mass, muscle mass)
            if "body_composition" in metric_types_to_fetch:
                try:
                    body_composition_data = await safe_garmin_call(
                        garmin.get_body_composition, current_date, current_date
                    )
                    logger.info(
                        f"[GARMIN_SYNC] get_body_composition({current_date}) RAW RESPONSE KEYS: {list(body_composition_data.keys()) if body_composition_data else 'None'}"
                    )
                    if body_composition_data and body_composition_data.get(
                        "dateWeightList"
                    ):
                        for entry in body_composition_data["dateWeightList"]:
                            logger.info(
                                f"[GARMIN_SYNC] Body composition entry ALL KEYS: {list(entry.keys())}"
                            )
                            health_data["body_composition"].append(
                                body_composition_record(entry, current_date)
                            )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve body composition data for {current_date}: {e}"
                    )

            # Recovery Time
            if "recovery_time" in metric_types_to_fetch:
                try:
                    training_readiness_data = await safe_garmin_call(
                        garmin.get_training_readiness, current_date
                    )
                    if training_readiness_data and len(training_readiness_data) > 0:
                        recovery_time_value = training_readiness_data[0].get(
                            "recoveryTime"
                        )
                        if recovery_time_value is not None:
                            health_data["recovery_time"].append(
                                {"date": current_date, "value": recovery_time_value}
                            )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve recovery time data for {current_date}: {e}"
                    )

            # Training Load and Acute Load
            if (
                "training_load" in metric_types_to_fetch
                or "acute_load" in metric_types_to_fetch
            ):
                try:
                    training_status_data = await safe_garmin_call(
                        garmin.get_training_status, current_date
                    )
                    if training_status_data and training_status_data.get(
                        "mostRecentTrainingStatus"
                    ):
                        # Assuming there's only one device or we take the first one
                        ts_dict = next(
                            iter(
                                training_status_data["mostRecentTrainingStatus"]
                                .get("latestTrainingStatusData", {})
                                .values()
                            ),
                            None,
                        )
                        if ts_dict:
                            if "training_load" in metric_types_to_fetch:
                                weekly_load = ts_dict.get("weeklyTrainingLoad")
                                daily_acute_load_ts = (
                                    ts_dict.get("acuteTrainingLoadDTO") or {}
                                ).get("dailyTrainingLoadAcute")
                                daily_chronic_load = (
                                    ts_dict.get("acuteTrainingLoadDTO") or {}
                                ).get("dailyTrainingLoadChronic")
                                if (
                                    weekly_load is not None
                                    or daily_acute_load_ts is not None
                                    or daily_chronic_load is not None
                                ):
                                    health_data["training_load"].append(
                                        {
                                            "date": current_date,
                                            "weekly_training_load": weekly_load,
                                            "daily_acute_training_load": daily_acute_load_ts,
                                            "daily_chronic_training_load": daily_chronic_load,
                                        }
                                    )
                            if "acute_load" in metric_types_to_fetch:
                                # Acute load also available from training readiness
                                training_readiness_data = await safe_garmin_call(
                                    garmin.get_training_readiness, current_date
                                )
                                if (
                                    training_readiness_data
                                    and len(training_readiness_data) > 0
                                ):
                                    acute_load_value = training_readiness_data[0].get(
                                        "acuteLoad"
                                    )
                                    if acute_load_value is not None:
                                        health_data["acute_load"].append(
                                            {
                                                "date": current_date,
                                                "value": acute_load_value,
                                            }
                                        )
                except Exception as e:
                    _reraise_personal_rejection(e)
                    logger.warning(
                        f"Could not retrieve training load/acute load data for {current_date}: {e}"
                    )

        logger.debug(
            f"Health data before cleaning (records per metric): {_metric_counts(health_data)}"
        )
        # Clean and filter the data
        cleaned_health_data = clean_garmin_data(health_data)

        # Further filter to remove null or empty values before returning
        final_health_data = {
            k: v for k, v in cleaned_health_data.items() if v
        }  # Filter out empty lists

        # Log summary of what data was collected
        logger.info("[GARMIN_SYNC] ========== SYNC SUMMARY ==========")
        logger.info(
            f"[GARMIN_SYNC] User: {user_id}, Date range: {start_date} to {end_date}"
        )
        for metric_name, entries in final_health_data.items():
            entry_count = len(entries) if isinstance(entries, list) else 1
            logger.info(f"[GARMIN_SYNC] {metric_name}: {entry_count} entries")
        logger.info("[GARMIN_SYNC] ===================================")

        # Save data to local file if capture is enabled
        if save_mock_data:
            _save_to_local_file(
                filename,
                {
                    "user_id": user_id,
                    "start_date": start_date,
                    "end_date": end_date,
                    "data": final_health_data,
                },
            )

        logger.debug(
            f"Final health data being returned (records per metric): {_metric_counts(final_health_data)}"
        )
        logger.info(
            f"Successfully retrieved and cleaned health and wellness data for user {user_id} from {start_date} to {end_date}."
        )

        return {
            "user_id": user_id,
            "start_date": start_date,
            "end_date": end_date,
            "data": final_health_data,
            "new_tokens": _new_tokens(garmin),
        }

    except GarminConnectAuthenticationError as e:
        raise HTTPException(
            status_code=401, detail=f"Garmin authentication failed: {e}"
        )
    except GarminConnectTooManyRequestsError as e:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except GarminConnectConnectionError as e:
        raise HTTPException(status_code=500, detail=f"Garmin connection error: {e}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"An unexpected error occurred: {e}"
        )


@router.post("/data/activities_and_workouts")
async def get_activities_and_workouts(request_data: ActivitiesAndWorkoutsRequest):
    """
    Retrieves detailed activity and workout data from Garmin with concurrent, bounded sub-requests.
    """
    user_id = request_data.user_id
    start_date = request_data.start_date
    end_date = request_data.end_date
    activity_type = request_data.activity_type

    _check_date_range(start_date, end_date)

    # syncGarminData splits a request into seven-day chunks, so a single
    # fixed filename would keep only the last chunk on capture and replay
    # that one chunk for every iteration. Key the bundle by its range.
    filename = mock_filename("activities_and_workouts_data", start_date, end_date)

    data_source = (request_data.data_source or GARMIN_DATA_SOURCE).lower()
    save_mock_data = (
        request_data.save_mock_data
        if request_data.save_mock_data is not None
        else SAVE_MOCK_DATA
    )

    if data_source == "local":
        local_data = _load_from_local_file(filename)
        if local_data:
            logger.info(
                f"Returning local activities and workouts data for user {user_id} from {start_date} to {end_date}."
            )
            return local_data
        else:
            raise HTTPException(
                status_code=404,
                detail=f"Local data not found for {start_date} to {end_date}. Run a sync with 'Save provider responses locally' enabled first to capture it.",
            )

    try:
        if not user_id or not start_date or not end_date:
            raise HTTPException(
                status_code=400,
                detail="Missing user_id, tokens, start_date, or end_date.",
            )

        garmin = await _data_client(request_data)

        logger.info(
            f"Fetching activities for user {user_id} from {start_date} to {end_date} with activity type {activity_type}"
        )
        activities = await safe_garmin_call(
            garmin.get_activities_by_date, start_date, end_date, activity_type
        )
        logger.debug(f"Raw activities retrieved: {len(activities or [])}")

        # Ensure activityName is set from typeKey if it's missing
        for activity in activities:
            if not activity.get("activityName") and activity.get(
                "activityType", {}
            ).get("typeKey"):
                activity["activityName"] = (
                    activity["activityType"]["typeKey"].replace("_", " ").title()
                )

        converted_activities = convert_activities_units(activities)
        logger.debug(f"Converted activities: {len(converted_activities or [])}")

        async def _fetch_single_detailed_activity(activity_item: dict) -> dict:
            act_id = activity_item.get("activityId")
            if not act_id:
                return {"activity": activity_item}

            cal = activity_item.get("calories") or 0.0
            bmr = activity_item.get("bmrCalories") or 0.0
            active_calories = max(0.0, cal - bmr)

            if _is_personal_api(garmin):
                # The Personal API has no details, splits, weather, zones,
                # sets or gear endpoints. It serves the original file, which
                # the server reads for the samples, laps, zones and sets; an
                # activity whose file cannot be had is kept as its summary.
                result = {
                    "activity": {**activity_item, "active_calories": active_calories}
                }
                try:
                    original_file = await safe_garmin_call(
                        garmin.original_file_base64, act_id
                    )
                except Exception as file_err:
                    _reraise_personal_rejection(file_err)
                    logger.warning(
                        f"Could not download the original file of activity ID {act_id}: {type(file_err).__name__}"
                    )
                    original_file = None
                if original_file:
                    result[PERSONAL_API_ORIGINAL_FILE_FIELD] = original_file
                return result

            async def _safe_sub_call(fn, *args):
                try:
                    return await safe_garmin_call(fn, *args)
                except Exception as sub_err:
                    logger.warning(
                        f"Could not retrieve {fn.__name__} for activity ID {act_id}: {sub_err}"
                    )
                    return None

            try:
                sub_results = await asyncio.gather(
                    _safe_sub_call(garmin.get_activity_details, act_id),
                    _safe_sub_call(garmin.get_activity_splits, act_id),
                    _safe_sub_call(garmin.get_activity_weather, act_id),
                    _safe_sub_call(garmin.get_activity_hr_in_timezones, act_id),
                    _safe_sub_call(garmin.get_activity_exercise_sets, act_id),
                    _safe_sub_call(garmin.get_activity_gear, act_id),
                    _safe_sub_call(garmin.get_activity, act_id),
                    return_exceptions=True,
                )

                activity_details = sub_results[0] if not isinstance(sub_results[0], Exception) else None
                activity_splits = sub_results[1] if not isinstance(sub_results[1], Exception) else None
                activity_weather = sub_results[2] if not isinstance(sub_results[2], Exception) else None
                if isinstance(activity_weather, dict) and "measurementSystem" not in activity_weather:
                    unit_system = getattr(garmin, "unit_system", None)
                    if unit_system:
                        activity_weather = {**activity_weather, "measurementSystem": unit_system}
                activity_hr_in_timezones = sub_results[3] if not isinstance(sub_results[3], Exception) else None
                activity_exercise_sets = sub_results[4] if not isinstance(sub_results[4], Exception) else None
                activity_gear = sub_results[5] if not isinstance(sub_results[5], Exception) else None
                activity_summary = sub_results[6] if not isinstance(sub_results[6], Exception) else None

                extracted_cadence = None
                extracted_power = None
                if activity_details and isinstance(activity_details, dict):
                    if activity_details.get("metrics"):
                        for metric in activity_details["metrics"]:
                            if metric.get("metricName") == "cadence":
                                extracted_cadence = metric.get("value")
                            if metric.get("metricName") == "power":
                                extracted_power = metric.get("value")
                    extracted_cadence = (
                        extracted_cadence
                        or activity_details.get("avgCadence")
                        or activity_details.get("averageCadence")
                    )
                    extracted_power = (
                        extracted_power
                        or activity_details.get("avgPower")
                        or activity_details.get("averagePower")
                    )

                return {
                    "activity": {
                        **activity_item,
                        "cadence": extracted_cadence,
                        "power": extracted_power,
                        "active_calories": active_calories,
                        "workout_effort": project_workout_effort(activity_summary),
                    },
                    "details": json.dumps(clean_garmin_data(activity_details))
                    if activity_details
                    else None,
                    "splits": json.dumps(clean_garmin_data(activity_splits))
                    if activity_splits
                    else None,
                    "weather": json.dumps(clean_garmin_data(activity_weather))
                    if activity_weather
                    else None,
                    "hr_in_timezones": json.dumps(
                        clean_garmin_data(activity_hr_in_timezones)
                    )
                    if activity_hr_in_timezones
                    else None,
                    "exercise_sets": json.dumps(
                        clean_garmin_data(activity_exercise_sets)
                    )
                    if activity_exercise_sets
                    else None,
                    "gear": json.dumps(clean_garmin_data(activity_gear))
                    if activity_gear
                    else None,
                }
            except Exception as act_err:
                _reraise_personal_rejection(act_err)
                logger.warning(
                    f"Unexpected error retrieving details for activity ID {act_id}: {act_err}"
                )
                return {"activity": activity_item}

        # Fetch detailed activities concurrently with bounded concurrency
        detailed_activities = await asyncio.gather(
            *[_fetch_single_detailed_activity(act) for act in converted_activities]
        )

        logger.info(f"Fetching workouts for user {user_id}")
        # Saved workouts are not served by the Personal API.
        workouts = (
            []
            if _is_personal_api(garmin)
            else await safe_garmin_call(garmin.get_workouts) or []
        )
        logger.debug("Raw workouts retrieved: %s", len(workouts or []))

        async def _fetch_single_workout(workout_item: dict) -> dict:
            w_id = workout_item.get("workoutId")
            if not w_id:
                return workout_item
            try:
                w_details = await safe_garmin_call(garmin.get_workout_by_id, w_id)
                return w_details if w_details else workout_item
            except Exception as w_err:
                logger.warning(
                    f"Could not retrieve details for workout ID {w_id}: {w_err}"
                )
                return workout_item

        detailed_workouts = await asyncio.gather(
            *[_fetch_single_workout(w) for w in workouts]
        )

        # Clean and filter the data
        cleaned_activities = clean_garmin_data(list(detailed_activities))
        cleaned_workouts = clean_garmin_data(list(detailed_workouts))

        logger.info(
            f"Successfully retrieved and cleaned activities and workouts for user {user_id} from {start_date} to {end_date}. Activities: {len(cleaned_activities) if cleaned_activities else 0}, Workouts: {len(cleaned_workouts) if cleaned_workouts else 0}"
        )

        # Save data to local file if capture is enabled
        if save_mock_data:
            _save_to_local_file(
                filename,
                {
                    "user_id": user_id,
                    "start_date": start_date,
                    "end_date": end_date,
                    "activities": cleaned_activities,
                    "workouts": cleaned_workouts,
                },
            )

        return {
            "user_id": user_id,
            "start_date": start_date,
            "end_date": end_date,
            "activities": cleaned_activities,
            "workouts": cleaned_workouts,
            "new_tokens": _new_tokens(garmin),
        }

    except GarminConnectAuthenticationError as e:
        raise HTTPException(
            status_code=401, detail=f"Garmin authentication failed: {e}"
        )
    except GarminConnectTooManyRequestsError as e:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except GarminConnectConnectionError as e:
        raise HTTPException(status_code=500, detail=f"Garmin connection error: {e}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"An unexpected error occurred: {e}"
        )


@router.post("/data/nutrition_diary")
async def get_nutrition_diary(request_data: NutritionDiaryRequest):
    """
    Retrieves daily nutrition food log data from Garmin for each date in the range.
    """
    user_id = request_data.user_id
    start_date = request_data.start_date
    end_date = request_data.end_date

    _check_date_range(start_date, end_date)

    # syncGarminData splits a request into seven-day chunks, so a single
    # fixed filename would keep only the last chunk on capture and replay
    # that one chunk for every iteration. Key the bundle by its range.
    filename = mock_filename("nutrition_diary_data", start_date, end_date)

    data_source = (request_data.data_source or GARMIN_DATA_SOURCE).lower()
    save_mock_data = (
        request_data.save_mock_data
        if request_data.save_mock_data is not None
        else SAVE_MOCK_DATA
    )

    if data_source == "local":
        local_data = _load_from_local_file(filename)
        if local_data:
            logger.info(
                f"Returning local nutrition diary data for user {user_id} from {start_date} to {end_date}."
            )
            return local_data
        else:
            raise HTTPException(
                status_code=404,
                detail=f"Local data not found for {start_date} to {end_date}. Run a sync with 'Save provider responses locally' enabled first to capture it.",
            )

    try:
        if not user_id or not start_date or not end_date:
            raise HTTPException(
                status_code=400,
                detail="Missing user_id, tokens, start_date, or end_date.",
            )

        garmin = await _data_client(request_data)

        dates = get_dates_in_range(start_date, end_date)
        nutrition_data = []

        for date_str in dates:
            try:
                food_log = await safe_garmin_call(
                    garmin.get_nutrition_daily_food_log, date_str
                )
                if food_log:
                    nutrition_data.append(food_log)
            except Exception as e:
                _reraise_personal_rejection(e)
                logger.warning(
                    f"Failed to fetch nutrition data for {date_str} for user {user_id}: {e}"
                )
                continue

        cleaned_data = clean_garmin_data(nutrition_data)

        result = {
            "user_id": user_id,
            "start_date": start_date,
            "end_date": end_date,
            "nutrition_data": cleaned_data,
            "new_tokens": _new_tokens(garmin),
        }

        if save_mock_data:
            _save_to_local_file(filename, result)

        return result

    except GarminConnectAuthenticationError as e:
        raise HTTPException(
            status_code=401, detail=f"Garmin authentication failed: {e}"
        )
    except GarminConnectTooManyRequestsError as e:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit hit: {e}")
    except GarminConnectConnectionError as e:
        raise HTTPException(status_code=500, detail=f"Garmin connection error: {e}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"An unexpected error occurred: {e}"
        )


@router.post("/workouts/push_run")
async def push_run_workout(request_data: PushRunWorkoutRequest):
    """Upload a running workout to Garmin Connect and schedule it on a day.

    Garmin Connect then sends it to the paired watch with its next sync, and it
    appears under Training > Workouts on the watch.
    """
    if not request_data.tokens or not request_data.date or not request_data.steps:
        raise HTTPException(status_code=400, detail="Missing tokens, date or steps.")
    try:
        workout = build_running_workout(
            request_data.name,
            [step.model_dump() for step in request_data.steps],
            request_data.activity,
            request_data.indoor,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_workout_call(garmin.login, request_data.tokens)
        published = await publish_workout(
            garmin,
            workout,
            request_data.date,
            safe_garmin_workout_call,
            lock_key=f"{request_data.user_id}:{workout['workoutName']}",
        )
        return {
            "status": "success",
            **published,
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    except ValueError as error:
        raise HTTPException(status_code=502, detail=str(error))


MAX_WEEK_WORKOUTS = 14


@router.post("/workouts/push_run_week")
async def push_run_week(request_data: PushRunWeekRequest):
    """Upload several running workouts and schedule each on its own day.

    One login covers them all. A workout already on Garmin under the same name
    is replaced in place, and one already on that day is not scheduled twice.
    """
    if not request_data.tokens or not request_data.workouts:
        raise HTTPException(status_code=400, detail="Missing tokens or workouts.")
    if len(request_data.workouts) > MAX_WEEK_WORKOUTS:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_WEEK_WORKOUTS} workouts at a time.",
        )
    try:
        built = [
            (
                item,
                build_running_workout(
                    item.name,
                    [step.model_dump() for step in item.steps],
                    item.activity,
                    item.indoor,
                ),
            )
            for item in request_data.workouts
        ]
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_workout_call(garmin.login, request_data.tokens)
        results = []
        for item, workout in built:
            published = await publish_workout(
                garmin,
                workout,
                item.date,
                safe_garmin_workout_call,
                lock_key=f"{request_data.user_id}:{workout['workoutName']}",
            )
            results.append({"date": item.date, "name": item.name, **published})
        return {
            "status": "success",
            "results": results,
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    except ValueError as error:
        raise HTTPException(status_code=502, detail=str(error))


@router.post("/workouts/push_strength")
async def push_strength_workout(request_data: PushStrengthWorkoutRequest):
    """Upload a strength workout to Garmin Connect and schedule it on a day.

    Exercises are matched to Garmin's exercise catalog by name; the ones with no
    match are named in `unmatched` and go up as generic steps carrying the
    Sparky name as a note.
    """
    if not request_data.tokens or not request_data.date or not request_data.exercises:
        raise HTTPException(
            status_code=400, detail="Missing tokens, date or exercises."
        )
    try:
        # Matching exercise names is CPU work: keep it off the event loop.
        workout, unmatched = await asyncio.to_thread(
            build_strength_workout,
            request_data.name,
            [exercise.model_dump() for exercise in request_data.exercises],
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_workout_call(garmin.login, request_data.tokens)
        published = await publish_workout(
            garmin,
            workout,
            request_data.date,
            safe_garmin_workout_call,
            lock_key=f"{request_data.user_id}:{workout['workoutName']}",
        )
        return {
            "status": "success",
            **published,
            "unmatched": unmatched,
            "matches": garmin_matches([e.name for e in request_data.exercises]),
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    except ValueError as error:
        raise HTTPException(status_code=502, detail=str(error))


MAX_PLAN_WORKOUTS = 20
MAX_PLAN_DATES = 120
MAX_PLAN_SETS = 1500


@router.post("/workouts/push_strength_plan")
async def push_strength_plan(request_data: PushStrengthPlanRequest):
    """Upload several strength workouts and schedule each on all of its days.

    One login covers them all. A workout is uploaded once however many days it
    is on, one already on Garmin under the same name is replaced in place, and
    a day it is already scheduled on is not scheduled twice.
    """
    if not request_data.tokens or not request_data.workouts:
        raise HTTPException(status_code=400, detail="Missing tokens or workouts.")
    if len(request_data.workouts) > MAX_PLAN_WORKOUTS:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_PLAN_WORKOUTS} workouts at a time.",
        )
    if sum(len(item.dates) for item in request_data.workouts) > MAX_PLAN_DATES:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_PLAN_DATES} scheduled days at a time.",
        )
    total_sets = sum(
        len(exercise.sets) for item in request_data.workouts for exercise in item.exercises
    )
    if total_sets > MAX_PLAN_SETS:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_PLAN_SETS} sets at a time.",
        )
    try:
        built = []
        for item in request_data.workouts:
            if not item.dates or not item.exercises:
                raise ValueError("Each workout needs days and exercises.")
            workout, unmatched = await asyncio.to_thread(
                build_strength_workout,
                item.name,
                [exercise.model_dump() for exercise in item.exercises],
            )
            built.append((item, workout, unmatched))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    try:
        garmin = Garmin(is_cn=IS_CN)
        await safe_garmin_workout_call(garmin.login, request_data.tokens)
        results = []
        for item, workout, unmatched in built:
            published = await publish_workout_on_days(
                garmin,
                workout,
                item.dates,
                safe_garmin_workout_call,
                lock_key=f"{request_data.user_id}:{workout['workoutName']}",
            )
            results.append(
                {
                    "name": item.name,
                    **published,
                    "unmatched": unmatched,
                    "matches": garmin_matches([e.name for e in item.exercises]),
                }
            )
        return {
            "status": "success",
            "results": results,
            "new_tokens": json.loads(garmin.client.dumps()),
        }
    except GarminConnectAuthenticationError as error:
        raise HTTPException(status_code=401, detail=f"Garmin authentication failed: {error}")
    except GarminConnectTooManyRequestsError as error:
        raise HTTPException(status_code=429, detail=f"Garmin rate limit: {error}")
    except GarminConnectConnectionError as error:
        raise HTTPException(status_code=502, detail=f"Garmin connection error: {error}")
    except ValueError as error:
        raise HTTPException(status_code=502, detail=str(error))
