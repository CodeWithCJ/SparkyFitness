import { View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';

type PreviewCard =
  | 'activityHeart'
  | 'bodyComposition'
  | 'dailyScoresV2'
  | 'goalProgress'
  | 'liveWorkoutHeartRate'
  | 'muscleMap'
  | 'nextWorkout'
  | 'sleepSnapshot'
  | 'trainingCalendar'
  | 'trainingReadiness'
  | 'weeklyTraining';

type PreviewSettings = Readonly<Record<string, unknown>>;
type Colors = {
  accent: string;
  track: string;
  strength: string;
  running: string;
  protein: string;
  water: string;
  energy: string;
  exercise: string;
  light: string;
  deep: string;
  recovery: string;
  warning: string;
};

const heart =
  'M55 23C38 2 7 14 7 39C7 60 34 80 55 99C76 80 103 60 103 39C103 14 72 2 55 23Z';
const trend = 'M3 22L10 17L16 20L23 10M29 15L35 11L41 6';
const shortTrend = 'M4 13L11 12L17 16L25 8L32 10L41 3';
const figure =
  'M8 3a3 3 0 1 1 6 0a3 3 0 1 1-6 0M8 8h6l4 4 2 10h-3l-2-8v10l2 11h-4l-2-10-2 10H5l2-11V14l-2 8H2l2-10z';

function activityHeart(settings: PreviewSettings, c: Colors) {
  const ringColors = {
    steps: c.accent,
    exerciseMinutes: c.exercise,
    exerciseCalories: c.energy,
  };
  const keys = Object.keys(ringColors) as (keyof typeof ringColors)[];
  const visible = keys.filter((key) => settings[key] !== false);
  visible.sort(
    (a, b) => Number(b === settings.outer) - Number(a === settings.outer)
  );
  return (
    <G transform="translate(9 5) scale(0.35)">
      {visible.map((key, index) => {
        const scale = 1 - index * 0.235;
        const inset = 55 * (1 - scale);
        return (
          <G
            key={key}
            transform={`translate(${inset} ${inset}) scale(${scale})`}
            strokeWidth={8 / scale}
            strokeLinecap="round"
            fill="none"
          >
            <Path d={heart} stroke={c.track} />
            <Path
              testID={`dashboard-preview-heart-${key}`}
              d={heart}
              stroke={ringColors[key]}
              strokeDasharray={[198 - index * 31, 300]}
            />
          </G>
        );
      })}
    </G>
  );
}

function bodyComposition(settings: PreviewSettings, c: Colors) {
  const plots = [
    { key: 'bodyFat', toggle: 'plotBodyFat', color: c.deep, path: trend },
    { key: 'weight', toggle: 'plotWeight', color: c.light, path: shortTrend },
    {
      key: 'muscleMass',
      toggle: 'plotMuscleMass',
      color: c.recovery,
      path: 'M3 24L12 21L19 17L26 19L33 13L41 11',
    },
    {
      key: 'bodyWater',
      toggle: 'plotBodyWater',
      color: c.water,
      path: 'M3 15L11 20L17 13L24 15L31 7L41 10',
    },
  ];
  const primary = plots.find(({ key }) => key === settings.pinned) ?? plots[0]!;
  return (
    <G transform="translate(6 6)">
      <Rect x={3} y={0} width={18} height={5} rx={2} fill={primary.color} />
      <G
        transform="translate(0 6)"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      >
        {plots
          .filter(
            ({ key, toggle }) =>
              key === primary.key || settings[toggle] === true
          )
          .map(({ key, path, color }) => (
            <Path key={key} d={path} stroke={color} />
          ))}
      </G>
      {settings.otherMetrics !== false && (
        <Rect x={3} y={36} width={35} height={2} rx={1} fill={c.track} />
      )}
    </G>
  );
}

function dailyScores(settings: PreviewSettings, c: Colors) {
  const primary =
    settings.primary === 'strain'
      ? c.light
      : settings.primary === 'sleep'
        ? c.deep
        : c.recovery;
  return (
    <G fill="none">
      <Circle cx={22} cy={22} r={13} stroke={c.track} strokeWidth={4} />
      <Circle
        cx={22}
        cy={22}
        r={13}
        stroke={primary}
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={[62, 82]}
        transform="rotate(-90 22 22)"
      />
      <Rect x={18} y={20} width={8} height={4} rx={2} fill={primary} />
      <Path
        d={settings.days === '30' ? 'M40 31l4-7 3 2 3-7' : 'M40 30l4-7 5-4'}
        stroke={primary}
        strokeLinecap="round"
        strokeWidth={2}
      />
    </G>
  );
}

function muscleMap(settings: PreviewSettings, c: Colors) {
  const sideList =
    settings.listMuscles !== false && settings.listPosition !== 'bottom';
  const leftList = sideList && settings.listPosition === 'left';
  const bodyX = leftList ? 17 : 5;
  const front = settings.figure !== 'back';
  const back = settings.figure !== 'front';
  const both = front && back;
  const scale = sideList && both ? 0.68 : 0.84;
  return (
    <G>
      <G transform={`translate(${bodyX + (both ? 0 : 7)} 5) scale(${scale})`}>
        {front && <Path d={figure} fill={c.track} stroke={c.recovery} />}
        {back && (
          <Path
            d={figure}
            transform={front ? 'translate(24 0)' : undefined}
            fill={c.track}
            stroke={c.warning}
          />
        )}
      </G>
      {settings.listMuscles !== false && (
        <G
          transform={
            sideList ? `translate(${leftList ? 5 : 42} 11)` : 'translate(11 39)'
          }
        >
          <Rect
            width={sideList ? 9 : 15}
            height={3}
            rx={1.5}
            fill={c.recovery}
          />
          <Rect
            x={sideList ? 0 : 19}
            y={sideList ? 7 : 0}
            width={sideList ? 7 : 15}
            height={3}
            rx={1.5}
            fill={c.warning}
          />
        </G>
      )}
    </G>
  );
}

function sleepSnapshot(settings: PreviewSettings, c: Colors) {
  const scoreFirst = settings.headline === 'score';
  return (
    <G>
      <Rect
        x={7}
        y={7}
        width={scoreFirst ? 12 : 23}
        height={10}
        rx={3}
        fill={c.deep}
      />
      <Rect
        x={scoreFirst ? 23 : 34}
        y={9}
        width={scoreFirst ? 25 : 14}
        height={6}
        rx={2}
        fill={c.light}
      />
      <Rect x={7} y={22} width={41} height={3} rx={1.5} fill={c.track} />
      {settings.stages !== false &&
        [c.warning, c.light, c.deep, c.water, c.light].map((color, i) => (
          <Rect
            key={i}
            x={7 + i * 8}
            y={34 + [0, 5, 9, 2, 5][i]!}
            width={8}
            height={4}
            rx={1}
            fill={color}
          />
        ))}
    </G>
  );
}

function calendar(settings: PreviewSettings, c: Colors) {
  const sport = settings.sport === 'running' ? c.running : c.strength;
  return (
    <G>
      <Rect
        x={7}
        y={6}
        width={42}
        height={34}
        rx={4}
        stroke={sport}
        strokeWidth={2}
        fill="none"
      />
      <Path
        d="M7 15h42M16 3v6m24-6v6"
        stroke={sport}
        strokeWidth={2}
        strokeLinecap="round"
      />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Circle
          key={i}
          cx={14 + (i % 3) * 14}
          cy={22 + Math.floor(i / 3) * 10}
          r={2.2}
          fill={
            i === 1 && settings.sessions !== 'planned'
              ? c.recovery
              : i === 4 && settings.sessions !== 'completed'
                ? sport
                : c.track
          }
        />
      ))}
      {settings.weeklyTotal !== false && (
        <Rect x={32} y={44} width={15} height={2} rx={1} fill={sport} />
      )}
    </G>
  );
}

