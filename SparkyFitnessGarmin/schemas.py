from pydantic import BaseModel, Field


class GarminLoginRequest(BaseModel):
    email: str
    password: str
    user_id: str


class PersonalApiTokenRequest(BaseModel):
    user_id: str
    api_key: str


class HeartRateZonesRequest(BaseModel):
    user_id: str
    tokens: str | None = None
    # A Personal API bearer token, sent instead of `tokens` for a connection
    # made with a Garmin Personal API key.
    personal_api_token: str | None = None


class GearRequest(BaseModel):
    user_id: str
    tokens: str


class WeighInItem(BaseModel):
    date: str
    weight_kg: float
    body_fat_percentage: float | None = None
    # What this app last sent for the day, when it sent one.
    previous_weight_kg: float | None = None


class PushWeightRequest(BaseModel):
    user_id: str
    tokens: str
    entries: list[WeighInItem]


class WaterChangeItem(BaseModel):
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    # Millilitres to add to Garmin's total for the day; negative takes away.
    change_ml: float = Field(ge=-50000, le=50000)


class PushWaterRequest(BaseModel):
    user_id: str
    tokens: str
    entries: list[WaterChangeItem]


class HealthAndWellnessRequest(BaseModel):
    user_id: str
    tokens: str | None = None
    personal_api_token: str | None = None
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
    tokens: str | None = None
    personal_api_token: str | None = None
    start_date: str
    end_date: str
    activity_type: str | None = None
    data_source: str | None = None
    save_mock_data: bool | None = None


class NutritionDiaryRequest(BaseModel):
    user_id: str
    tokens: str | None = None
    personal_api_token: str | None = None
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


class RunWorkoutStep(BaseModel):
    kind: str  # warmup | work | recovery | cooldown
    seconds: int
    meters: int | None = None  # ends on distance instead of time
    pace_min_seconds_per_km: int | None = None
    pace_max_seconds_per_km: int | None = None
    heart_rate_min_bpm: int | None = None
    heart_rate_max_bpm: int | None = None


class PushRunWorkoutRequest(BaseModel):
    user_id: str
    tokens: str
    name: str
    date: str  # YYYY-MM-DD, the day to schedule it on
    activity: str = "run"  # run | walk
    indoor: bool = False  # treadmill: heart-rate targets only, no pace bands
    steps: list[RunWorkoutStep]


class RunWorkoutItem(BaseModel):
    name: str
    date: str  # YYYY-MM-DD
    activity: str = "run"
    indoor: bool = False
    steps: list[RunWorkoutStep] = Field(max_length=200)


class PushRunWeekRequest(BaseModel):
    user_id: str
    tokens: str
    workouts: list[RunWorkoutItem]


# Caps so one oversized workout cannot tie up the shared service.
MAX_EXERCISES = 60
MAX_SETS = 60


class StrengthSet(BaseModel):
    reps: int | None = None
    weight_kg: float | None = None
    duration_seconds: int | None = None
    rest_seconds: int | None = None


class StrengthExercise(BaseModel):
    name: str = Field(max_length=200)
    sets: list[StrengthSet] = Field(default=[], max_length=MAX_SETS)


class PushStrengthWorkoutRequest(BaseModel):
    user_id: str
    tokens: str
    name: str = Field(max_length=255)
    date: str  # YYYY-MM-DD, the day to schedule it on
    exercises: list[StrengthExercise] = Field(max_length=MAX_EXERCISES)


class StrengthPlanItem(BaseModel):
    name: str = Field(max_length=255)
    dates: list[str] = Field(max_length=120)  # YYYY-MM-DD, every day to schedule it on
    exercises: list[StrengthExercise] = Field(max_length=MAX_EXERCISES)


class PushStrengthPlanRequest(BaseModel):
    user_id: str
    tokens: str
    workouts: list[StrengthPlanItem]
