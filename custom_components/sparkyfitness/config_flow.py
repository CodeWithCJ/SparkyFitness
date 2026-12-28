"""Set up SparkyFitness from the UI."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import (
    SparkyFitnessAuthError,
    SparkyFitnessClient,
    SparkyFitnessError,
    SparkyFitnessPermissionError,
)
from .const import (
    CONF_API_KEY,
    CONF_SCAN_INTERVAL,
    CONF_URL,
    DEFAULT_SCAN_INTERVAL_MINUTES,
    DOMAIN,
)
from .coordinator import SparkyFitnessCoordinator

SCHEMA = vol.Schema({vol.Required(CONF_URL): str, vol.Required(CONF_API_KEY): str})
REAUTH_SCHEMA = vol.Schema({vol.Required(CONF_API_KEY): str})


class SparkyFitnessConfigFlow(ConfigFlow, domain=DOMAIN):
    """Ask for the server address and an API key, then test them."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return SparkyFitnessOptionsFlow()

    async def _test(self, url: str, api_key: str) -> str | None:
        client = SparkyFitnessClient(async_get_clientsession(self.hass), url, api_key)
        try:
            await client.get_daily_summary(SparkyFitnessCoordinator.today())
        except SparkyFitnessAuthError:
            return "invalid_auth"
        except SparkyFitnessPermissionError:
            return "forbidden"
        except SparkyFitnessError:
            return "cannot_connect"
        return None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            url = user_input[CONF_URL].strip().rstrip("/")
            key = user_input[CONF_API_KEY].strip()
            await self.async_set_unique_id(url)
            self._abort_if_unique_id_configured()
            error = await self._test(url, key)
            if error is None:
                return self.async_create_entry(
                    title="SparkyFitness",
                    data={CONF_URL: url, CONF_API_KEY: key},
                )
            errors["base"] = error
        return self.async_show_form(step_id="user", data_schema=SCHEMA, errors=errors)

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            key = user_input[CONF_API_KEY].strip()
            error = await self._test(entry.data[CONF_URL], key)
            if error is None:
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_API_KEY: key}
                )
            errors["base"] = error
        return self.async_show_form(
            step_id="reauth_confirm", data_schema=REAUTH_SCHEMA, errors=errors
        )


class SparkyFitnessOptionsFlow(OptionsFlow):
    """How often to poll the server."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        current = self.config_entry.options.get(
            CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL_MINUTES
        )
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_SCAN_INTERVAL, default=current): vol.All(
                        vol.Coerce(int), vol.Range(min=1, max=60)
                    )
                }
            ),
        )
