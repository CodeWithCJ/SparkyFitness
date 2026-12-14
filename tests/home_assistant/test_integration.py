"""Tests for the SparkyFitness Home Assistant integration (no Home Assistant instance)."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from homeassistant.util import dt as dt_util

from custom_components.sparkyfitness import sensor as sensors
from custom_components.sparkyfitness.api import (
    fast_hours,
    SparkyFitnessAuthError,
    SparkyFitnessError,
    SparkyFitnessPermissionError,
)
from custom_components.sparkyfitness.coordinator import (
    SparkyFitnessData,
    _latest_sleep,
    _macro_totals,
    _normalize_workout,
    _scaled,
)

from conftest import UUID

COMPONENT = Path(__file__).resolve().parents[2] / "custom_components" / "sparkyfitness"


def test_manifest_is_valid():
    manifest = json.loads((COMPONENT / "manifest.json").read_text())
    assert manifest["domain"] == "sparkyfitness" == COMPONENT.name
    for key in ("name", "version", "documentation", "issue_tracker", "codeowners"):
        assert manifest[key]
    assert (COMPONENT / "brand" / "icon.png").exists()


async def test_requests_are_authenticated_and_url_is_normalised(client, fake):
    fake.responses[("GET", "/api/daily-summary")] = {"waterIntake": 1}
    assert await client.get_daily_summary("2026-12-04") == {"waterIntake": 1}
    call = fake.calls[0]
    assert call["auth"] == "Bearer KEY123"
    assert call["query"] == {"date": "2026-12-04"}


@pytest.mark.parametrize(
    ("status", "error"),
    [
        (401, SparkyFitnessAuthError),
        (403, SparkyFitnessPermissionError),
        (500, SparkyFitnessError),
    ],
)
async def test_http_errors_map_to_exceptions(client, fake, status, error):
    fake.status[("GET", "/api/daily-summary")] = status
    with pytest.raises(error):
        await client.get_daily_summary("2026-12-04")


async def test_unreachable_server_is_an_error(client, fake):
    client._base = "http://127.0.0.1:1"
    with pytest.raises(SparkyFitnessError):
        await client.get_current_fast()


async def test_write_payloads(client, fake):
    await client.log_water("2026-12-04", 250)
    await client.log_drink("2026-12-04", 5, 2)
    await client.log_oral_care("2026-12-04", "brushing")
    await client.log_weight("2026-12-04", 72.4)
    await client.log_mood("2026-12-04", 70, "ok")
    await client.log_mood("2026-12-04", 60, None)
    await client.log_medication(UUID, "2026-12-04")
    bodies = {(c["method"], c["path"]): c["body"] for c in fake.writes()}
    assert bodies[("POST", "/api/v2/measurements/water-intake/custom")] == {
        "entry_date": "2026-12-04",
        "water_ml": 250,
    }
    assert bodies[("POST", "/api/v2/measurements/water-intake")] == {
        "entry_date": "2026-12-04",
        "change_drinks": 2,
        "container_id": 5,
    }
    assert bodies[("POST", "/api/v2/oral-care/entries")] == {
        "entry_date": "2026-12-04",
        "care_type": "brushing",
        "provider": "manual",
    }
    assert bodies[("POST", "/api/measurements/check-in")] == {
        "entry_date": "2026-12-04",
        "weight": 72.4,
    }
    assert bodies[("POST", "/api/v2/medications/entries")] == {
        "medication_id": UUID,
        "status": "taken",
        "entry_date": "2026-12-04",
    }
    moods = [c["body"] for c in fake.writes() if c["path"] == "/api/mood"]
    assert moods == [
        {"entry_date": "2026-12-04", "mood_value": 70, "notes": "ok"},
        {"entry_date": "2026-12-04", "mood_value": 60},
    ]


async def test_resolve_medication_by_name_or_id(client, fake):
    fake.responses[("GET", "/api/v2/medications")] = [{"id": UUID, "name": "Vitamin D"}]
    assert await client.resolve_medication_id("  vitamin d ") == UUID
    assert await client.resolve_medication_id(UUID) == UUID
    with pytest.raises(SparkyFitnessError):
        await client.resolve_medication_id("Aspirin")


async def test_resolve_container_by_name_or_id(client, fake):
    fake.responses[("GET", "/api/water-containers")] = [
        {"id": 2, "name": "12oz Can"},
        {"id": 5, "name": "Drip Coffee"},
        {"id": 6, "name": "Coffee"},
        {"id": 7, "name": "coffee"},
        {"id": 9, "name": "5"},
    ]
    assert await client.resolve_container_id("  drip coffee ") == 5
    assert await client.resolve_container_id("2") == 2
    assert await client.resolve_container_id(" 2 ") == 2
    assert await client.resolve_container_id(5) == 5
    assert await client.resolve_container_id(6) == 6
    assert await client.resolve_container_id(7) == 7
    # A literal name match wins over a numeric id when a string is passed.
    assert await client.resolve_container_id("5") == 9
    # Ambiguous case-insensitive names must fail and ask for an integer id.
    with pytest.raises(SparkyFitnessError, match="integer container id"):
        await client.resolve_container_id("Coffee")
    # Unknown ids must raise rather than letting the server silently log 250 mL.
    for bad in ("Tea", "999", 999, "0", 0, "-1", "", "   ", True):
        with pytest.raises(SparkyFitnessError):
            await client.resolve_container_id(bad)


async def test_log_drink_validates_inputs(client, fake):
    for bad_container in (0, -1, True):
        with pytest.raises(SparkyFitnessError):
            await client.log_drink("2026-12-04", bad_container, 1)
    for bad_drinks in (0, -1, 21, True, 1.5):
        with pytest.raises(SparkyFitnessError):
            await client.log_drink("2026-12-04", 5, bad_drinks)
    assert not fake.writes()


async def test_dose_already_taken_today(client, fake):
    key = ("GET", "/api/v2/medications/entries")
    fake.responses[key] = [{"status": "skipped"}]
    assert not await client.medication_taken_today(UUID, "2026-12-04")
    assert fake.calls[-1]["query"] == {
        "fromDate": "2026-12-04",
        "toDate": "2026-12-04",
        "medicationId": UUID,
    }
    fake.responses[key] = [{"status": "skipped"}, {"status": "taken"}]
    assert await client.medication_taken_today(UUID, "2026-12-04")
    fake.responses[key] = [{"entry_type": "injection"}]
    assert await client.medication_taken_today(UUID, "2026-12-04")


async def test_fast_start_and_end(client, fake):
    await client.start_fast("16:8")
    start = fake.writes()[-1]
    assert start["path"] == "/api/fasting/start"
    assert start["body"]["fasting_type"] == "16:8"
    began = datetime.fromisoformat(start["body"]["start_time"])
    assert began.tzinfo is not None
    # The server stores the goal only if it is sent, and the app's progress needs it.
    goal = datetime.fromisoformat(start["body"]["target_end_time"])
    assert goal - began == timedelta(hours=16)

    await client.start_fast("Custom Fast", 18.5)
    custom = fake.writes()[-1]["body"]
    assert datetime.fromisoformat(custom["target_end_time"]) - datetime.fromisoformat(
        custom["start_time"]
    ) == timedelta(hours=18.5)

    fake.responses[("GET", "/api/fasting/current")] = {
        "id": "f1",
        "start_time": "2026-12-04T20:00:00+00:00",
        "target_end_time": "2026-12-05T12:00:00+00:00",
        "fasting_type": "16:8",
    }
    await client.end_fast()
    end = fake.writes()[-1]
    assert end["path"] == "/api/fasting/end"
    assert end["body"]["id"] == "f1"
    assert end["body"]["start_time"] == "2026-12-04T20:00:00+00:00"


async def test_end_fast_without_a_running_fast(client, fake):
    fake.responses[("GET", "/api/fasting/current")] = None
    with pytest.raises(SparkyFitnessError):
        await client.end_fast()
    assert not fake.writes()


async def test_last_workout_is_the_first_session(client, fake):
    fake.responses[("GET", "/api/v2/exercise-entries/history")] = {
        "sessions": [{"type": "individual", "name": "Run"}]
    }
    assert (await client.get_last_workout())["name"] == "Run"
    assert fake.calls[-1]["query"] == {"page": "1", "pageSize": "1"}
    fake.responses[("GET", "/api/v2/exercise-entries/history")] = {"sessions": []}
    assert await client.get_last_workout() is None


def test_macros_scale_by_quantity():
    entry = {"serving_size": 100, "quantity": 150, "protein": 10}
    assert _scaled(entry, "protein") == 15
    assert _scaled({"serving_size": 0, "quantity": 1, "protein": 10}, "protein") == 0
    assert _scaled({"serving_size": "x"}, "protein") == 0


def test_latest_sleep_is_the_newest_night():
    nights = [{"wake_time": "2026-12-03T07:00:00Z"}, {"wake_time": "2026-12-04T07:00:00Z"}]
    assert _latest_sleep(nights) == nights[1]
    assert _latest_sleep([]) is None


def test_workouts_have_one_shape():
    assert _normalize_workout(
        {"type": "individual", "name": "Run", "entry_date": "2026-12-03",
         "duration_minutes": 30, "calories_burned": 300}
    ) == {"name": "Run", "date": "2026-12-03", "duration_minutes": 30, "calories": 300}
    preset = _normalize_workout(
        {"type": "preset", "name": "Legs", "entry_date": "2026-12-02",
         "total_duration_minutes": 50,
         "exercises": [{"calories_burned": 100}, {"calories_burned": 50.5}]}
    )
    assert preset["calories"] == 150.5 and preset["duration_minutes"] == 50
    assert _normalize_workout(None) is None


FULL = SparkyFitnessData(
    summary={
        "calorieBalance": {"eaten": 1200, "burned": 300, "remaining": 800, "goal": 2000},
        "waterIntake": 750,
        "exerciseSessions": [{}, {}],
    },
    fast={"start_time": "2026-12-04T20:00:00+00:00",
          "target_end_time": "2026-12-05T12:00:00+00:00"},
    totals={"protein": 15.0, "carbs": 30.0, "fat": 7.5},
    check_in={"steps": 8123},
    latest_check_in={"weight": 72.4, "body_fat_percentage": 18.2, "waist": 84,
                     "muscle_mass_kg": 33.1, "resting_heart_rate": 58},
    sleep={"duration_in_seconds": 28800, "time_asleep_in_seconds": 27000, "sleep_score": 81},
    oral_care={"brushing_count": 2, "streak": 5, "goal_met": True},
    mood={"mood_value": 70},
    medications_taken=2,
    last_workout={"name": "Run", "date": "2026-12-02", "duration_minutes": 30, "calories": 300},
)


def values(data):
    return {s.key: s.value_fn(data) for s in sensors.SENSORS}


def test_sleep_score_prefers_the_device_and_falls_back_to_sparkys():
    from dataclasses import replace

    def score(sleep):
        return values(replace(FULL, sleep=sleep))["sleep_score"]

    assert score({"sleep_score": 85, "sparky_sleep_score": 78}) == 85
    assert score({"sleep_score": None, "sparky_sleep_score": 78}) == 78
    assert score({"sleep_score": 0, "sparky_sleep_score": 78}) == 78
    assert score({"sleep_score": None, "sparky_sleep_score": None}) is None


def test_sensor_values(monkeypatch):
    monkeypatch.setattr(dt_util, "now", lambda *a, **k: datetime(2026, 12, 4, 12, tzinfo=UTC))
    v = values(FULL)
    assert v["calories_eaten"] == 1200 and v["calorie_goal"] == 2000
    assert v["protein"] == 15 and v["fat"] == 7.5
    assert v["water"] == 750 and v["workouts_today"] == 2
    assert v["weight"] == 72.4 and v["body_fat"] == 18.2 and v["steps"] == 8123
    assert v["sleep_duration"] == 7.5 and v["sleep_score"] == 81
    assert v["mood"] == 70 and v["brushes_today"] == 2 and v["brushing_streak"] == 5
    assert v["medications_taken"] == 2
    assert v["fast_started"].isoformat() == "2026-12-04T20:00:00+00:00"
    assert v["last_workout"] == "Run"
    assert v["last_workout_date"].isoformat() == "2026-12-02"
    assert v["days_since_workout"] == 2
    attrs = next(s for s in sensors.SENSORS if s.key == "last_workout").attrs_fn(FULL)
    assert attrs == {"date": "2026-12-02", "duration_minutes": 30, "calories": 300}


def test_missing_sources_give_unknown_not_errors():
    empty = SparkyFitnessData(summary={}, fast=None,
                              totals={"protein": 0, "carbs": 0, "fat": 0})
    v = values(empty)
    for key in ("weight", "body_fat", "steps", "sleep_duration", "mood", "brushes_today",
                "medications_taken", "fast_started", "last_workout",
                "last_workout_date", "days_since_workout", "calories_eaten"):
        assert v[key] is None, key
    assert v["workouts_today"] == 0


async def test_timeouts_and_bad_json_are_client_errors(client, fake):
    def timeout(*args, **kwargs):
        raise TimeoutError

    original = client._session.request
    client._session.request = timeout
    with pytest.raises(SparkyFitnessError):
        await client.get_daily_summary("2026-12-04")
    client._session.request = original

    from aiohttp import ClientSession, web
    from aiohttp.test_utils import TestServer

    async def not_json(request):
        return web.Response(text="<html>nope</html>", content_type="text/plain")

    app = web.Application()
    app.router.add_route("*", "/{tail:.*}", not_json)
    server = TestServer(app)
    await server.start_server()
    try:
        async with ClientSession() as session:
            from custom_components.sparkyfitness.api import SparkyFitnessClient

            bad = SparkyFitnessClient(session, str(server.make_url("")), "KEY")
            with pytest.raises(SparkyFitnessError):
                await bad.get_daily_summary("2026-12-04")
    finally:
        await server.close()


async def test_odd_response_shapes_do_not_raise_attribute_errors(client, fake):
    fake.responses[("GET", "/api/v2/exercise-entries/history")] = ["not", "a", "dict"]
    assert await client.get_last_workout() is None
    fake.responses[("GET", "/api/v2/medications")] = [{"name": "Vitamin D"}, "x", None]
    with pytest.raises(SparkyFitnessError):
        await client.resolve_medication_id("Vitamin D")
    fake.responses[("GET", "/api/v2/medications/entries")] = {"unexpected": True}
    with pytest.raises(SparkyFitnessError):
        await client.medication_taken_today(UUID, "2026-12-04")
    fake.responses[("GET", "/api/water-containers")] = {"unexpected": True}
    with pytest.raises(SparkyFitnessError):
        await client.resolve_container_id("Coffee")
    fake.responses[("GET", "/api/water-containers")] = [
        {"name": "Coffee"},
        {"id": True, "name": "Coffee"},
        {"id": "5", "name": "Coffee"},
        {"id": 5, "name": None},
        "x",
        None,
    ]
    with pytest.raises(SparkyFitnessError):
        await client.resolve_container_id("Coffee")
    with pytest.raises(SparkyFitnessError):
        await client.resolve_container_id("none")


def test_bad_calories_do_not_break_a_workout():
    workout = _normalize_workout(
        {
            "type": "preset",
            "name": "Legs",
            "exercises": [{"calories_burned": "n/a"}, {"calories_burned": 120}],
        }
    )
    assert workout["calories"] == 120


def test_one_taken_rule_for_everything():
    from custom_components.sparkyfitness.api import is_dose_taken

    assert is_dose_taken({"status": "taken"})
    assert is_dose_taken({"status": "prn_taken"})
    assert is_dose_taken({"entry_type": "injection"})
    assert not is_dose_taken({"status": "skipped"})
    assert not is_dose_taken("taken")


def test_single_server_and_diagnostics_hide_the_address():
    manifest = json.loads((COMPONENT / "manifest.json").read_text())
    assert manifest["single_config_entry"] is True
    from homeassistant.components.diagnostics import async_redact_data

    from custom_components.sparkyfitness.diagnostics import TO_REDACT

    entry = {
        "unique_id": "https://sparky.example.com",
        "data": {"url": "https://sparky.example.com", "api_key": "KEY123"},
    }
    text = json.dumps(async_redact_data(entry, TO_REDACT))
    assert "sparky.example.com" not in text and "KEY123" not in text


async def test_actions_need_control_of_a_sparkyfitness_entity():
    """A user who may control none of the entities cannot call an action."""
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock, patch

    from homeassistant.exceptions import Unauthorized

    from custom_components import sparkyfitness as integration

    handlers: dict[str, object] = {}
    hass = MagicMock()
    hass.services.has_service.return_value = False
    hass.services.async_register.side_effect = (
        lambda domain, name, handler, **kw: handlers.__setitem__(name, handler)
    )
    integration._register_services(hass)
    assert len(handlers) == 8

    user = SimpleNamespace(
        permissions=SimpleNamespace(check_entity=lambda entity_id, perm: False)
    )
    hass.auth.async_get_user = AsyncMock(return_value=user)
    registry = SimpleNamespace(
        entities={"x": SimpleNamespace(platform="sparkyfitness", entity_id="sensor.x")}
    )
    call = SimpleNamespace(
        hass=hass,
        context=SimpleNamespace(user_id="abc"),
        data={"amount_ml": 250},
    )
    with patch(
        "homeassistant.helpers.service.entity_registry.async_get", return_value=registry
    ):
        for handler in handlers.values():
            with pytest.raises(Unauthorized):
                await handler(call)


async def test_unreadable_dose_history_never_logs_a_second_dose(client, fake):
    from homeassistant.exceptions import HomeAssistantError
    from unittest.mock import MagicMock

    from custom_components import sparkyfitness as integration

    fake.responses[("GET", "/api/v2/medications/entries")] = {"unexpected": True}
    handlers = {}
    hass = MagicMock()
    hass.services.has_service.return_value = False
    hass.services.async_register.side_effect = (
        lambda domain, name, handler, **kw: handlers.__setitem__(name, handler)
    )
    integration._register_services(hass)
    coordinator = MagicMock()
    coordinator.client = client
    coordinator.today.return_value = "2026-12-04"
    coordinator.async_request_refresh = MagicMock()
    hass.config_entries.async_loaded_entries.return_value = [
        MagicMock(runtime_data=coordinator)
    ]
    call = MagicMock()
    call.context.user_id = None
    call.data = {"medication": UUID, "once_per_day": True}
    with pytest.raises(HomeAssistantError):
        await handlers["log_medication"](call)
    assert not fake.writes()


async def test_log_drink_service_resolves_logs_and_refreshes(client, fake):
    from unittest.mock import AsyncMock, MagicMock

    from homeassistant.exceptions import HomeAssistantError

    from custom_components import sparkyfitness as integration

    fake.responses[("GET", "/api/water-containers")] = [
        {"id": 5, "name": "Drip Coffee"},
        {"id": 6, "name": "Coffee"},
        {"id": 7, "name": "coffee"},
        {"id": 9, "name": "5"},
    ]
    handlers = {}
    schemas = {}
    hass = MagicMock()
    hass.services.has_service.return_value = False

    def register(domain, name, handler, schema=None, **kw):
        handlers[name] = handler
        schemas[name] = schema

    hass.services.async_register.side_effect = register
    integration._register_services(hass)
    coordinator = MagicMock()
    coordinator.client = client
    coordinator.today.return_value = "2026-12-04"
    coordinator.async_request_refresh = AsyncMock()
    hass.config_entries.async_loaded_entries.return_value = [
        MagicMock(runtime_data=coordinator)
    ]

    call = MagicMock()
    call.context.user_id = None
    call.data = schemas["log_drink"]({"container": "Drip Coffee"})
    await handlers["log_drink"](call)
    assert fake.writes()[-1]["path"] == "/api/v2/measurements/water-intake"
    assert fake.writes()[-1]["body"] == {
        "entry_date": "2026-12-04",
        "change_drinks": 1,
        "container_id": 5,
    }
    coordinator.async_request_refresh.assert_awaited_once()

    # Numeric container id in YAML stays an int and resolves to ID 5 even when
    # another container is literally named "5".
    call.data = schemas["log_drink"]({"container": 5, "drinks": 2.0})
    await handlers["log_drink"](call)
    assert fake.writes()[-1]["body"] == {
        "entry_date": "2026-12-04",
        "change_drinks": 2,
        "container_id": 5,
    }

    # String "5" matches the container literally named "5" (ID 9).
    call.data = schemas["log_drink"]({"container": "5", "drinks": "3"})
    await handlers["log_drink"](call)
    assert fake.writes()[-1]["body"] == {
        "entry_date": "2026-12-04",
        "change_drinks": 3,
        "container_id": 9,
    }

    # Schema rejects booleans, non-integral drink counts, out-of-range values,
    # and invalid container inputs before hitting the client.
    for bad_payload in (
        {"container": True},
        {"container": 0},
        {"container": -5},
        {"container": 5.5},
        {"container": ""},
        {"container": "   "},
        {"container": "Drip Coffee", "drinks": True},
        {"container": "Drip Coffee", "drinks": False},
        {"container": "Drip Coffee", "drinks": 1.5},
        {"container": "Drip Coffee", "drinks": 20.9},
        {"container": "Drip Coffee", "drinks": "1.5"},
        {"container": "Drip Coffee", "drinks": float("nan")},
        {"container": "Drip Coffee", "drinks": float("inf")},
        {"container": "Drip Coffee", "drinks": 0},
        {"container": "Drip Coffee", "drinks": 21},
    ):
        with pytest.raises(integration.vol.Invalid):
            schemas["log_drink"](bad_payload)

    # Unknown or ambiguous container raises HomeAssistantError without writing.
    writes_before = len(fake.writes())
    for unresolved in ("999", "Coffee"):
        call.data = schemas["log_drink"]({"container": unresolved})
        with pytest.raises(HomeAssistantError):
            await handlers["log_drink"](call)
    assert len(fake.writes()) == writes_before


async def test_unload_removes_all_registered_services():
    from unittest.mock import AsyncMock, MagicMock

    from custom_components import sparkyfitness as integration

    registered: set[str] = set()
    removed: set[str] = set()
    hass = MagicMock()
    hass.services.has_service.return_value = False
    hass.services.async_register.side_effect = (
        lambda domain, name, handler, **kw: registered.add(name)
    )
    hass.services.async_remove.side_effect = (
        lambda domain, name: removed.add(name)
    )
    hass.config_entries.async_unload_platforms = AsyncMock(return_value=True)
    hass.config_entries.async_loaded_entries.return_value = []

    integration._register_services(hass)
    assert await integration.async_unload_entry(hass, MagicMock()) is True
    assert removed == registered


def test_fast_length_comes_from_hours_or_the_ratio():
    assert fast_hours("16:8", None) == 16
    assert fast_hours("18", None) == 18
    assert fast_hours("Custom Fast", 20) == 20
    assert fast_hours("16:8", 12) == 12
    for bad in (("Custom Fast", None), ("16:8", 0), ("16:8", 100)):
        with pytest.raises(SparkyFitnessError):
            fast_hours(*bad)


def test_macros_include_supplement_doses():
    summary = {
        "foodEntries": [{"serving_size": 100, "quantity": 100, "protein": 10}],
        "supplementTotals": {"protein": 25.0, "carbs": 1.5, "fat": 0},
    }
    assert _macro_totals(summary) == {"protein": 35.0, "carbs": 1.5, "fat": 0.0}
    # An older server sends no supplement totals.
    assert _macro_totals({"foodEntries": [], "supplementTotals": None}) == {
        "protein": 0.0,
        "carbs": 0.0,
        "fat": 0.0,
    }
