from pydantic import BaseModel, Field


class GarminLoginRequest(BaseModel):
    email: str
    password: str
    user_id: str


class HeartRateZonesRequest(BaseModel):
    user_id: str
    tokens: str


class HealthAndWellnessRequest(BaseModel):
    user_id: str
    tokens: str
    start_date: str
    end_date: str
    metric_types: list[str] = []
    # Sent only by a Server that checks check-in access before storing intraday
    # steps; a Server that does not send it never receives them.
    include_intraday_steps: bool = False
    data_source: str | None = None
    save_mock_data: bool | None = None


class ActivitiesAndWorkoutsRequest(BaseModel):
    user_id: str
    tokens: str
    start_date: str
    end_date: str
    activity_type: str | None = None
    data_source: str | None = None
    save_mock_data: bool | None = None


class NutritionDiaryRequest(BaseModel):
    user_id: str
    tokens: str
    start_date: str
    end_date: str
    data_source: str | None = None
    save_mock_data: bool | None = None


class CoursePoint(BaseModel):
    lat: float
    lon: float
    alt: float | None = None


class PushCourseRequest(BaseModel):
    user_id: str
    tokens: str
    name: str
    activity: str = "run"
    # Matches the cap on a stored route; refused before login or thinning.
    points: list[CoursePoint] = Field(max_length=2000)