function artwork(key: PreviewCard, settings: PreviewSettings, c: Colors) {
  switch (key) {
    case 'activityHeart':
      return activityHeart(settings, c);
    case 'bodyComposition':
      return bodyComposition(settings, c);
    case 'dailyScoresV2':
      return dailyScores(settings, c);
    case 'goalProgress': {
      const color =
        settings.metric === 'protein'
          ? c.protein
          : settings.metric === 'water'
            ? c.water
            : c.accent;
      return (
        <G>
          <Rect x={7} y={12} width={24} height={8} rx={2} fill={color} />
          <Rect x={35} y={15} width={13} height={4} rx={2} fill={c.track} />
          <Rect x={7} y={27} width={41} height={6} rx={3} fill={c.track} />
          <Rect x={7} y={27} width={29} height={6} rx={3} fill={color} />
        </G>
      );
    }
    case 'liveWorkoutHeartRate':
      return (
        <G>
          <Path
            d="M6 22h8l5-8 7 16 6-13 3 5h14"
            fill="none"
            stroke={c.accent}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {settings.zone !== false && (
            <Rect
              x={36}
              y={8}
              width={13}
              height={5}
              rx={2.5}
              fill={c.warning}
            />
          )}
          {settings.context !== false && (
            <Rect x={7} y={37} width={35} height={3} rx={1.5} fill={c.track} />
          )}
        </G>
      );
    case 'muscleMap':
      return muscleMap(settings, c);
    case 'nextWorkout': {
      const color = settings.sport === 'running' ? c.running : c.strength;
      return (
        <G>
          <Rect x={6} y={9} width={15} height={18} rx={4} fill={color} />
          <Rect x={25} y={9} width={25} height={5} rx={2} fill={color} />
          <Rect x={25} y={19} width={18} height={3} rx={1.5} fill={c.track} />
          <Rect x={25} y={28} width={13} height={4} rx={2} fill={color} />
          {settings.completedSessions !== false && (
            <Rect x={6} y={38} width={43} height={3} rx={1.5} fill={c.track} />
          )}
        </G>
      );
    }
    case 'sleepSnapshot':
      return sleepSnapshot(settings, c);
    case 'trainingCalendar':
      return calendar(settings, c);
    case 'trainingReadiness':
      return (
        <G>
          <Path
            d="M6 19C6 10 12 6 21 7s14 6 14 14-7 13-15 13S6 28 6 19Z"
            fill={c.recovery}
          />
          <Path
            d="M13 18q2-3 4 0m7 0q2-3 4 0m-12 5q5 7 10 0"
            fill="none"
            stroke={c.track}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <Rect x={39} y={11} width={11} height={7} rx={2} fill={c.recovery} />
          {settings.factors !== false && (
            <Rect x={37} y={25} width={13} height={3} rx={1.5} fill={c.track} />
          )}
          {settings.form === true && (
            <Rect x={10} y={39} width={31} height={3} rx={1.5} fill={c.track} />
          )}
        </G>
      );
    case 'weeklyTraining': {
      const heights =
        settings.weeks === '8'
          ? [10, 17, 15, 23, 12, 19, 26, 16]
          : [14, 24, 19, 29];
      const step = 43 / heights.length;
      return (
        <G>
          {heights.map((height, index) => {
            const bar =
              settings.chartBy === 'sessions'
                ? Math.round(height / 5) * 5
                : height;
            const x = 7 + index * step;
            return (
              <G key={index}>
                <Rect
                  x={x}
                  y={37 - bar}
                  width={step - 2}
                  height={bar}
                  rx={1}
                  fill={settings.sport === 'running' ? c.running : c.strength}
                />
                {settings.sport === 'all' && (
                  <Rect
                    x={x}
                    y={37 - bar}
                    width={step - 2}
                    height={Math.ceil(bar / 3)}
                    rx={1}
                    fill={c.running}
                  />
                )}
              </G>
            );
          })}
          <Path
            d="M6 39h45"
            stroke={c.track}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </G>
      );
    }
  }
}

