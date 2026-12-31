import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useCSSVariable } from 'uniwind';
import type {
  RunWindow,
  RunWindowRain,
  TemperatureUnit,
} from '@workspace/shared';
import Icon from '../Icon';
import { usePreferences } from '../../hooks/usePreferences';
import { useRunWindow, type RunWindowAnswer } from '../../hooks/useRunWindow';
import { useTemperatureUnit } from '../../hooks/useTemperatureUnit';
import { formatDateToTimeLabel } from '../../utils/entryTimeDisplay';
import { degrees } from './HeatPaceCard';

/** At or below this, rain is as likely to fall as snow. */
const SNOW_BELOW_CELSIUS = 2;

const rainWords = (
  t: TFunction,
  rain: RunWindowRain,
  celsius: number
): string | null => {
  const mixed = celsius <= SNOW_BELOW_CELSIUS;
  switch (rain) {
    case 'dry':
      return t('runWindow.rain.dry', { defaultValue: 'dry' });
    case 'possible':
      return mixed
        ? t('runWindow.rain.possibleCold', {
            defaultValue: 'chance of rain or snow',
          })
        : t('runWindow.rain.possible', { defaultValue: 'chance of rain' });
    case 'likely':
      return mixed
        ? t('runWindow.rain.likelyCold', {
            defaultValue: 'rain or snow likely',
          })
        : t('runWindow.rain.likely', { defaultValue: 'rain likely' });
    default:
      return null;
  }
};

function leastBadTrouble(
  t: TFunction,
  window: Extract<RunWindow, { kind: 'leastBad' }>
): string {
  switch (window.issue) {
    case 'heat':
      return window.allDay
        ? t('runWindow.trouble.hotAllDay', { defaultValue: 'Hot all day.' })
        : t('runWindow.trouble.hot', { defaultValue: 'Hot.' });
    case 'rain':
      if (window.temperatureCelsius <= SNOW_BELOW_CELSIUS) {
        return window.allDay
          ? t('runWindow.trouble.wetColdAllDay', {
              defaultValue: 'Rain or snow likely all day.',
            })
          : t('runWindow.trouble.wetCold', {
              defaultValue: 'Rain or snow likely.',
            });
      }
      return window.allDay
        ? t('runWindow.trouble.wetAllDay', {
            defaultValue: 'Rain likely all day.',
          })
        : t('runWindow.trouble.wet', { defaultValue: 'Rain likely.' });
    case 'wind':
      return window.allDay
        ? t('runWindow.trouble.windyAllDay', {
            defaultValue: 'Windy all day.',
          })
        : t('runWindow.trouble.windy', { defaultValue: 'Windy.' });
    case 'cold':
      return window.allDay
        ? t('runWindow.trouble.coldAllDay', {
            defaultValue: 'Cold all day.',
          })
        : t('runWindow.trouble.cold', { defaultValue: 'Cold.' });
  }
}

/** The one line: when to run, and why. */
function headline(
  t: TFunction,
  { day, window }: RunWindowAnswer,
  clock: (iso: string) => string,
  unit: TemperatureUnit
): string {
  let line: string;
  if (window.kind === 'anyTime') {
    line =
      day === 'tomorrow'
        ? t('runWindow.anyTimeTomorrow', {
            defaultValue: 'Any time tomorrow morning is fine.',
          })
        : t('runWindow.anyTimeToday', {
            defaultValue: 'Any time today is fine.',
          });
    return line;
  }
  if (window.kind === 'best') {
    const temperature = degrees(t, window.temperatureCelsius, unit);
    const rain = rainWords(t, window.rain, window.temperatureCelsius);
    line = t('runWindow.best', {
      start: clock(window.start),
      end: clock(window.end),
      details: rain ? `${temperature}, ${rain}` : temperature,
      defaultValue: 'Best at {{start}} to {{end}}: {{details}}.',
    });
  } else {
    line = t('runWindow.leastBad', {
      trouble: leastBadTrouble(t, window),
      start: clock(window.start),
      defaultValue: '{{trouble}} {{start}} is the least bad.',
    });
    if (window.tooHot) {
      line = `${line} ${t('runWindow.treadmill', {
        defaultValue: 'Too hot for pace targets: a treadmill is an option.',
      })}`;
    } else if (window.issue === 'heat') {
      line = `${line} ${t('runWindow.paceEases', {
        defaultValue: 'Pace targets will ease.',
      })}`;
    }
  }
  return day === 'tomorrow'
    ? t('runWindow.tomorrow', { line, defaultValue: 'Tomorrow: {{line}}' })
    : line;
}

/**
 * Best time to run: one line on a run day, with the hours behind it on a tap.
 * Renders nothing on rest days, or with no weather provider, place or answer.
 */
const RunWindowCard: React.FC<{
  /** The Record screen is about a run now, not tomorrow's. */
  todayOnly?: boolean;
  className?: string;
}> = ({ todayOnly, className }) => {
  const { t } = useTranslation();
  const answer = useRunWindow({ todayOnly });
  const unit = useTemperatureUnit();
  const { preferences } = usePreferences();
  const [open, setOpen] = useState(false);
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  if (!answer) return null;
  const clock = (iso: string) =>
    formatDateToTimeLabel(new Date(iso), preferences?.time_format);
  const line = headline(t, answer, clock, unit);
  return (
    <View
      className={`bg-surface rounded-xl p-4 shadow-sm ${className ?? ''}`}
      testID="run-window-card"
    >
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={line}
        accessibilityState={{ expanded: open }}
        className="flex-row items-center"
      >
        <Icon name="clock" size={16} color={accent || '#3B82F6'} />
        <Text className="text-text-primary text-sm font-semibold flex-1 ml-2 mr-2">
          {line}
        </Text>
        <Icon
          name={open ? 'chevron-down' : 'chevron-forward'}
          size={14}
          color={accent || '#3B82F6'}
        />
      </Pressable>
      {open ? (
        <View className="mt-3 pt-2 border-t border-border-subtle">
          {answer.window.hours.map((hour) => (
            <View key={hour.time} className="flex-row py-1">
              <Text className="text-text-secondary text-sm w-24">
                {clock(hour.time)}
              </Text>
              <Text className="text-text-primary text-sm w-16">
                {degrees(t, hour.temperatureCelsius, unit)}
              </Text>
              <Text className="text-text-secondary text-sm flex-1">
                {[
                  rainWords(t, hour.rain, hour.temperatureCelsius),
                  hour.dark
                    ? t('runWindow.dark', { defaultValue: 'dark' })
                    : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </Text>
            </View>
          ))}
          <Text className="text-text-muted text-xs mt-2">
            {t('runWindow.notSafety', {
              defaultValue:
                'A convenience, not a safety forecast. Check official warnings.',
            })}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

export default RunWindowCard;
