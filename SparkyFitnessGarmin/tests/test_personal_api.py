import asyncio
import base64
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

from fastapi import HTTPException

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

import personal_api
import routes
from personal_api import (
    PersonalApiAuthError,
    PersonalApiGarmin,
    PersonalApiRateLimitError,
    exchange_api_key,
)
from schemas import (
    ActivitiesAndWorkoutsRequest,
    HealthAndWellnessRequest,
    PersonalApiTokenRequest,
)


def jwt_with_exp(exp: int) -> str:
    def part(data):
        return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")

    return f"{part({'alg': 'none'})}.{part({'exp': exp})}.sig"


class FakeResponse:
    def __init__(self, status_code=200, body=None, text=None, content=None, headers=None):
        self.status_code = status_code
        self.headers = headers or {}
        self.ok = 200 <= status_code < 300
        self._body = body
        self.text = text if text is not None else (json.dumps(body) if body is not None else "")
        self.content = content if content is not None else self.text.encode()

    def json(self):
        return self._body

    def iter_content(self, chunk_size=1):
        for start in range(0, len(self.content), chunk_size):
            yield self.content[start : start + chunk_size]

    def close(self):
        self.closed = True


class FakeSession:
    """Answers GETs by path; records every request."""

    def __init__(self, answers=None, post_answer=None):
        self.answers = answers or {}
        self.post_answer = post_answer
        self.requests = []

    def get(self, url, headers=None, params=None, timeout=None, stream=False):
        path = url.removeprefix(personal_api.PERSONAL_API_BASE_URL)
        self.requests.append(("GET", path, dict(params or {}), headers))
        answer = self.answers.get(path, FakeResponse(404))
        return answer(params) if callable(answer) else answer

    def post(self, url, headers=None, timeout=None):
        self.requests.append(("POST", url, None, headers))
        return self.post_answer


class KeyExchangeTests(unittest.TestCase):
    def test_the_key_is_sent_as_an_api_key_and_the_expiry_read_from_the_token(self):
        token = jwt_with_exp(1_800_000_000)
        session = FakeSession(post_answer=FakeResponse(200, text=f"{token}\n"))
        result = exchange_api_key("  my-key  ", session=session)
        self.assertEqual(result["access_token"], token)
        self.assertEqual(result["expires_at"], "2027-01-15T08:00:00+00:00")
        [(_, url, _, headers)] = session.requests
        self.assertTrue(url.endswith(personal_api.TOKEN_PATH))
        self.assertEqual(headers["Authorization"], "ApiKey my-key")

    def test_a_refused_key_is_an_auth_error(self):
        session = FakeSession(post_answer=FakeResponse(401, text="nope"))
        with self.assertRaises(PersonalApiAuthError):
            exchange_api_key("expired", session=session)

    def test_a_forbidden_key_exchange_is_an_auth_error(self):
        session = FakeSession(post_answer=FakeResponse(403, text="nope"))
        with self.assertRaises(PersonalApiAuthError):
            exchange_api_key("revoked", session=session)

    def test_a_rate_limit_is_its_own_error(self):
        session = FakeSession(post_answer=FakeResponse(429))
        with self.assertRaises(PersonalApiRateLimitError):
            exchange_api_key("k", session=session)

    def test_a_rate_limit_names_the_wait_garmin_asked_for(self):
        session = FakeSession(
            post_answer=FakeResponse(429, headers={"Retry-After": "7200"})
        )
        with self.assertRaises(PersonalApiRateLimitError) as caught:
            exchange_api_key("k", session=session)
        self.assertEqual(caught.exception.retry_after_seconds, 7200)
        self.assertIn("Try again in about 2 hours.", str(caught.exception))

    def test_a_rate_limit_reads_the_wait_from_the_body_when_there_is_no_header(self):
        session = FakeSession(post_answer=FakeResponse(429, body={"retryInSeconds": 600}))
        with self.assertRaises(PersonalApiRateLimitError) as caught:
            exchange_api_key("k", session=session)
        self.assertEqual(caught.exception.retry_after_seconds, 600)
        self.assertIn("Try again in about 10 minutes.", str(caught.exception))

    def test_a_rate_limit_with_no_usable_wait_says_nothing_about_one(self):
        for answer in (
            FakeResponse(429),
            FakeResponse(429, headers={"Retry-After": "soon"}),
            FakeResponse(429, body={"retryInSeconds": -1}),
        ):
            with self.subTest(answer=answer.headers or answer.text):
                with self.assertRaises(PersonalApiRateLimitError) as caught:
                    exchange_api_key("k", session=FakeSession(post_answer=answer))
                self.assertIsNone(caught.exception.retry_after_seconds)
                self.assertNotIn("Try again", str(caught.exception))

    def test_an_empty_key_never_reaches_garmin(self):
        session = FakeSession()
        with self.assertRaises(PersonalApiAuthError):
            exchange_api_key("   ", session=session)
        self.assertEqual(session.requests, [])

    def test_an_answer_that_is_not_a_token_is_refused(self):
        session = FakeSession(post_answer=FakeResponse(200, text="not-a-jwt"))
        with self.assertRaises(personal_api.PersonalApiError):
            exchange_api_key("k", session=session)


