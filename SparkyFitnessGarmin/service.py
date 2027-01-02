from __future__ import annotations

import json
import logging
import math
import os
import re
from datetime import date, datetime, timedelta, timezone

logging.basicConfig(
    level=getattr(logging, os.getenv("LOG_LEVEL", "INFO").upper(), logging.INFO)
)
# Keep HTTP client and Garmin library loggers quiet: their request lines can
# carry login tickets, even when this service runs at DEBUG.
for _noisy in ("urllib3", "requests", "garminconnect", "garth", "httpx", "httpcore"):
    logging.getLogger(_noisy).setLevel(logging.WARNING)
logger = logging.getLogger(__name__)

MOCK_DATA_DIR = "mock_data"
os.makedirs(MOCK_DATA_DIR, exist_ok=True)
IS_CN = bool(os.getenv("GARMIN_SERVICE_IS_CN", "false").lower() == "true")

# Defaults for the mock-data options. They are no longer configured by env:
# the main server sends them per request, and only does so while an admin has
# turned on the `mock_data_enabled` global setting.
GARMIN_DATA_SOURCE = "garmin"
SAVE_MOCK_DATA = False

if IS_CN:
    logger.info("Configured for Garmin China (CN) region.")


ALL_HEALTH_METRICS = [
    # Daily summary metrics
    "daily_summary",
    "steps",
    "total_distance",
    "highly_active_seconds",
    "active_seconds",
    "sedentary_seconds",
    "active_calories",
    "bmr_calories",
    "total_calories",
    # Health metrics
    "heart_rates",
    "steps_intraday",
    "sleep",
    "stress",
    "respiration",
    "spo2",
    "intensity_minutes",
    "training_readiness",
    "training_status",
    "max_metrics",
    "hrv",
    "lactate_threshold",
    "endurance_score",
    "hill_score",
    "race_predictions",
    "blood_pressure",
    "body_battery",
    "menstrual_data",
    "floors",
    "fitness_age",
    "body_composition",
    "hydration",
    "recovery_time",
    "training_load",
    "acute_load",
]

DAILY_CALORIE_FIELD_ALIASES = {
    "active_calories": ("activeKilocalories", "activeCalories"),
    "bmr_calories": ("bmrKilocalories", "bmrCalories"),
    "total_calories": ("totalKilocalories", "totalCalories"),
}


def extract_daily_calories(summary_data):
    """Normalize Garmin daily-summary calorie fields across known API aliases."""
    normalized = {}
    for metric, aliases in DAILY_CALORIE_FIELD_ALIASES.items():
        for alias in aliases:
            value = summary_data.get(alias)
            if value is None or isinstance(value, bool):
                continue
            try:
                numeric_value = float(value)
            except (TypeError, ValueError):
                continue
            if not math.isfinite(numeric_value) or numeric_value < 0:
                continue
            normalized[metric] = numeric_value
            break
    return normalized


def project_daily_calorie_metrics(summary_data, current_date, requested_metrics):
    """Build health-data records for requested Garmin daily calorie metrics."""
    normalized = extract_daily_calories(summary_data)
    return {
        metric: [{"date": current_date, "value": value}]
        for metric, value in normalized.items()
        if metric in requested_metrics
    }


def extract_step_goal(summary_data):
    """The day's step goal, or None. Garmin's auto goal changes it every day."""
    for key in ("dailyStepGoal", "stepGoal"):
        try:
            goal = int(summary_data.get(key))
        except (TypeError, ValueError, OverflowError):
            continue
        if goal > 0:
            return goal
    return None


def _garmin_time(summary_data, key):
    """A Garmin summary timestamp ("2026-12-01T09:46:00.0") as a naive datetime."""
    raw = summary_data.get(key)
    if not isinstance(raw, str):
        return None
    try:
        return datetime.fromisoformat(raw[:19])
    except ValueError:
        return None


def _summary_day_ends_at(summary_data, ended_gmt):
    """When the summary's day ends, in UTC.

    That's the next local midnight, using the UTC offset at the end of Garmin's
    data, so a daylight saving change earlier in the day (23 or 25 hour days)
    is already applied. Falls back to 24 hours after the start without local
    times.
    """
    started_local = _garmin_time(summary_data, "wellnessStartTimeLocal")
    ended_local = _garmin_time(summary_data, "wellnessEndTimeLocal")
    if started_local and ended_local:
        next_midnight = datetime.combine(
            started_local.date() + timedelta(days=1), datetime.min.time()
        )
        return (next_midnight - (ended_local - ended_gmt)).replace(tzinfo=timezone.utc)
    started_gmt = _garmin_time(summary_data, "wellnessStartTimeGmt")
    if started_gmt is None:
        return None
    return started_gmt.replace(tzinfo=timezone.utc) + timedelta(hours=24)


