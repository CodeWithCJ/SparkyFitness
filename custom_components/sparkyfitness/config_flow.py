"""Set up SparkyFitness from the UI."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import (
    SparkyFitnessAuthError,
    SparkyFitnessClient,
    SparkyFitnessError,
)
from .const import CONF_API_KEY, CONF_URL, DOMAIN
from .coordinator import SparkyFitnessCoordinator

SCHEMA = vol.Schema(
    {vol.Required(CONF_URL): str, vol.Required(CONF_API_KEY): str}
)


class SparkyFitnessConfigFlow(ConfigFlow, domain=DOMAIN):
    """Ask for the server address and an API key, then test them."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            url = user_input[CONF_URL].strip().rstrip("/")
            await self.async_set_unique_id(url)
            self._abort_if_unique_id_configured()
            client = SparkyFitnessClient(
                async_get_clientsession(self.hass), url, user_input[CONF_API_KEY].strip()
            )
            try:
                await client.get_daily_summary(SparkyFitnessCoordinator.today())
            except SparkyFitnessAuthError:
                errors["base"] = "invalid_auth"
            except SparkyFitnessError:
                errors["base"] = "cannot_connect"
            else:
                return self.async_create_entry(
                    title="SparkyFitness",
                    data={CONF_URL: url, CONF_API_KEY: user_input[CONF_API_KEY].strip()},
                )
        return self.async_show_form(
            step_id="user", data_schema=SCHEMA, errors=errors
        )
