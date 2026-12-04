"""Whether a fast is running."""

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
    async_add_entities([FastingBinarySensor(entry.runtime_data, entry.entry_id)])


class FastingBinarySensor(CoordinatorEntity[SparkyFitnessCoordinator], BinarySensorEntity):
    _attr_has_entity_name = True
    _attr_translation_key = "fasting"

    def __init__(self, coordinator: SparkyFitnessCoordinator, entry_id: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{entry_id}_fasting"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)}, name="SparkyFitness"
        )

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.data.fast)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        fast = self.coordinator.data.fast or {}
        return {
            k: fast.get(k) for k in ("start_time", "target_end_time", "fasting_type")
        }