def totals_captured_at(summary_data, fetched_at):
    """The capture stamp for a day's cumulative totals.

    While a day is still under way, Garmin only has data up to the watch's last
    upload (wellnessEndTimeGmt), which can be hours before the sync. The server
    extrapolates today's total_calories from this instant, so stamping the fetch
    time makes a 5 pm total look like an 11 pm one. Once the day is over (past
    its local midnight), it keeps the fetch time as before, complete or not, so
    the server's newest-stamp-wins gate still accepts later syncs of past days
    whatever older stamps it holds. Falls back to the fetch time when the
    fields are missing, unparseable or later than the fetch.
    """
    summary_data = summary_data or {}
    ended_gmt = _garmin_time(summary_data, "wellnessEndTimeGmt")
    if ended_gmt is None:
        return fetched_at
    ended_at = ended_gmt.replace(tzinfo=timezone.utc)
    day_ends_at = _summary_day_ends_at(summary_data, ended_gmt)
    if day_ends_at is None or fetched_at >= day_ends_at or ended_at > fetched_at:
        return fetched_at
    return ended_at


def body_composition_record(entry, current_date):
    """One Garmin weigh-in as a body_composition record for the server.

    Garmin's `date` is an epoch of the *local* clock time, so turning it into a
    day on a server in another time zone moves evening weigh-ins to the next
    day. `calendarDate` is already the day it belongs to. Falls back to the day
    being synced, which is what get_body_composition was asked for.
    """
    return {
        "date": entry.get("calendarDate") or current_date,
        "weight": safe_convert(entry.get("weight"), grams_to_kg),
        "body_fat_percentage": entry.get("bodyFat"),
        "bmi": entry.get("bmi"),
        "body_water_percentage": entry.get("bodyWater"),
        "bone_mass": safe_convert(entry.get("boneMass"), grams_to_kg),
        "muscle_mass": safe_convert(entry.get("muscleMass"), grams_to_kg),
    }


def _is_valid_body_battery_value(value):
    return (
        value is not None
        and not isinstance(value, bool)
        and isinstance(value, (int, float))
        and math.isfinite(value)
    )


def _parse_garmin_gmt(value):
    """Garmin's `startGMT`/`endGMT` ("2026-11-03T05:00:00.0") as a UTC datetime, or None."""
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", ""))
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc)


def project_intraday_steps(steps_data, current_date):
    """Garmin's per-block steps (`get_steps_data`, usually 15-minute blocks)
    as {"date", "Steps": [{"time", "seconds", "steps"}]}, or None when no block
    holds steps. Each block keeps its own length, so a short block at a clock
    change is not read as a full one."""
    if not isinstance(steps_data, list):
        return None
    blocks = []
    for block in steps_data:
        if not isinstance(block, dict):
            continue
        steps = block.get("steps")
        if not isinstance(steps, (int, float)) or isinstance(steps, bool):
            continue
        if steps <= 0:
            continue
        start = _parse_garmin_gmt(block.get("startGMT"))
        end = _parse_garmin_gmt(block.get("endGMT"))
        if start is None or end is None:
            continue
        seconds = int(round((end - start).total_seconds()))
        if seconds <= 0 or seconds > 86400:
            continue
        blocks.append(
            {
                "time": start.isoformat(),
                "seconds": seconds,
                "steps": int(round(steps)),
            }
        )
    if not blocks:
        return None
    return {"date": current_date, "Steps": blocks}


