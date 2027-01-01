"""Garmin Connect Personal API: the official, key-based way to read one's own data.

A person creates a Personal API key in Garmin Connect (Settings, Personal API
Token). The key is exchanged for a bearer token that lasts 24 hours and cannot
be refreshed, so a new one is taken from the key whenever it runs out. The API
is read-only and covers a subset of what the Garmin Connect app shows.

`PersonalApiGarmin` answers the same method names as `garminconnect.Garmin`
for the data it can serve, so the sync routes keep one code path for both
sign-in kinds. Where the Personal API path matches the one garminconnect
calls, the response is passed through as is; where it differs, it is reshaped
into what the routes already read. Anything it cannot serve is left out of
`PERSONAL_API_HEALTH_METRICS`, so the routes never ask for it.
"""

from __future__ import annotations

import base64
import json
from datetime import datetime, timezone
from typing import Any

import requests
from garminconnect import (
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminConnectTooManyRequestsError,
)


PERSONAL_API_BASE_URL = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
REQUEST_TIMEOUT_SECONDS = 30
# An original activity file is a ZIP of a FIT file, a few hundred kB for most
# activities; a larger one is skipped and the activity kept as its summary.
MAX_ORIGINAL_FILE_BYTES = 8 * 1024 * 1024
# Where an activity's base64 original file goes in the activities answer; the
# server's garminPersonalActivityFiles.ts reads the same name.
PERSONAL_API_ORIGINAL_FILE_FIELD = "original_file"
# Same page size as garminconnect, and the same guard against a server that
# never returns an empty page.
ACTIVITY_PAGE_SIZE = 20
MAX_ACTIVITY_PAGES = 100

# Health metrics the Personal API can serve. The routes skip every other one
# for a Personal API connection instead of calling and failing per day.
PERSONAL_API_HEALTH_METRICS = frozenset(
    {
        "daily_summary",
        "steps",
        "total_distance",
        "highly_active_seconds",
        "active_seconds",
        "sedentary_seconds",
        "active_calories",
        "bmr_calories",
        "total_calories",
        "heart_rates",
        "sleep",
        "spo2",
        "max_metrics",
        "hrv",
        "body_battery",
        "menstrual_data",
        "fitness_age",
        "body_composition",
        "hydration",
    }
)


# The errors subclass garminconnect's own, so each route's existing handlers
# answer a Personal API failure with the same status codes as a login one.
class PersonalApiError(GarminConnectConnectionError):
    """A Personal API request failed."""

    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


class PersonalApiAuthError(PersonalApiError, GarminConnectAuthenticationError):
    """The key or token was refused: expired, deleted in Garmin Connect, or wrong."""


class PersonalApiRateLimitError(PersonalApiError, GarminConnectTooManyRequestsError):
    """Garmin's rate limit was hit."""

    def __init__(
        self,
        message: str,
        status_code: int | None = None,
        retry_after_seconds: int | None = None,
    ):
        super().__init__(message, status_code)
        self.retry_after_seconds = retry_after_seconds


class PersonalApiForbiddenError(PersonalApiError):
    """Garmin refused one data request (403) while the token itself is fine.

    A 403 on a metric or an activity file means that item is not available to
    this key, not that the token is bad, so a new token would not help. Callers
    skip the item; only the key exchange treats a 403 as a rejected key.
    """


def _raise_for_status(
    response: requests.Response, what: str, key_exchange: bool = False
) -> None:
    if response.ok:
        return
    status = response.status_code
    # Garmin's error bodies are not logged or returned: they can echo the request.
    # On a data read only a 401 means the token is bad; a 403 refuses that one
    # item. On the key exchange a 403 means the key itself was refused.
    if status == 401 or (status == 403 and key_exchange):
        raise PersonalApiAuthError(f"{what} was refused by Garmin ({status}).", status)
    if status == 403:
        raise PersonalApiForbiddenError(f"{what} was refused by Garmin (403).", status)
    if status == 429:
        wait = _retry_after_seconds(response)
        hint = f" Try again in {_wait_phrase(wait)}." if wait else ""
        raise PersonalApiRateLimitError(
            f"{what} hit Garmin's rate limit.{hint}", status, wait
        )
    raise PersonalApiError(f"{what} failed with HTTP {status}.", status)


