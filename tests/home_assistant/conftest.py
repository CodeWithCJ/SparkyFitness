"""Fixtures: a fake SparkyFitness server and the repo root on the import path."""

import sys
from pathlib import Path

import pytest
from aiohttp import ClientSession, web
from aiohttp.test_utils import TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from custom_components.sparkyfitness.api import SparkyFitnessClient  # noqa: E402

UUID = "11111111-1111-1111-1111-111111111111"


class Fake:
    """Records every request and answers from `responses` (or `status`)."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.responses: dict[tuple[str, str], object] = {}
        self.status: dict[tuple[str, str], int] = {}

    async def handle(self, request: web.Request) -> web.Response:
        body = await request.json() if request.can_read_body else None
        key = (request.method, request.path)
        self.calls.append(
            {
                "method": request.method,
                "path": request.path,
                "query": dict(request.query),
                "body": body,
                "auth": request.headers.get("Authorization"),
            }
        )
        return web.json_response(
            self.responses.get(key, {}), status=self.status.get(key, 200)
        )

    def writes(self) -> list[dict]:
        return [c for c in self.calls if c["method"] != "GET"]


@pytest.fixture
async def fake():
    fake = Fake()
    app = web.Application()
    app.router.add_route("*", "/{tail:.*}", fake.handle)
    server = TestServer(app)
    await server.start_server()
    fake.url = str(server.make_url("")).rstrip("/")
    yield fake
    await server.close()


@pytest.fixture
async def client(fake):
    async with ClientSession() as session:
        yield SparkyFitnessClient(session, fake.url + "/", "KEY123")