def project_body_battery_fallback(body_battery_data, current_date):
    """Build valid body_battery records from Garmin get_body_battery() fallback responses."""
    if not isinstance(body_battery_data, list):
        return []

    records = []
    for bb_entry in body_battery_data:
        if not isinstance(bb_entry, dict):
            continue

        raw_values = bb_entry.get("bodyBatteryValuesArray")
        bb_values = raw_values if isinstance(raw_values, list) else []
        valid_bb_values = [
            v[1]
            for v in bb_values
            if isinstance(v, (list, tuple))
            and len(v) > 1
            and _is_valid_body_battery_value(v[1])
        ]
        bb_highest = max(valid_bb_values, default=None)
        bb_lowest = min(valid_bb_values, default=None)
        bb_current = valid_bb_values[-1] if valid_bb_values else None
        raw_charged = bb_entry.get("charged")
        raw_drained = bb_entry.get("drained")
        bb_charged = raw_charged if _is_valid_body_battery_value(raw_charged) else None
        bb_drained = raw_drained if _is_valid_body_battery_value(raw_drained) else None

        if any(
            v is not None
            for v in (bb_highest, bb_lowest, bb_charged, bb_drained, bb_current)
        ):
            records.append(
                {
                    "date": current_date,
                    "body_battery_highest": bb_highest,
                    "body_battery_lowest": bb_lowest,
                    "body_battery_at_wake": None,  # Not available in this endpoint
                    "body_battery_charged": bb_charged,
                    "body_battery_drained": bb_drained,
                    "body_battery_current": bb_current,
                }
            )

    return records


RACE_PREDICTION_FLAT_FIELDS = {
    "time5K": "race_prediction_5k",
    "time10K": "race_prediction_10k",
    "timeHalfMarathon": "race_prediction_half_marathon",
    "timeMarathon": "race_prediction_marathon",
}

RACE_PREDICTION_LIST_TYPES = {
    "FIVE_K": "race_prediction_5k",
    "TEN_K": "race_prediction_10k",
    "HALF_MARATHON": "race_prediction_half_marathon",
    "MARATHON": "race_prediction_marathon",
}


def _positive_seconds(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value):
        return None
    # The server stores whole seconds.
    seconds = int(round(value))
    return seconds if seconds > 0 else None


def project_race_predictions(race_predictions_data, observed_date):
    """Build a race_predictions record from Garmin get_race_predictions().

    The latest-predictions endpoint returns one time per distance as flat
    fields (time5K, time10K, timeHalfMarathon, timeMarathon, in seconds); the
    older racePredictionList shape is still accepted. The response describes the
    latest estimate, not a requested day, so it is dated by the response's own
    calendarDate when it has one, else by observed_date (the day it was
    fetched). Times are rounded to whole seconds. Returns None unless at least
    one time is positive.
    """
    if not isinstance(race_predictions_data, dict):
        return None

    entry = {}
    for source_key, field in RACE_PREDICTION_FLAT_FIELDS.items():
        seconds = _positive_seconds(race_predictions_data.get(source_key))
        if seconds is not None:
            entry[field] = seconds

    legacy_list = race_predictions_data.get("racePredictionList")
    if isinstance(legacy_list, list):
        for prediction in legacy_list:
            if not isinstance(prediction, dict):
                continue
            field = RACE_PREDICTION_LIST_TYPES.get(prediction.get("raceType"))
            seconds = _positive_seconds(prediction.get("predictedTime"))
            if field and seconds is not None and field not in entry:
                entry[field] = seconds

    if not entry:
        return None
    calendar_date = race_predictions_data.get("calendarDate")
    if isinstance(calendar_date, str) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}", calendar_date
    ):
        observed_date = calendar_date
    return {"date": observed_date, **entry}


# A nap Garmin lists outside these bounds is a bad record, not a nap.
NAP_MIN_SECONDS = 60
NAP_MAX_SECONDS = 6 * 3600


