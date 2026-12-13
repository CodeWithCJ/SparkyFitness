"""Whether a fast is running, and whether today's brushing goal is met."""

from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import SparkyFitnessCoordinator


async def async_setup_entry(
    hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback
) -> None:
    coordinator: SparkyFitnessCoordinator = entry.runtime_data
    async_add_entities(
        [
            FastingBinarySensor(coordinator, entry.entry_id),
            BrushingGoalBinarySensor(coordinator, entry.entry_id),
        ]
    )


class _Base(CoordinatorEntity[SparkyFitnessCoordinator], BinarySensorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator: SparkyFitnessCoordinator, entry_id: str, key: str) -> None:
        super().__init__(coordinator)
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)}, name="SparkyFitness"
        )


class FastingBinarySensor(_Base):
    def __init__(self, coordinator: SparkyFitnessCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, entry_id, "fasting")

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.data.fast)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        fast = self.coordinator.data.fast or {}
        return {
            k: fast.get(k) for k in ("start_time", "target_end_time", "fasting_type")
        }


class BrushingGoalBinarySensor(_Base):
    def __init__(self, coordinator: SparkyFitnessCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, entry_id, "brushing_goal_met")

    @property
    def available(self) -> bool:
        return super().available and self.coordinator.data.oral_care is not None

    @property
    def is_on(self) -> bool | None:
        data = self.coordinator.data.oral_care
        return None if data is None else bool(data.get("goal_met"))