def _retry_after_seconds(response: requests.Response) -> int | None:
    """How long Garmin says to wait, from `Retry-After` or its `retryInSeconds`.

    Only that one number is read: the rest of Garmin's body is not kept. A
    missing, non-numeric or non-positive value is None.
    """
    candidates: list[Any] = []
    headers = getattr(response, "headers", None)
    if headers:
        candidates.append(headers.get("Retry-After"))
    try:
        body = response.json()
    except (ValueError, AttributeError, TypeError):
        body = None
    if isinstance(body, dict):
        candidates.append(body.get("retryInSeconds"))
    for value in candidates:
        try:
            seconds = int(float(value))
        except (TypeError, ValueError):
            continue
        if seconds > 0:
            return seconds
    return None


def _wait_phrase(seconds: int) -> str:
    if seconds < 90:
        return "about a minute"
    if seconds < 5400:
        return f"about {round(seconds / 60)} minutes"
    hours = round(seconds / 3600)
    return f"about {hours} hour{'s' if hours != 1 else ''}"


def _jwt_expiry(access_token: str) -> datetime:
    """The token's `exp` claim. The signature is Garmin's to check, not ours."""
    try:
        payload = access_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return datetime.fromtimestamp(float(claims["exp"]), tz=timezone.utc)
    except (IndexError, KeyError, TypeError, ValueError) as exc:
        raise PersonalApiError("Garmin did not return a usable access token.") from exc


