"""Sensors for today's numbers."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import PERCENTAGE, UnitOfMass, UnitOfTime, UnitOfVolume
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .coordinator import SparkyFitnessCoordinator, SparkyFitnessData


def _num(value: Any, digits: int = 1) -> float | None:
    try:
        return round(float(value), digits)
    except (TypeError, ValueError):
        return None


def _time(value: Any) -> datetime | None:
    return dt_util.parse_datetime(value) if isinstance(value, str) else None


def _day(value: Any) -> date | None:
    return dt_util.parse_date(value[:10]) if isinstance(value, str) else None


@dataclass(frozen=True, kw_only=True)
class SparkySensorDescription(SensorEntityDescription):
    value_fn: Callable[[SparkyFitnessData], Any]
    attrs_fn: Callable[[SparkyFitnessData], dict[str, Any]] | None = None


def _body(key: str, digits: int = 1) -> Callable[[SparkyFitnessData], Any]:
    return lambda d: _num((d.latest_check_in or {}).get(key), digits)


def _days_since_workout(d: SparkyFitnessData) -> int | None:
    last = _day((d.last_workout or {}).get("date"))
    return None if last is None else (dt_util.now().date() - last).days


def _balance(key: str) -> Callable[[SparkyFitnessData], Any]:
    return lambda d: _num((d.summary.get("calorieBalance") or {}).get(key))


def _sleep_hours(d: SparkyFitnessData) -> float | None:
    sleep = d.sleep or {}
    seconds = sleep.get("time_asleep_in_seconds") or sleep.get("duration_in_seconds")
    return _num(float(seconds) / 3600, 2) if seconds else None


SENSORS: tuple[SparkySensorDescription, ...] = (
    SparkySensorDescription(
        key="calories_eaten",
        translation_key="calories_eaten",
        native_unit_of_measurement="kcal",
        state_class=SensorStateClass.TOTAL,
        value_fn=_balance("eaten"),
    ),
    SparkySensorDescription(
        key="calories_remaining",
        translation_key="calories_remaining",
        native_unit_of_measurement="kcal",
        value_fn=_balance("remaining"),
    ),
    SparkySensorDescription(
        key="calories_burned",
        translation_key="calories_burned",
        native_unit_of_measurement="kcal",
        state_class=SensorStateClass.TOTAL,
        value_fn=_balance("burned"),
    ),
    SparkySensorDescription(
        key="calorie_goal",
        translation_key="calorie_goal",
        native_unit_of_measurement="kcal",
        value_fn=_balance("goal"),
    ),
    SparkySensorDescription(
        key="protein",
        translation_key="protein",
        native_unit_of_measurement="g",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: d.totals["protein"],
    ),
    SparkySensorDescription(
        key="carbs",
        translation_key="carbs",
        native_unit_of_measurement="g",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: d.totals["carbs"],
    ),
    SparkySensorDescription(
        key="fat",
        translation_key="fat",
        native_unit_of_measurement="g",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: d.totals["fat"],
    ),
    SparkySensorDescription(
        key="water",
        translation_key="water",
        native_unit_of_measurement=UnitOfVolume.MILLILITERS,
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: _num(d.summary.get("waterIntake")),
    ),
    SparkySensorDescription(
        key="workouts_today",
        translation_key="workouts_today",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: len(d.summary.get("exerciseSessions") or []),
    ),
    SparkySensorDescription(
        key="weight",
        translation_key="weight",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("weight", 2),
    ),
    SparkySensorDescription(
        key="body_fat",
        translation_key="body_fat",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("body_fat_percentage"),
    ),
    SparkySensorDescription(
        key="waist",
        translation_key="waist",
        native_unit_of_measurement="cm",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("waist"),
    ),
    SparkySensorDescription(
        key="muscle_mass",
        translation_key="muscle_mass",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("muscle_mass_kg", 2),
    ),
    SparkySensorDescription(
        key="bone_mass",
        translation_key="bone_mass",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("bone_mass_kg", 2),
    ),
    SparkySensorDescription(
        key="body_water",
        translation_key="body_water",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("body_water_percentage"),
    ),
    SparkySensorDescription(
        key="resting_heart_rate",
        translation_key="resting_heart_rate",
        native_unit_of_measurement="bpm",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_body("resting_heart_rate", 0),
    ),
    SparkySensorDescription(
        key="last_workout",
        translation_key="last_workout",
        value_fn=lambda d: (d.last_workout or {}).get("name"),
        attrs_fn=lambda d: {
            k: (d.last_workout or {}).get(k)
            for k in ("date", "duration_minutes", "calories")
        },
    ),
    SparkySensorDescription(
        key="last_workout_date",
        translation_key="last_workout_date",
        device_class=SensorDeviceClass.DATE,
        value_fn=lambda d: _day((d.last_workout or {}).get("date")),
    ),
    SparkySensorDescription(
        key="days_since_workout",
        translation_key="days_since_workout",
        native_unit_of_measurement=UnitOfTime.DAYS,
        value_fn=_days_since_workout,
    ),
    SparkySensorDescription(
        key="steps",
        translation_key="steps",
        native_unit_of_measurement="steps",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: _num((d.check_in or {}).get("steps"), 0),
    ),
    SparkySensorDescription(
        key="sleep_duration",
        translation_key="sleep_duration",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.HOURS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_sleep_hours,
    ),
    SparkySensorDescription(
        key="sleep_score",
        translation_key="sleep_score",
        state_class=SensorStateClass.MEASUREMENT,
        # The score the device or provider reported, else Sparky's own for a
        # night the source did not score (Apple Health, Health Connect, manual).
        value_fn=lambda d: _num(
            ((d.sleep or {}).get("sleep_score") or None)
            or (d.sleep or {}).get("sparky_sleep_score"),
            0,
        ),
    ),
    SparkySensorDescription(
        key="mood",
        translation_key="mood",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda d: _num((d.mood or {}).get("mood_value"), 0),
    ),
    SparkySensorDescription(
        key="brushes_today",
        translation_key="brushes_today",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: (d.oral_care or {}).get("brushing_count"),
    ),
    SparkySensorDescription(
        key="brushing_streak",
        translation_key="brushing_streak",
        native_unit_of_measurement=UnitOfTime.DAYS,
        value_fn=lambda d: (d.oral_care or {}).get("streak"),
    ),
    SparkySensorDescription(
        key="medications_taken",
        translation_key="medications_taken",
        state_class=SensorStateClass.TOTAL,
        value_fn=lambda d: d.medications_taken,
    ),
    SparkySensorDescription(
        key="fast_started",
        translation_key="fast_started",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=lambda d: _time((d.fast or {}).get("start_time")),
    ),
    SparkySensorDescription(
        key="fast_target_end",
        translation_key="fast_target_end",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=lambda d: _time((d.fast or {}).get("target_end_time")),
    ),
)


async def async_setup_entry(
    hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback
) -> None:
    coordinator: SparkyFitnessCoordinator = entry.runtime_data
    async_add_entities(
        SparkySensor(coordinator, entry.entry_id, desc) for desc in SENSORS
    )


class SparkySensor(CoordinatorEntity[SparkyFitnessCoordinator], SensorEntity):
    """One number from today's data."""

    _attr_has_entity_name = True
    entity_description: SparkySensorDescription

    def __init__(
        self,
        coordinator: SparkyFitnessCoordinator,
        entry_id: str,
        description: SparkySensorDescription,
    ) -> None:
        super().__init__(coordinator)
        self.entity_description = description
        self._attr_unique_id = f"{entry_id}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)}, name="SparkyFitness"
        )

    @property
    def native_value(self) -> Any:
        return self.entity_description.value_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        fn = self.entity_description.attrs_fn
        return fn(self.coordinator.data) if fn else None
