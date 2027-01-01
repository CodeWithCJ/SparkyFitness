import express from 'express';
import {
  weatherConditionsQuerySchema,
  type WeatherConditionsResponse,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import { resolveWeatherProvider } from '../../services/weatherConfig.js';
import { fetchWeatherConditions } from '../../services/weatherService.js';

const router = express.Router();

router.use(authenticate);
router.use(onBehalfOfMiddleware);
// The demo sandbox never makes outbound weather calls on a provider's key.
router.use(demoGuard);
// The place is the person's own: only they look up the weather where they are.
router.use(
  createRequireSelfActor({
    action: 'a weather conditions request',
    message:
      'Forbidden: weather conditions are only available for your own account.',
  })
);

/**
 * @swagger
 * /v2/weather/conditions:
 *   get:
 *     summary: Temperature, dew point and humidity now and for the next 12 hours
 *     description: >
 *       Looks the place up with the person's weather provider (their own, an
 *       admin-public one or a family-shared one). Coordinates are rounded to
 *       two decimals before they leave the server. Without a provider nothing
 *       is looked up and `configured` is false.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: lat
 *         required: true
 *         schema: {type: number, minimum: -90, maximum: 90}
 *       - in: query
 *         name: lon
 *         required: true
 *         schema: {type: number, minimum: -180, maximum: 180}
 *       - in: query
 *         name: hours
 *         required: false
 *         schema: {type: integer, minimum: 1, maximum: 36}
 *         description: >
 *           Hours to return after the current one (12 when left out). Asking
 *           also adds `windSpeedMps`, `precipitationProbability` and
 *           `weatherCode` to each hour.
 *     responses:
 *       200:
 *         description: >
 *           `{configured: false}` without a weather provider; otherwise
 *           `{configured: true, hours}` with the current hour first (empty
 *           when the provider could not answer). Each hour has `time`,
 *           `temperatureCelsius`, `dewPointCelsius` and `humidityPercent`.
 *       400:
 *         description: Missing or impossible coordinates
 *       403:
 *         description: Someone acting for the owner
 */
// GET /api/v2/weather/conditions?lat&lon
router.get('/conditions', async (req, res, next) => {
  try {
    const parsed = weatherConditionsQuerySchema.safeParse(req.query);
    if (!parsed.success || (parsed.data.lat === 0 && parsed.data.lon === 0)) {
      res.status(400).json({ error: 'lat and lon must be a real place.' });
      return;
    }
    const { lat, lon, hours: hoursAhead } = parsed.data;
    // No provider means no request: the place is only ever sent to a server
    // the person (or their admin or family) added on purpose.
    const provider = await resolveWeatherProvider(req.userId);
    if (!provider) {
      const body: WeatherConditionsResponse = { configured: false };
      res.json(body);
      return;
    }
    const hours = await fetchWeatherConditions(
      provider,
      lat,
      lon,
      new Date(),
      hoursAhead
    );
    const body: WeatherConditionsResponse = {
      configured: true,
      hours: hours ?? [],
    };
    res.json(body);
  } catch (error) {
    next(error);
  }
});

export default router;