def _nap_instant(value):
    """A nap time from get_naps(): GMT text without an offset, or epoch ms."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and math.isfinite(value):
        try:
            return datetime.fromtimestamp(value / 1000, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    return None


def project_naps(naps_data, current_date):
    """Sleep records for the naps Garmin lists on `current_date`.

    Each nap becomes its own session (`is_nap`), with no stages: Garmin does
    not stage naps, so the server stores it as unstaged sleep. Naps without
    both times, shorter than a minute or longer than six hours, and repeats of
    the same start are left out.
    """
    if not isinstance(naps_data, list):
        return []
    records = []
    seen_starts = set()
    for nap in naps_data:
        if not isinstance(nap, dict):
            continue
        start = _nap_instant(nap.get("napStartTimestampGMT"))
        end = _nap_instant(nap.get("napEndTimestampGMT"))
        if start is None or end is None:
            continue
        seconds = int((end - start).total_seconds())
        if not NAP_MIN_SECONDS <= seconds <= NAP_MAX_SECONDS:
            continue
        if start in seen_starts:
            continue
        seen_starts.add(start)
        record = {
            "entry_date": current_date,
            "bedtime": start.isoformat(),
            "wake_time": end.isoformat(),
            "duration_in_seconds": seconds,
            "time_asleep_in_seconds": seconds,
            "source": "garmin",
            "sleep_score": None,
            "deep_sleep_seconds": 0,
            "light_sleep_seconds": 0,
            "rem_sleep_seconds": 0,
            "awake_sleep_seconds": 0,
            "stage_events": [],
            "is_nap": True,
        }
        offset = nap.get("napStartTimeOffset")
        if (
            isinstance(offset, (int, float))
            and not isinstance(offset, bool)
            and -840 <= offset <= 840
        ):
            record["record_utc_offset_minutes"] = int(offset)
        records.append(record)
    records.sort(key=lambda r: r["bedtime"])
    return records


def safe_convert(value, conversion_func):
    """Safely apply a conversion function to a value, returning None if the value is None."""
    return conversion_func(value) if value is not None else None


def grams_to_kg(g):
    """Convert grams to kilograms."""
    return g / 1000.0


def meters_to_km(m):
    """Convert meters to kilometers."""
    return m / 1000.0


def seconds_to_minutes(s):
    """Convert seconds to minutes."""
    return s / 60.0


# The server always sends seven-day chunks, so this leaves room.
MAX_RANGE_DAYS = 31


def validate_date_range(start_date_str, end_date_str):
    """Return (start, end) dates, or raise ValueError for a bad, reversed or too long range."""
    try:
        start_date = date.fromisoformat(start_date_str)
        end_date = date.fromisoformat(end_date_str)
    except (TypeError, ValueError):
        raise ValueError("Dates must be in YYYY-MM-DD format.")
    if end_date < start_date:
        raise ValueError("start_date must be before or equal to end_date.")
    if (end_date - start_date).days >= MAX_RANGE_DAYS:
        raise ValueError(f"Date range cannot exceed {MAX_RANGE_DAYS} days.")
    return start_date, end_date


def get_dates_in_range(start_date_str, end_date_str):
    start_date, end_date = validate_date_range(start_date_str, end_date_str)
    delta = timedelta(days=1)
    dates = []
    current_date = start_date
    while current_date <= end_date:
        dates.append(current_date.isoformat())
        current_date += delta
    return dates


def clean_garmin_data(data):
    """
    Recursively remove fields that are None or specific Garmin internal IDs.
    Also, attempt to parse strings that are valid JSON.
    Note: Zero values are kept as they can be legitimate (0 steps, 0 floors, etc.)
    """
    if isinstance(data, dict):
        cleaned_dict = {}
        for k, v in data.items():
            if (
                v is not None
                and k
                not in [
                    "ownerId",
                    "userProfilePk",
                    "permissionId",
                    "userRoles",
                    "equipmentTypeId",
                ]
                and "endConditionCompare" not in k
            ):
                cleaned_value = clean_garmin_data(v)
                if cleaned_value is not None:
                    cleaned_dict[k] = cleaned_value
        if not cleaned_dict:
            logger.warning(
                "clean_garmin_data: sub-object dropped because all values were None or excluded (keys were: %s)",
                list(data.keys()),
            )
            return None
        return cleaned_dict
    elif isinstance(data, list):
        return [clean_garmin_data(item) for item in data]
    elif isinstance(data, str):
        # Attempt to parse string as JSON, handling non-standard escapes
        try:
            parsed_json = json.loads(data.replace('""', '"'))
            # If successfully parsed, recursively clean the parsed object
            return clean_garmin_data(parsed_json)
        except json.JSONDecodeError:
            # If not valid JSON, return the original string
            return data
    return data


_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def mock_filename(prefix: str, start_date: str, end_date: str) -> str:
    """Name a capture bundle after the chunk range it covers.

    The dates arrive from the request body as plain strings, and the result is
    joined onto MOCK_DATA_DIR, so anything that is not an ISO calendar day is
    dropped rather than allowed to walk out of that directory.
    """
    if _DATE_RE.match(start_date) and _DATE_RE.match(end_date):
        return f"{prefix}_{start_date}_{end_date}.json"
    return f"{prefix}.json"


def _save_to_local_file(filename: str, data: dict):
    """Saves data to a local JSON file within the mock_data directory."""
    os.makedirs(MOCK_DATA_DIR, exist_ok=True)
    filepath = os.path.join(MOCK_DATA_DIR, filename)
    with open(filepath, "w") as f:
        json.dump(data, f, indent=4)
    logger.info(f"Data saved to local file: {filepath}")


def _load_from_local_file(filename: str) -> dict | None:
    """Loads data from a local JSON file within the mock_data directory."""
    filepath = os.path.join(MOCK_DATA_DIR, filename)
    if os.path.exists(filepath):
        with open(filepath, "r") as f:
            data = json.load(f)
        logger.info(f"Data loaded from local file: {filepath}")
        return data
    logger.warning(f"Local file not found: {filepath}")
    return None


def convert_activities_units(activities):
    """Convert units for a list of activities."""
    for activity in activities:
        activity["distance"] = safe_convert(activity.get("distance"), meters_to_km)
        activity["duration"] = safe_convert(
            activity.get("duration"), seconds_to_minutes
        )
        activity["elapsedDuration"] = safe_convert(
            activity.get("elapsedDuration"), seconds_to_minutes
        )
        activity["movingDuration"] = safe_convert(
            activity.get("movingDuration"), seconds_to_minutes
        )
        # Add other activity-level conversions here if needed
    return activities


def convert_user_summary_units(summary):
    """Convert units for the user summary."""
    if summary and "totalWeight" in summary:
        summary["totalWeight"] = safe_convert(summary.get("totalWeight"), grams_to_kg)
    # Add other summary-level conversions here if needed
    return summary


def map_garmin_stress_to_mood(stress_level):
    """
    Maps Garmin stress level (0-100) to SparkyFitness mood value (0-100).
    -1, -2 indicate no data.
    """
    if stress_level is None or stress_level < 0:
        return None, None  # No mood if no valid stress data

    if 0 <= stress_level <= 10:
        return 95, "Excited"  # 91-100
    elif 11 <= stress_level <= 25:
        return 85, "Happy"  # 81-90
    elif 26 <= stress_level <= 35:
        return 75, "Confident"  # 71-80
    elif 36 <= stress_level <= 50:
        return 65, "Calm"  # 61-70
    elif 51 <= stress_level <= 60:
        return 55, "Thoughtful"  # 51-60
    elif 61 <= stress_level <= 75:
        return 45, "Neutral"  # 41-50
    elif 76 <= stress_level <= 85:
        return 35, "Worried"  # 31-40
    elif 86 <= stress_level <= 95:
        return 25, "Angry"  # 21-30
    elif 96 <= stress_level <= 100:
        return 15, "Sad/Tired"  # 10-20
    else:
        return 50, "Neutral"  # Default or unhandled range


# ---------------------------------------------------------------------------
# Sleep details beyond the nightly totals: Garmin's score breakdown and
# feedback, its sleep need, naps, breathing disruption, skin temperature, and
# the overnight series that no other metric carries (movement, restless
# moments, breathing rate, SpO2, breathing disruptions). Heart rate, stress,
# Body Battery and HRV through the night already arrive as all-day samples.
# ---------------------------------------------------------------------------

SLEEP_SUB_SCORE_KEYS = (
    "overall",
    "totalDuration",
    "stress",
    "awakeCount",
    "restlessness",
    "remPercentage",
    "lightPercentage",
    "deepPercentage",
)

SLEEP_NEED_KEYS = (
    "baseline",
    "actual",
    "feedback",
    "trainingFeedback",
    "sleepHistoryAdjustment",
    "hrvAdjustment",
    "napAdjustment",
)


def _finite_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def project_workout_effort(activity_summary):
    """How hard the person rated an activity on the watch, 1 to 10, or None.

    Only the activity's own summary carries it, not the activity list. Garmin
    stores the rating times ten; 0 or a missing value means it was not rated.
    """
    if not isinstance(activity_summary, dict):
        return None
    summary = activity_summary.get("summaryDTO")
    if not isinstance(summary, dict):
        return None
    stored = _finite_number(summary.get("directWorkoutRpe"))
    if stored is None:
        return None
    effort = round(stored / 10)
    return effort if 1 <= effort <= 10 else None


def _short_text(value, limit=80):
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:limit] if value else None


def _first_present(sources, keys):
    for source in sources:
        if not isinstance(source, dict):
            continue
        for key in keys:
            if source.get(key) is not None:
                return source.get(key)
    return None


def _gmt_iso(value):
    """Garmin's GMT instants as ISO 8601 UTC: epoch milliseconds or a naive string."""
    number = _finite_number(value)
    if number is not None:
        try:
            return (
                datetime.fromtimestamp(number / 1000, tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z")
            )
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str) and value:
        text = value.replace("Z", "")
        for fmt in ("%Y-%m-%dT%H:%M:%S.%f", "%Y-%m-%dT%H:%M:%S"):
            try:
                parsed = datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
                return parsed.isoformat().replace("+00:00", "Z")
            except ValueError:
                continue
    return None