export default function createPreview(key: PreviewCard, tone: string) {
  return function CardPreview({ settings }: { settings: PreviewSettings }) {
    const [
      accent,
      track,
      strength,
      running,
      protein,
      water,
      energy,
      exercise,
      light,
      deep,
      recovery,
      warning,
    ] = useCSSVariable([
      `--color-${tone}`,
      '--color-progress-track',
      '--color-sport-strength',
      '--color-sport-running',
      '--color-macro-protein',
      '--color-hydration',
      '--color-active-energy',
      '--color-exercise',
      '--color-cat-blue',
      '--color-cat-violet',
      '--color-cat-green',
      '--color-icon-warning',
    ]) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const colors = {
      accent,
      track,
      strength,
      running,
      protein,
      water,
      energy,
      exercise,
      light,
      deep,
      recovery,
      warning,
    };
    return (
      <View
        className="flex-1 rounded-lg border border-border-subtle bg-surface overflow-hidden"
        importantForAccessibility="no-hide-descendants"
      >
        <View
          className="absolute inset-0"
          style={{ backgroundColor: accent, opacity: 0.13 }}
        />
        <Svg
          testID={`dashboard-preview-${key}`}
          width="100%"
          height="100%"
          viewBox="0 0 56 56"
        >
          {settings.showTitle === true && (
            <Rect
              testID="dashboard-preview-title"
              x={7}
              y={5}
              width={24}
              height={3}
              rx={1.5}
              fill={accent}
            />
          )}
          <G transform={`translate(0 ${settings.showTitle === true ? 8 : 5})`}>
            {artwork(key, settings, colors)}
          </G>
        </Svg>
      </View>
    );
  };
}
