"""Small async client for the SparkyFitness server API."""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

import aiohttp

_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)


TAKEN_STATUSES = ("taken", "prn_taken")


def is_dose_taken(entry: Any) -> bool:
    """A medication entry that counts as a dose taken (an injection counts too)."""
    return isinstance(entry, dict) and (
        entry.get("status") in TAKEN_STATUSES or entry.get("entry_type") == "injection"
    )


_RATIO = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*:\s*\d")


def fast_hours(fasting_type: str, hours: float | None) -> float:
    """How long the fast is meant to last: `hours`, else the 16 in "16:8"."""
    if hours is None:
        match = _RATIO.match(fasting_type)
        try:
            hours = float(match.group(1)) if match else float(fasting_type)
        except ValueError:
            raise SparkyFitnessError(
                f"Give the length of the fast in hours; '{fasting_type}' has none"
            ) from None
    if not 1 <= hours <= 72:
        raise SparkyFitnessError("A fast must be between 1 and 72 hours")
    return hours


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
        except (aiohttp.ClientError, TimeoutError) as err:
            raise SparkyFitnessError(f"Cannot reach the server: {err}") from err
        except ValueError as err:
            raise SparkyFitnessError(f"Unexpected reply from the server: {err}") from err

    async def get_daily_summary(self, day: str) -> dict[str, Any]:
        """Goals, food, exercise and water for one calendar day (YYYY-MM-DD)."""
        return await self._request("GET", "/api/daily-summary", params={"date": day})

    async def get_current_fast(self) -> dict[str, Any] | None:
        """The running fast, or None."""
        return await self._request("GET", "/api/fasting/current")

    async def get_check_in(self, day: str) -> dict[str, Any] | None:
        """The day's check-in row: weight (kg), steps, and so on."""
        return await self._request("GET", f"/api/measurements/check-in/{day}")

    async def get_latest_check_in(self, day: str) -> dict[str, Any] | None:
        """The newest check-in on or before the day: weight, body composition."""
        return await self._request(
            "GET",
            "/api/measurements/check-in/latest-on-or-before-date",
            params={"date": day},
        )

    async def get_last_workout(self) -> dict[str, Any] | None:
        """The most recent workout session (newest first), or None."""
        data = await self._request(
            "GET",
            "/api/v2/exercise-entries/history",
            params={"page": "1", "pageSize": "1"},
        )
        sessions = data.get("sessions") if isinstance(data, dict) else None
        if isinstance(sessions, list) and sessions and isinstance(sessions[0], dict):
            return sessions[0]
        return None

    async def medication_taken_today(self, medication_id: str, day: str) -> bool:
        """True when a dose of this medication is already logged as taken today."""
        entries = await self._request(
            "GET",
            "/api/v2/medications/entries",
            params={"fromDate": day, "toDate": day, "medicationId": medication_id},
        )
        if not isinstance(entries, list):
            # Only a list (even an empty one) can mean "no dose logged". An
            # unreadable history must not look like one, or a second dose is logged.
            raise SparkyFitnessError("Could not read today's doses; nothing was logged")
        return any(is_dose_taken(e) for e in entries)

    async def get_sleep(self, start: str, end: str) -> list[dict[str, Any]]:
        """Sleep entries between two days (YYYY-MM-DD)."""
        return (
            await self._request(
                "GET", "/api/sleep", params={"startDate": start, "endDate": end}
            )
            or []
        )

    async def get_oral_care_day(self, day: str) -> dict[str, Any] | None:
        return await self._request(
            "GET", "/api/v2/oral-care/day-summary", params={"date": day}
        )

    async def get_mood(self, day: str) -> dict[str, Any] | None:
        """The day's mood (one value per day, 10 to 100)."""
        return await self._request("GET", f"/api/mood/date/{day}")

    async def get_medication_entries(self, day: str) -> list[dict[str, Any]]:
        return (
            await self._request(
                "GET",
                "/api/v2/medications/entries",
                params={"fromDate": day, "toDate": day},
            )
            or []
        )

    async def log_weight(self, day: str, weight_kg: float) -> None:
        await self._request(
            "POST",
            "/api/measurements/check-in",
            json={"entry_date": day, "weight": weight_kg},
        )

    async def log_mood(self, day: str, mood_value: int, notes: str | None) -> None:
        body: dict[str, Any] = {"entry_date": day, "mood_value": mood_value}
        if notes:
            body["notes"] = notes
        await self._request("POST", "/api/mood", json=body)

    async def log_water(self, day: str, amount_ml: float) -> None:
        await self._request(
            "POST",
            "/api/v2/measurements/water-intake/custom",
            json={"entry_date": day, "water_ml": amount_ml},
        )

    async def resolve_container_id(self, container: str | int) -> int:
        """Accept a water container or drink preset id or its name.

        Always checks the server's list, even for a numeric id, because the
        water intake endpoint silently falls back to 250 mL for an unknown id.
        """
        if isinstance(container, bool):
            raise SparkyFitnessError(f"No drink container named '{container}'")
        raw = str(container).strip()
        if not raw:
            raise SparkyFitnessError("Drink container name or id is required")
        containers = await self._request("GET", "/api/water-containers")
        if not isinstance(containers, list):
            raise SparkyFitnessError("Could not read drink containers")
        wanted_name = raw.casefold()
        wanted_id = (
            container
            if isinstance(container, int)
            else (int(raw) if raw.isascii() and raw.isdigit() else None)
        )
        name_matches: list[int] = []
        by_id: int | None = None
        for item in containers:
            if not isinstance(item, dict):
                continue
            cid = item.get("id")
            if isinstance(cid, bool) or not isinstance(cid, int) or cid <= 0:
                continue
            name = item.get("name")
            if (
                not isinstance(container, int)
                and isinstance(name, str)
                and name.strip().casefold() == wanted_name
            ):
                name_matches.append(cid)
            if wanted_id is not None and cid == wanted_id:
                by_id = cid
        if len(name_matches) == 1:
            return name_matches[0]
        if len(name_matches) > 1:
            raise SparkyFitnessError(
                f"Multiple drink containers match '{container}'; use the integer container id instead"
            )
        if by_id is not None:
            return by_id
        raise SparkyFitnessError(f"No drink container named '{container}'")

    async def log_drink(
        self, day: str, container_id: int, drinks: int = 1
    ) -> None:
        if (
            isinstance(container_id, bool)
            or not isinstance(container_id, int)
            or container_id <= 0
        ):
            raise SparkyFitnessError("Drink container id must be a positive integer")
        if (
            isinstance(drinks, bool)
            or not isinstance(drinks, int)
            or not 1 <= drinks <= 20
        ):
            raise SparkyFitnessError("Drinks must be a whole number from 1 to 20")
        await self._request(
            "POST",
            "/api/v2/measurements/water-intake",
            json={
                "entry_date": day,
                "change_drinks": drinks,
                "container_id": container_id,
            },
        )

    async def resolve_medication_id(self, medication: str) -> str:
        """Accept a medication id or its name."""
        if _UUID.match(medication):
            return medication
        meds = await self._request("GET", "/api/v2/medications")
        wanted = medication.strip().casefold()
        for med in meds if isinstance(meds, list) else []:
            if (
                isinstance(med, dict)
                and med.get("id")
                and str(med.get("name", "")).strip().casefold() == wanted
            ):
                return str(med["id"])
        raise SparkyFitnessError(f"No medication named '{medication}'")

    async def log_medication(self, medication_id: str, day: str) -> None:
        # Dated with the same day the once-per-day check looks at.
        await self._request(
            "POST",
            "/api/v2/medications/entries",
            json={"medication_id": medication_id, "status": "taken", "entry_date": day},
        )

    async def log_oral_care(self, day: str, care_type: str) -> None:
        await self._request(
            "POST",
            "/api/v2/oral-care/entries",
            json={"entry_date": day, "care_type": care_type, "provider": "manual"},
        )

    async def start_fast(self, fasting_type: str, hours: float | None = None) -> None:
        """Start a fast now. The server stores the goal only if it is sent."""
        length = fast_hours(fasting_type, hours)
        start = datetime.now().astimezone()
        await self._request(
            "POST",
            "/api/fasting/start",
            json={
                "start_time": start.isoformat(),
                "target_end_time": (start + timedelta(hours=length)).isoformat(),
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
