"""Constants for the SparkyFitness integration."""

from datetime import timedelta

DOMAIN = "sparkyfitness"

CONF_URL = "url"
CONF_API_KEY = "api_key"

DEFAULT_SCAN_INTERVAL = timedelta(minutes=5)

SERVICE_LOG_WATER = "log_water"
SERVICE_LOG_MEDICATION = "log_medication"
SERVICE_LOG_ORAL_CARE = "log_oral_care"
SERVICE_START_FAST = "start_fast"
SERVICE_END_FAST = "end_fast"

ATTR_AMOUNT_ML = "amount_ml"
ATTR_MEDICATION = "medication"
ATTR_CARE_TYPE = "care_type"
ATTR_FASTING_TYPE = "fasting_type"
