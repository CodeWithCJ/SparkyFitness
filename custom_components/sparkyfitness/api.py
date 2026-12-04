"""Small async client for the SparkyFitness server API."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

import aiohttp

_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)


class SparkyFitnessError(Exception):
    """Any failure talking to the server."""


class SparkyFitnessAuthError(SparkyFitnessError):
    """The server rejected the API key."""


class SparkyFitnessPermissionError(SparkyFitnessError):
    """The key is valid but may not do this (for example a read-only key)."""


class SparkyFitnessClient:
    """Talks to a SparkyFitness server with an API key."""

    def __init__(
        self, session: aiohttp.ClientSession, base_url: str, api_key: str
    ) -> None:
        self._session = session
        self._base = base_url.rstrip("/")
        self._headers = {"Authorization": f"Bearer {api_key}"}

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        json: dict[str, Any] | None = None,
    ) -> Any:
        try:
            async with self._session.request(
                method,
                f"{self._base}{path}",
                headers=self._headers,
                params=params,
                json=json,
                timeout=aiohttp.ClientTimeout(total=20),
            ) as resp:
                if resp.status == 401:
                    raise SparkyFitnessAuthError("Invalid API key")
                if resp.status == 403:
                    raise SparkyFitnessPermissionError(
                        "This API key is not allowed to do that"
                    )
                if resp.status >= 400:
                    raise SparkyFitnessError(f"{method} {path} returned {resp.status}")
                if resp.status == 204 or resp.content_length == 0:
                    return None
                return await resp.json(content_type=None)
        except aiohttp.ClientError as err:
            raise SparkyFitnessError(f"Cannot reach the server: {err}") from err

    async def get_daily_summary(self, day: str) -> dict[str, Any]:
        """Goals, food, exercise and water for one calendar day (YYYY-MM-DD)."""
        return await self._request("GET", "/api/daily-summary", params={"date": day})

    async def get_current_fast(self) -> dict[str, Any] | None:
        """The running fast, or None."""
        return await self._request("GET", "/api/fasting/current")

    async def log_water(self, day: str, amount_ml: float) -> None:
        await self._request(
            "POST",
            "/api/v2/measurements/water-intake/custom",
            json={"entry_date": day, "water_ml": amount_ml},
        )

    async def resolve_medication_id(self, medication: str) -> str:
        """Accept a medication id or its name."""
        if _UUID.match(medication):
            return medication
        meds = await self._request("GET", "/api/v2/medications")
        wanted = medication.strip().casefold()
        for med in meds or []:
            if str(med.get("name", "")).strip().casefold() == wanted:
                return str(med["id"])
        raise SparkyFitnessError(f"No medication named '{medication}'")

    async def log_medication(self, medication_id: str) -> None:
        await self._request(
            "POST",
            "/api/v2/medications/entries",
            json={"medication_id": medication_id, "status": "taken"},
        )

    async def log_oral_care(self, day: str, care_type: str) -> None:
        await self._request(
            "POST",
            "/api/v2/oral-care/entries",
            json={"entry_date": day, "care_type": care_type, "provider": "manual"},
        )

    async def start_fast(self, fasting_type: str) -> None:
        await self._request(
            "POST",
            "/api/fasting/start",
            json={
                "start_time": datetime.now().astimezone().isoformat(),
                "fasting_type": fasting_type,
            },
        )

    async def end_fast(self) -> None:
        fast = await self.get_current_fast()
        if not fast or not fast.get("id"):
            raise SparkyFitnessError("There is no running fast to end")
        await self._request(
            "POST",
            "/api/fasting/end",
            json={
                "id": fast["id"],
                "start_time": fast.get("start_time"),
                "target_end_time": fast.get("target_end_time"),
                "fasting_type": fast.get("fasting_type"),
                "end_time": datetime.now().astimezone().isoformat(),
            },
        )