def _series(rows, time_keys, value_keys, end_keys=()):
    """[{t, v, (end)}] from a Garmin list, dropping rows without a time or value."""
    out = []
    if not isinstance(rows, list):
        return out
    for row in rows:
        if not isinstance(row, dict):
            continue
        t = _gmt_iso(_first_present([row], time_keys))
        if t is None:
            continue
        value = _finite_number(_first_present([row], value_keys)) if value_keys else None
        if value_keys and value is None:
            continue
        point = {"t": t}
        if value_keys:
            point["v"] = value
        if end_keys:
            end = _gmt_iso(_first_present([row], end_keys))
            if end is not None:
                point["end"] = end
        out.append(point)
    out.sort(key=lambda p: p["t"])
    return out


def extract_sleep_details(sleep_data_raw):
    """
    Garmin's extra sleep details for one night, as plain JSON for the server:
    `details` (small, shown as text) and `series` (overnight readings).
    Fields Garmin leaves out are left out; returns None when there is nothing.
    """
    if not isinstance(sleep_data_raw, dict):
        return None
    summary = sleep_data_raw.get("dailySleepDTO") or {}
    if not isinstance(summary, dict):
        summary = {}
    sources = [summary, sleep_data_raw]
    details = {}

    scores = summary.get("sleepScores")
    if isinstance(scores, dict):
        breakdown = {}
        for key in SLEEP_SUB_SCORE_KEYS:
            part = scores.get(key)
            if not isinstance(part, dict):
                continue
            item = {}
            value = _finite_number(part.get("value"))
            if value is not None:
                item["value"] = value
            qualifier = _short_text(part.get("qualifierKey"))
            if qualifier:
                item["qualifier"] = qualifier
            for src, dst in (
                ("optimalStart", "optimal_start"),
                ("optimalEnd", "optimal_end"),
            ):
                bound = _finite_number(part.get(src))
                if bound is not None:
                    item[dst] = bound
            if item:
                breakdown[key] = item
        if breakdown:
            details["score_breakdown"] = breakdown

    for src, dst in (
        ("sleepScoreFeedback", "score_feedback"),
        ("sleepScoreInsight", "score_insight"),
        ("sleepScorePersonalizedInsight", "score_personalized_insight"),
    ):
        text = _short_text(summary.get(src))
        if text:
            details[dst] = text

    need = summary.get("sleepNeed")
    if isinstance(need, dict):
        need_out = {}
        for key in SLEEP_NEED_KEYS:
            value = need.get(key)
            number = _finite_number(value)
            if number is not None:
                need_out[key] = number
            elif _short_text(value):
                need_out[key] = _short_text(value)
        if need_out:
            details["sleep_need"] = need_out

    nap = _finite_number(_first_present(sources, ["napTimeSeconds"]))
    if nap is not None and nap > 0:
        details["nap_seconds"] = nap

    severity = _short_text(
        _first_present(sources, ["breathingDisruptionSeverity"])
    )
    if severity:
        details["breathing_disruption_severity"] = severity

    skin = _finite_number(
        _first_present(
            sources,
            ["avgSkinTempDeviationC", "skinTempDeviationC", "avgSkinTemperatureDeviationC"],
        )
    )
    if skin is not None:
        details["skin_temp_deviation_c"] = round(skin, 2)

    series = {}
    movement = _series(
        sleep_data_raw.get("sleepMovement"), ["startGMT"], ["activityLevel"], ["endGMT"]
    )
    if movement:
        series["movement"] = movement
    restless = _series(
        sleep_data_raw.get("sleepRestlessMoments"), ["startGMT"], ["value"]
    )
    if restless:
        series["restless"] = restless
    respiration = _series(
        sleep_data_raw.get("wellnessEpochRespirationDataDTOList"),
        ["startTimeGMT", "startGMT"],
        ["respirationValue"],
    )
    if respiration:
        series["respiration"] = respiration
    spo2 = _series(
        sleep_data_raw.get("wellnessEpochSPO2DataDTOList"),
        ["epochTimestamp", "startGMT"],
        ["spo2Reading", "spo2Value"],
    )
    if spo2:
        series["spo2"] = spo2
    disruptions = _series(
        sleep_data_raw.get("breathingDisruptionData"),
        ["startGMT"],
        ["value"],
        ["endGMT"],
    )
    if disruptions:
        series["breathing_disruption"] = disruptions

    if not details and not series:
        return None
    return {"details": details, "series": series}