def exchange_api_key(api_key: str, session: requests.Session | None = None) -> dict[str, str]:
    """Trade a Personal API key for a bearer token and when it expires."""
    key = (api_key or "").strip()
    if not key:
        raise PersonalApiAuthError("A Personal API key is required.")
    http = session or requests
    try:
        response = http.post(
            f"{PERSONAL_API_BASE_URL}{TOKEN_PATH}",
            headers={"Accept": "*/*", "Authorization": f"ApiKey {key}"},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise PersonalApiError(f"Could not reach Garmin: {type(exc).__name__}") from exc
    _raise_for_status(response, "The Personal API key exchange", key_exchange=True)
    access_token = response.text.strip()
    expires_at = _jwt_expiry(access_token)
    return {
        "access_token": access_token,
        "expires_at": expires_at.isoformat(timespec="seconds"),
    }


def _first_item(value: Any) -> Any:
    """A one-day range answer as that day's item."""
    if isinstance(value, dict) and isinstance(value.get("data"), list):
        value = value["data"]
    if isinstance(value, list):
        return value[0] if value and isinstance(value[0], dict) else None
    return value


def _flatten_daily_summary(day: dict[str, Any]) -> dict[str, Any]:
    """Reshape a v2 nested daily summary into garminconnect's flat summary keys."""
    flat = dict(day)

    def put(key: str, value: Any) -> None:
        if value is not None and flat.get(key) is None:
            flat[key] = value

    chronology = day.get("wellnessChronology")
    if isinstance(chronology, dict):
        put("wellnessStartTimeGmt", chronology.get("startTimestampGmt"))
        put("wellnessStartTimeLocal", chronology.get("startTimestampLocal"))
        put("wellnessEndTimeGmt", chronology.get("endTimestampGmt"))
        put("wellnessEndTimeLocal", chronology.get("endTimestampLocal"))

    movement = day.get("movement")
    if isinstance(movement, dict):
        steps = movement.get("steps")
        if isinstance(steps, dict):
            put("totalSteps", steps.get("value"))
            put("dailyStepGoal", steps.get("goal"))
            put("totalDistanceMeters", steps.get("distanceInMeters"))
        floors_up = movement.get("floorsAscended")
        if isinstance(floors_up, dict):
            put("floorsAscended", floors_up.get("value"))
        floors_down = movement.get("floorsDescended")
        if isinstance(floors_down, dict):
            put("floorsDescended", floors_down.get("value"))

    calories = day.get("calories")
    if isinstance(calories, dict):
        put("bmrKilocalories", calories.get("burnedResting"))
        put("activeKilocalories", calories.get("burnedActive"))
        put("totalKilocalories", calories.get("burnedTotal"))

    heart_rate = day.get("heartRate")
    if isinstance(heart_rate, dict):
        put("minHeartRate", heart_rate.get("minValue"))
        put("maxHeartRate", heart_rate.get("maxValue"))
        put("restingHeartRate", heart_rate.get("restingValue"))

    intensity = day.get("intensityMinutes")
    if isinstance(intensity, dict):
        put("moderateIntensityMinutes", intensity.get("moderate"))
        put("vigorousIntensityMinutes", intensity.get("vigorous"))
        put("intensityMinutesGoal", intensity.get("goal"))

    stress = day.get("stress")
    if isinstance(stress, dict):
        put("averageStressLevel", stress.get("avgLevel"))
        put("maxStressLevel", stress.get("maxLevel"))
        put("stressQualifier", stress.get("qualifier"))

    body_battery = day.get("bodyBattery")
    if isinstance(body_battery, dict):
        put("bodyBatteryLowestValue", body_battery.get("minValue"))
        put("bodyBatteryHighestValue", body_battery.get("maxValue"))
        put("bodyBatteryChargedValue", body_battery.get("chargedValue"))
        put("bodyBatteryDrainedValue", body_battery.get("drainedValue"))
        put("bodyBatteryMostRecentValue", body_battery.get("latestValue"))

    respiration = day.get("respiration")
    if isinstance(respiration, dict):
        put("avgWakingRespirationValue", respiration.get("avgValue"))
        put("highestRespirationValue", respiration.get("maxValue"))
        put("lowestRespirationValue", respiration.get("minValue"))
        put("latestRespirationValue", respiration.get("latestValue"))

    pulse_ox = day.get("pulseOx")
    if isinstance(pulse_ox, dict):
        put("averageSpo2", pulse_ox.get("avgValue"))
        put("lowestSpo2", pulse_ox.get("minValue"))
        put("latestSpo2", pulse_ox.get("latestValue"))

    return flat


class PersonalApiGarmin:
    """Reads one person's Garmin data with a Personal API bearer token."""

    def __init__(self, access_token: str, session: requests.Session | None = None):
        if not access_token:
            raise PersonalApiAuthError("A Personal API access token is required.")
        self._session = session or requests.Session()
        self._headers = {"Authorization": f"Bearer {access_token}"}
        # garminconnect exposes the account's unit system; the Personal API
        # does not send it, and the routes treat a missing one as unknown.
        self.unit_system = None

    # --- transport ---------------------------------------------------------
    def _get(self, path: str, params: dict[str, Any] | None = None, accept: str = "application/json") -> requests.Response:
        try:
            response = self._session.get(
                f"{PERSONAL_API_BASE_URL}{path}",
                headers={**self._headers, "Accept": accept},
                params=params,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
        except requests.RequestException as exc:
            raise PersonalApiError(f"Could not reach Garmin: {type(exc).__name__}") from exc
        _raise_for_status(response, f"GET {path.split('/')[1]}")
        return response

    def _json(self, path: str, params: dict[str, Any] | None = None) -> Any:
        response = self._get(path, params)
        if not response.content:
            return None
        return response.json()

    # --- daily health (same names as garminconnect.Garmin) ------------------
    def get_user_summary(self, cdate: str) -> dict[str, Any] | None:
        day = _first_item(
            self._json(
                "/usersummary-service/v2/dailysummaries",
                {"startDate": cdate, "endDate": cdate},
            )
        )
        if not isinstance(day, dict):
            return day
        return _flatten_daily_summary(day)

    def get_daily_steps(self, start: str, end: str) -> Any:
        return self._json(f"/usersummary-service/stats/steps/daily/{start}/{end}")

    def get_hydration_data(self, cdate: str) -> dict[str, Any] | None:
        """garminconnect's per-day `valueInML`, from the range statistics."""
        day = _first_item(
            self._json(f"/usersummary-service/stats/hydration/daily/{cdate}/{cdate}")
        )
        if not isinstance(day, dict):
            return None
        if day.get("valueInML") is not None:
            return day
        values = day.get("values")
        if isinstance(values, dict) and values.get("valueInML") is not None:
            return {**day, "valueInML": values["valueInML"]}
        return None

    def get_heart_rates(self, cdate: str) -> dict[str, Any]:
        return self._json("/wellness-service/wellness/dailyHeartRate", {"date": cdate}) or {}

    def get_sleep_data(self, cdate: str) -> Any:
        """Expose a flat Personal API sleep response both at top level and under `dailySleepDTO`."""
        data = self._json("/sleep-service/sleep/dailySleep", {"date": cdate})
        if not isinstance(data, dict) or not data or isinstance(data.get("dailySleepDTO"), dict):
            return data
        return {**data, "dailySleepDTO": data}

    def get_spo2_data(self, cdate: str) -> Any:
        return self._json(f"/wellness-service/wellness/daily/spo2acclimation/{cdate}")

    def get_max_metrics(self, cdate: str) -> Any:
        return self._json(f"/metrics-service/metrics/maxmet/daily/{cdate}/{cdate}")

    def get_hrv_data(self, cdate: str) -> Any:
        return self._json(f"/hrv-service/hrv/{cdate}")

    def get_body_battery(self, startdate: str, enddate: str | None = None) -> Any:
        return self._json(
            "/wellness-service/wellness/bodyBattery/reports/daily",
            {"startDate": startdate, "endDate": enddate or startdate},
        )

    def get_menstrual_data_for_date(self, fordate: str) -> Any:
        today = datetime.now(timezone.utc).date().isoformat()
        return self._json(
            f"/periodichealth-service/menstrualcycle/dayview/{fordate}",
            {"todayDate": today},
        )

    def get_fitnessage_data(self, cdate: str) -> Any:
        return self._json(f"/fitnessage-service/fitnessage/v2/{cdate}")

    def get_body_composition(self, startdate: str, enddate: str | None = None) -> dict[str, Any] | None:
        """garminconnect's `dateWeightList`, from the weight range answer."""
        data = self._json(f"/weight-service/weight/range/{startdate}/{enddate or startdate}")
        if not isinstance(data, dict):
            return None
        if isinstance(data.get("dateWeightList"), list):
            return data
        weigh_ins = []
        for day in data.get("dailyWeightSummaries") or []:
            if not isinstance(day, dict):
                continue
            metrics = day.get("allWeightMetrics") or (
                [day["latestWeight"]] if isinstance(day.get("latestWeight"), dict) else []
            )
            for entry in metrics:
                if isinstance(entry, dict):
                    weigh_ins.append(
                        {"calendarDate": day.get("summaryDate"), **entry}
                        if day.get("summaryDate") and not entry.get("calendarDate")
                        else entry
                    )
        return {"dateWeightList": weigh_ins}

    def get_heart_rate_zones_v2(self) -> Any:
        return self._json("/biometric-service/heartRateZones/v2")

    def get_nutrition_daily_food_log(self, cdate: str) -> Any:
        return self._json(f"/nutrition-service/food/logs/{cdate}")

    # --- activities --------------------------------------------------------
    def get_activities_by_date(
        self, startdate: str, enddate: str | None = None, activitytype: str | None = None
    ) -> list[dict[str, Any]]:
        activities: list[dict[str, Any]] = []
        params: dict[str, Any] = {"startDate": startdate, "limit": ACTIVITY_PAGE_SIZE}
        if enddate:
            params["endDate"] = enddate
        if activitytype:
            params["activityType"] = activitytype
        for page in range(MAX_ACTIVITY_PAGES):
            params["start"] = page * ACTIVITY_PAGE_SIZE
            batch = self._json("/activitylist-service/activities/search/activities", params)
            if not batch:
                return activities
            activities.extend(batch)
        raise PersonalApiError("Garmin kept returning activity pages; stopped.")

    def get_activity(self, activity_id: int | str) -> Any:
        return self._json(f"/activity-service/activity/{activity_id}")

    def download_activity_original(self, activity_id: int | str) -> bytes | None:
        """The activity's original upload, a ZIP holding its FIT file.

        Read in pieces and given up past MAX_ORIGINAL_FILE_BYTES (None), so an
        unusually large file never sits whole in memory.
        """
        activity_id = str(activity_id)
        if not activity_id.isdecimal():
            raise PersonalApiError("An activity id is a positive number.")
        path = f"/download-service/files/activity/{activity_id}"
        try:
            response = self._session.get(
                f"{PERSONAL_API_BASE_URL}{path}",
                headers={
                    **self._headers,
                    "Accept": "application/zip, application/x-zip-compressed, application/octet-stream",
                },
                timeout=REQUEST_TIMEOUT_SECONDS,
                stream=True,
            )
        except requests.RequestException as exc:
            raise PersonalApiError(f"Could not reach Garmin: {type(exc).__name__}") from exc
        try:
            _raise_for_status(response, "GET download-service")
            chunks: list[bytes] = []
            size = 0
            for chunk in response.iter_content(chunk_size=64 * 1024):
                size += len(chunk)
                if size > MAX_ORIGINAL_FILE_BYTES:
                    return None
                chunks.append(chunk)
            return b"".join(chunks)
        except requests.RequestException as exc:
            raise PersonalApiError(f"Could not read the file from Garmin: {type(exc).__name__}") from exc
        finally:
            response.close()

    def original_file_base64(self, activity_id: int | str) -> str | None:
        """The original file, base64-encoded for a JSON answer, or None."""
        content = self.download_activity_original(activity_id)
        return base64.b64encode(content).decode("ascii") if content else None
