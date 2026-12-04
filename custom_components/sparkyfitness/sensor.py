"""Sensors for today's numbers."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.sensor import (
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import UnitOfVolume
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import SparkyFitnessCoordinator, SparkyFitnessData


def _num(value: Any) -> float | None:
    try:
        return round(float(value), 1)
    except (TypeError, ValueError):
        return None


@dataclass(frozen=True, kw_only=True)
class SparkySensorDescription(SensorEntityDescription):
    value_fn: Callable[[SparkyFitnessData], Any]


def _balance(key: str) -> Callable[[SparkyFitnessData], Any]:
    return lambda d: _num((d.summary.get("calorieBalance") or {}).get(key))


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
)


async def async_setup_entry(
    hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback
) -> None:
    coordinator: SparkyFitnessCoordinator = entry.runtime_data
    async_add_entities(
        SparkySensor(coordinator, entry.entry_id, desc) for desc in SENSORS
    )


class SparkySensor(CoordinatorEntity[SparkyFitnessCoordinator], SensorEntity):
    """One number from today's summary."""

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