class FacadeTests(unittest.TestCase):
    def client(self, answers):
        session = FakeSession(answers)
        return PersonalApiGarmin("bearer-token", session=session), session

    def test_requests_carry_the_bearer_token(self):
        garmin, session = self.client(
            {"/hrv-service/hrv/2026-12-01": FakeResponse(200, {"hrvSummary": {}})}
        )
        self.assertEqual(garmin.get_hrv_data("2026-12-01"), {"hrvSummary": {}})
        self.assertEqual(session.requests[0][3]["Authorization"], "Bearer bearer-token")

    def test_the_daily_summary_is_the_day_out_of_the_range_answer(self):
        garmin, session = self.client(
            {
                "/usersummary-service/v2/dailysummaries": FakeResponse(
                    200, {"data": [{"calendarDate": "2026-12-01", "totalSteps": 9000}]}
                )
            }
        )
        self.assertEqual(
            garmin.get_user_summary("2026-12-01"),
            {"calendarDate": "2026-12-01", "totalSteps": 9000},
        )
        self.assertEqual(
            session.requests[0][2], {"startDate": "2026-12-01", "endDate": "2026-12-01"}
        )

    def test_daily_summary_v2_nested_sections_are_flattened(self):
        v2_day = {
            "calendarDate": "2026-12-28",
            "source": "garmin",
            "wellnessChronology": {
                "startTimestampGmt": "2026-12-28T05:00:00.0",
                "startTimestampLocal": "2026-12-28T00:00:00.0",
                "endTimestampGmt": "2026-12-29T05:00:00.0",
                "endTimestampLocal": "2026-12-29T00:00:00.0",
            },
            "movement": {
                "steps": {"goal": 6980, "value": 17797, "distanceInMeters": 13882},
                "floorsAscended": {"goal": 4, "value": 6},
                "floorsDescended": {"value": 9},
            },
            "calories": {
                "burnedResting": 1965,
                "burnedActive": 209,
                "burnedTotal": 2174,
            },
            "heartRate": {"minValue": 46, "maxValue": 94, "restingValue": 48},
            "intensityMinutes": {"goal": 420, "moderate": 12, "vigorous": 5},
            "stress": {"avgLevel": 33, "maxLevel": 90, "qualifier": "stressful"},
            "bodyBattery": {
                "minValue": 14,
                "maxValue": 70,
                "chargedValue": 38,
                "drainedValue": 63,
                "latestValue": 14,
            },
            "respiration": {
                "avgValue": 13,
                "maxValue": 19,
                "minValue": 7,
                "latestValue": 15,
            },
            "pulseOx": {"avgValue": 96, "minValue": 89, "latestValue": 99},
        }
        garmin, _ = self.client(
            {"/usersummary-service/v2/dailysummaries": FakeResponse(200, {"data": [v2_day]})}
        )
        summary = garmin.get_user_summary("2026-12-28")
        self.assertEqual(summary["totalSteps"], 17797)
        self.assertEqual(summary["dailyStepGoal"], 6980)
        self.assertEqual(summary["totalDistanceMeters"], 13882)
        self.assertEqual(summary["floorsAscended"], 6)
        self.assertEqual(summary["floorsDescended"], 9)
        self.assertEqual(summary["bmrKilocalories"], 1965)
        self.assertEqual(summary["activeKilocalories"], 209)
        self.assertEqual(summary["totalKilocalories"], 2174)
        self.assertEqual(summary["minHeartRate"], 46)
        self.assertEqual(summary["maxHeartRate"], 94)
        self.assertEqual(summary["restingHeartRate"], 48)
        self.assertEqual(summary["moderateIntensityMinutes"], 12)
        self.assertEqual(summary["vigorousIntensityMinutes"], 5)
        self.assertEqual(summary["intensityMinutesGoal"], 420)
        self.assertEqual(summary["averageStressLevel"], 33)
        self.assertEqual(summary["maxStressLevel"], 90)
        self.assertEqual(summary["stressQualifier"], "stressful")
        self.assertEqual(summary["bodyBatteryLowestValue"], 14)
        self.assertEqual(summary["bodyBatteryHighestValue"], 70)
        self.assertEqual(summary["bodyBatteryChargedValue"], 38)
        self.assertEqual(summary["bodyBatteryDrainedValue"], 63)
        self.assertEqual(summary["bodyBatteryMostRecentValue"], 14)
        self.assertEqual(summary["avgWakingRespirationValue"], 13)
        self.assertEqual(summary["highestRespirationValue"], 19)
        self.assertEqual(summary["lowestRespirationValue"], 7)
        self.assertEqual(summary["latestRespirationValue"], 15)
        self.assertEqual(summary["averageSpo2"], 96)
        self.assertEqual(summary["lowestSpo2"], 89)
        self.assertEqual(summary["latestSpo2"], 99)
        self.assertEqual(summary["wellnessStartTimeGmt"], "2026-12-28T05:00:00.0")
        self.assertEqual(summary["wellnessStartTimeLocal"], "2026-12-28T00:00:00.0")
        self.assertEqual(summary["wellnessEndTimeGmt"], "2026-12-29T05:00:00.0")
        self.assertEqual(summary["wellnessEndTimeLocal"], "2026-12-29T00:00:00.0")

    def test_sleep_wraps_flat_personal_api_response_in_daily_sleep_dto(self):
        raw_sleep = {
            "calendarDate": "2026-12-28",
            "sleepTimeSeconds": 25200,
            "sleepStartTimestampGMT": 1798440000000,
            "sleepEndTimestampGMT": 1798465200000,
            "deepSleepSeconds": 5400,
            "lightSleepSeconds": 14400,
            "remSleepSeconds": 5400,
            "awakeSleepSeconds": 600,
            "sleepScores": {"overall": {"value": 82}},
        }
        garmin, _ = self.client(
            {"/sleep-service/sleep/dailySleep": FakeResponse(200, raw_sleep)}
        )
        self.assertEqual(
            garmin.get_sleep_data("2026-12-28"),
            {**raw_sleep, "dailySleepDTO": raw_sleep},
        )

    def test_sleep_preserves_outer_level_fields_alongside_daily_sleep_dto(self):
        raw_sleep = {
            "calendarDate": "2026-12-28",
            "sleepTimeSeconds": 25200,
            "sleepStartTimestampGMT": 1798440000000,
            "sleepEndTimestampGMT": 1798465200000,
            "sleepLevels": [
                {
                    "startGMT": "2026-12-28T05:00:00.0",
                    "endGMT": "2026-12-28T06:00:00.0",
                    "activityLevel": 0.0,
                }
            ],
            "avgOvernightHrv": 58.0,
            "restingHeartRate": 50,
            "bodyBatteryChange": 42,
            "restlessMomentsCount": 14,
        }
        garmin, _ = self.client(
            {"/sleep-service/sleep/dailySleep": FakeResponse(200, raw_sleep)}
        )
        result = garmin.get_sleep_data("2026-12-28")
        self.assertEqual(result["dailySleepDTO"], raw_sleep)
        self.assertEqual(result["sleepLevels"], raw_sleep["sleepLevels"])
        self.assertEqual(result["avgOvernightHrv"], 58.0)
        self.assertEqual(result["restingHeartRate"], 50)
        self.assertEqual(result["bodyBatteryChange"], 42)
        self.assertEqual(result["restlessMomentsCount"], 14)

    def test_sleep_keeps_already_wrapped_dto_and_empty_answers_unchanged(self):
        wrapped = {"dailySleepDTO": {"calendarDate": "2026-12-28", "sleepTimeSeconds": 100}}
        garmin, _ = self.client(
            {"/sleep-service/sleep/dailySleep": FakeResponse(200, wrapped)}
        )
        self.assertEqual(garmin.get_sleep_data("2026-12-28"), wrapped)

        garmin_empty, _ = self.client(
            {"/sleep-service/sleep/dailySleep": FakeResponse(200, {})}
        )
        self.assertEqual(garmin_empty.get_sleep_data("2026-12-28"), {})

    def test_hydration_reads_value_in_ml_from_the_statistics_values(self):
        garmin, _ = self.client(
            {
                "/usersummary-service/stats/hydration/daily/2026-12-01/2026-12-01": FakeResponse(
                    200, [{"calendarDate": "2026-12-01", "values": {"valueInML": 1500}}]
                )
            }
        )
        self.assertEqual(garmin.get_hydration_data("2026-12-01")["valueInML"], 1500)

    def test_weigh_ins_become_a_date_weight_list_dated_by_their_day(self):
        garmin, _ = self.client(
            {
                "/weight-service/weight/range/2026-12-01/2026-12-01": FakeResponse(
                    200,
                    {
                        "dailyWeightSummaries": [
                            {
                                "summaryDate": "2026-12-01",
                                "allWeightMetrics": [{"weight": 80000, "bodyFat": 20}],
                            }
                        ]
                    },
                )
            }
        )
        self.assertEqual(
            garmin.get_body_composition("2026-12-01", "2026-12-01"),
            {"dateWeightList": [{"calendarDate": "2026-12-01", "weight": 80000, "bodyFat": 20}]},
        )

    def test_activities_are_paged_until_an_empty_page(self):
        pages = {0: [{"activityId": i} for i in range(20)], 20: [{"activityId": 99}], 40: []}
        garmin, session = self.client(
            {
                "/activitylist-service/activities/search/activities": lambda params: FakeResponse(
                    200, pages[params["start"]]
                )
            }
        )
        activities = garmin.get_activities_by_date("2026-12-01", "2026-12-07")
        self.assertEqual(len(activities), 21)
        self.assertEqual([r[2]["start"] for r in session.requests], [0, 20, 40])

    def test_the_original_file_comes_back_as_base64(self):
        path = "/download-service/files/activity/123"
        garmin, session = self.client({path: FakeResponse(200, content=b"PK-zip")})
        self.assertEqual(
            garmin.original_file_base64(123), base64.b64encode(b"PK-zip").decode()
        )
        self.assertIn("zip", session.requests[0][3]["Accept"])

    def test_an_original_file_over_the_limit_is_given_up(self):
        path = "/download-service/files/activity/123"
        garmin, _ = self.client({path: FakeResponse(200, content=b"x" * 2000)})
        with mock.patch.object(personal_api, "MAX_ORIGINAL_FILE_BYTES", 1000):
            self.assertIsNone(garmin.original_file_base64(123))

    def test_an_activity_id_must_be_a_number(self):
        garmin, session = self.client({})
        with self.assertRaises(personal_api.PersonalApiError):
            garmin.download_activity_original("../user")
        self.assertEqual(session.requests, [])

    def test_a_revoked_token_is_an_auth_error(self):
        garmin, _ = self.client({"/hrv-service/hrv/2026-12-01": FakeResponse(401)})
        with self.assertRaises(routes.GarminConnectAuthenticationError):
            garmin.get_hrv_data("2026-12-01")


    def test_a_forbidden_data_read_is_not_an_auth_error(self):
        garmin, _ = self.client({"/hrv-service/hrv/2026-12-01": FakeResponse(403)})
        with self.assertRaises(personal_api.PersonalApiForbiddenError) as caught:
            garmin.get_hrv_data("2026-12-01")
        self.assertNotIsInstance(caught.exception, PersonalApiAuthError)

    def test_a_rate_limited_data_read_is_a_rate_limit_error(self):
        garmin, _ = self.client({"/hrv-service/hrv/2026-12-01": FakeResponse(429)})
        with self.assertRaises(PersonalApiRateLimitError):
            garmin.get_hrv_data("2026-12-01")


class FakePersonalGarmin:
    """Stands in for PersonalApiGarmin in the route tests."""

    calls = []

    def __init__(self, access_token, session=None):
        self.access_token = access_token
        self.unit_system = None

    def get_user_summary(self, cdate):
        FakePersonalGarmin.calls.append(("get_user_summary", cdate))
        return {"totalSteps": 1234, "calendarDate": cdate}

    sleep_data = None

    def get_sleep_data(self, cdate):
        FakePersonalGarmin.calls.append(("get_sleep_data", cdate))
        return FakePersonalGarmin.sleep_data

    def get_activities_by_date(self, startdate, enddate=None, activitytype=None):
        return [{"activityId": 7, "calories": 500, "bmrCalories": 100}]

    original_file = None

    def original_file_base64(self, activity_id):
        FakePersonalGarmin.calls.append(("original_file_base64", activity_id))
        if isinstance(FakePersonalGarmin.original_file, Exception):
            raise FakePersonalGarmin.original_file
        return FakePersonalGarmin.original_file


class PersonalApiRouteTests(unittest.TestCase):
    def setUp(self):
        FakePersonalGarmin.calls = []
        FakePersonalGarmin.original_file = None
        FakePersonalGarmin.sleep_data = None
        patches = [
            mock.patch.object(routes, "PersonalApiGarmin", FakePersonalGarmin),
            mock.patch.object(routes, "logger"),
        ]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_the_token_route_returns_the_exchanged_token(self):
        with mock.patch.object(
            routes,
            "exchange_api_key",
            return_value={"access_token": "t", "expires_at": "2027-01-01T00:00:00+00:00"},
        ):
            result = asyncio.run(
                routes.garmin_personal_api_token(
                    PersonalApiTokenRequest(user_id="u1", api_key="k")
                )
            )
        self.assertEqual(
            result,
            {"status": "success", "access_token": "t", "expires_at": "2027-01-01T00:00:00+00:00"},
        )

    def test_a_refused_key_is_a_401(self):
        with mock.patch.object(
            routes, "exchange_api_key", side_effect=PersonalApiAuthError("refused", 401)
        ):
            with self.assertRaises(HTTPException) as caught:
                asyncio.run(
                    routes.garmin_personal_api_token(
                        PersonalApiTokenRequest(user_id="u1", api_key="k")
                    )
                )
        self.assertEqual(caught.exception.status_code, 401)

    def test_garmin_china_is_refused_before_calling_garmin(self):
        with mock.patch.object(routes, "IS_CN", True), mock.patch.object(
            routes, "exchange_api_key"
        ) as exchange:
            with self.assertRaises(HTTPException) as caught:
                asyncio.run(
                    routes.garmin_personal_api_token(
                        PersonalApiTokenRequest(user_id="u1", api_key="k")
                    )
                )
        self.assertEqual(caught.exception.status_code, 400)
        exchange.assert_not_called()

    def test_health_sync_asks_only_for_metrics_the_personal_api_serves(self):
        request = HealthAndWellnessRequest(
            user_id="u1",
            personal_api_token="bearer",
            start_date="2026-12-01",
            end_date="2026-12-01",
            metric_types=["steps", "training_readiness", "lactate_threshold"],
        )
        result = asyncio.run(routes.get_health_and_wellness(request))
        self.assertEqual(FakePersonalGarmin.calls, [("get_user_summary", "2026-12-01")])
        self.assertIsNone(result["new_tokens"])
        self.assertEqual(result["data"]["steps"][0]["value"], 1234)

    def test_sleep_sync_skips_naps_for_personal_api(self):
        dto = {
            "calendarDate": "2026-12-01",
            "sleepTimeSeconds": 25200,
            "sleepStartTimestampGMT": 1796101200000,
            "sleepEndTimestampGMT": 1796126400000,
            "napTimeSeconds": 1800,
        }
        FakePersonalGarmin.sleep_data = {**dto, "dailySleepDTO": dto}
        request = HealthAndWellnessRequest(
            user_id="u1",
            personal_api_token="bearer",
            start_date="2026-12-01",
            end_date="2026-12-01",
            metric_types=["sleep"],
        )
        result = asyncio.run(routes.get_health_and_wellness(request))
        self.assertEqual(FakePersonalGarmin.calls, [("get_sleep_data", "2026-12-01")])
        self.assertEqual(len(result["data"]["sleep"]), 1)
        routes.logger.warning.assert_not_called()

    def test_activities_come_back_as_summaries_without_workouts(self):
        request = ActivitiesAndWorkoutsRequest(
            user_id="u1",
            personal_api_token="bearer",
            start_date="2026-12-01",
            end_date="2026-12-01",
        )
        result = asyncio.run(routes.get_activities_and_workouts(request))
        [entry] = result["activities"]
        self.assertEqual(entry["activity"]["activityId"], 7)
        self.assertEqual(entry["activity"]["active_calories"], 400)
        self.assertNotIn("details", entry)
        self.assertEqual(result["workouts"], [])
        self.assertIsNone(result["new_tokens"])

    def activities_request(self):
        return ActivitiesAndWorkoutsRequest(
            user_id="u1",
            personal_api_token="bearer",
            start_date="2026-12-01",
            end_date="2026-12-01",
        )

    def test_activities_carry_their_original_file(self):
        FakePersonalGarmin.original_file = "UEsDBA=="
        result = asyncio.run(routes.get_activities_and_workouts(self.activities_request()))
        [entry] = result["activities"]
        self.assertEqual(entry["original_file"], "UEsDBA==")
        self.assertIn(("original_file_base64", 7), FakePersonalGarmin.calls)

    def test_an_activity_whose_file_fails_is_kept_as_its_summary(self):
        FakePersonalGarmin.original_file = personal_api.PersonalApiError("boom")
        result = asyncio.run(routes.get_activities_and_workouts(self.activities_request()))
        [entry] = result["activities"]
        self.assertEqual(entry["activity"]["activityId"], 7)
        self.assertNotIn("original_file", entry)

    def test_a_forbidden_activity_file_skips_only_that_activity_file(self):
        FakePersonalGarmin.original_file = personal_api.PersonalApiForbiddenError(
            "refused", 403
        )
        result = asyncio.run(routes.get_activities_and_workouts(self.activities_request()))
        [entry] = result["activities"]
        self.assertEqual(entry["activity"]["activityId"], 7)
        self.assertNotIn("original_file", entry)

    def test_a_revoked_token_on_an_activity_file_fails_the_request(self):
        FakePersonalGarmin.original_file = PersonalApiAuthError("revoked", 401)
        with self.assertRaises(HTTPException) as caught:
            asyncio.run(routes.get_activities_and_workouts(self.activities_request()))
        self.assertEqual(caught.exception.status_code, 401)

    def test_a_rate_limit_on_an_activity_file_fails_the_request(self):
        FakePersonalGarmin.original_file = PersonalApiRateLimitError("slow", 429)
        with self.assertRaises(HTTPException) as caught:
            asyncio.run(routes.get_activities_and_workouts(self.activities_request()))
        self.assertEqual(caught.exception.status_code, 429)

    def test_a_request_with_neither_credential_is_refused(self):
        request = HealthAndWellnessRequest(
            user_id="u1", start_date="2026-12-01", end_date="2026-12-01"
        )
        with self.assertRaises(HTTPException) as caught:
            asyncio.run(routes.get_health_and_wellness(request))
        self.assertIn("tokens", caught.exception.detail)


if __name__ == "__main__":
    unittest.main()
