const cards = [
  { id: 'activity', title: 'Activity Heart', compact: [2,2], expanded: [4,3], color: 'exercise', group: 'Activity & measurements', states: ['Missing goals'], settings: { Steps: true, 'Exercise minutes': true, 'Exercise calories': true, 'Outer ring': ['Steps', 'Exercise minutes', 'Exercise calories'], 'Weekly history': true } },
  { id: 'body', title: 'Body Composition', compact: [2,2], expanded: [4,3], color: 'cat-violet', group: 'Activity & measurements', states: ['No pinned reading'], settings: { 'Pinned metric': ['Body fat', 'Weight', 'Muscle mass', 'Body water'], 'History (days)': ['30', '7', '90'], 'Other metrics': true, 'Plot weight': false, 'Plot body fat': false, 'Plot muscle mass': false, 'Plot body water': false } },
  { id: 'live', title: 'Live Workout Heart Rate', compact: [2,1], expanded: [4,2], color: 'heart-rate', group: 'Training', states: ['Strength session', 'Paused', 'Waiting for heart rate', 'Stale reading', 'Idle'], settings: { Zone: true, 'Workout context': true, 'Idle view': ['No active workout', 'Latest synced reading'] } },
  { id: 'next', title: 'Next Workout', compact: [2,2], expanded: [4,3], color: 'sport-strength', group: 'Training', states: ['Nothing scheduled', 'Historical day'], settings: { Sport: ['All', 'Strength', 'Running'], 'Completed sessions': true } },
  { id: 'muscle', title: 'Muscle Map', compact: [2,2], expanded: [4,3], color: 'icon-success', group: 'Training', states: ['No working sets'], settings: { 'History (days)': ['7', '30', '90'], 'Body view': ['Both', 'Front', 'Back'], 'List muscles': true, 'List position': ['Bottom', 'Left', 'Right'] } },
  { id: 'calendar', title: 'Training Calendar', compact: [4,2], expanded: [4,4], color: 'sport-running', group: 'Training', states: ['No sessions'], settings: { Sport: ['All', 'Strength', 'Running'], Sessions: ['Both', 'Planned', 'Completed'], 'Weekly total': true } },
  { id: 'readiness', title: 'Training Readiness', compact: [2,2], expanded: [4,3], color: 'icon-success', group: 'Training', states: ['Moderate', 'Low', 'Learning', 'Missing overnight data'], settings: { 'Factor breakdown': true, 'Form context': false } },
  { id: 'weekly', title: 'Weekly Training', compact: [2,2], expanded: [4,3], color: 'sport-strength', group: 'Training', states: ['No training plan', 'Missing durations'], settings: { Weeks: ['4', '8'], 'Chart by': ['Minutes', 'Sessions'], Sport: ['All', 'Strength', 'Running'] } },
  { id: 'goal', title: 'Goal Progress', compact: [2,1], expanded: [4,2], color: 'calories', group: 'Nutrition & recovery', states: ['No goal', 'Over target'], settings: { Metric: ['Calories', 'Protein', 'Water'] } },
  { id: 'sleep', title: 'Sleep Snapshot', compact: [2,2], expanded: [4,3], color: 'cat-violet', group: 'Nutrition & recovery', states: ['No stages', 'Duration unavailable', 'No sleep logged'], settings: { 'Show first': ['Duration', 'Score'], 'Sleep stages': true } },
  { id: 'scores', title: 'Daily Scores', compact: [2,2], expanded: [4,3], color: 'cat-green', group: 'Nutrition & recovery', states: ['Missing sleep score', 'No scores yet'], settings: { 'Primary score': ['Recovery', 'Strain', 'Sleep'], 'History (days)': ['7', '30'] } },
];

const options = Object.fromEntries(cards.map(card => [card.id, Object.fromEntries(
  Object.entries({ 'Show title': card.id !== 'scores', ...card.settings }).map(([label, initial]) => [label, Array.isArray(initial) ? initial[0] : initial])
)]));
let selected = 'activity';
let scenario = 'Typical';
let calendarDay = 16;
let selectedMuscle;

const byId = id => document.getElementById(id);
const value = (number, unit = '') => `<div class="value">${number}${unit ? ` <span class="unit">${unit}</span>` : ''}</div>`;
const caption = text => `<div class="caption">${text}</div>`;
const dot = tone => `<i class="dot" style="--tone:var(--${tone})" aria-hidden="true"></i>`;
const badge = (text, tone = '') => `<span class="badge ${tone}">${text}</span>`;
const link = text => `<span class="link">${text} ›</span>`;
const ring = (levels, size, center = '') => `<div class="ring-set" ${typeof center === 'number' ? '' : 'aria-hidden="true"'} style="--dim:${size}px">${levels.map(([tone, percent], i) =>
  `<i class="ring" style="--tone:var(--${tone});--amount:${percent}%;--inset:${i * 12}px;--stroke:${levels.length > 1 ? 8 : 7}px"></i>`
).join('')}<span class="ring-center">${center}</span></div>`;
const heartProgress = (levels, size) => `<svg class="activity-heart" width="${size}" height="${size}" viewBox="0 0 110 110" aria-hidden="true">
  ${levels.map(([tone, percent], i) => {
    const factor = 1 - .24 * i;
    const inset = 55 * (1 - factor);
    const path = 'M55 23 C38 2 7 14 7 39 C7 60 34 80 55 99 C76 80 103 60 103 39 C103 14 72 2 55 23 Z';
    return `<g transform="translate(${inset} ${inset}) scale(${factor})" fill="none" stroke-width="${8 / factor}" stroke-linecap="round">
      <path d="${path}" stroke="var(--progress-track)"/>
      ${percent ? `<path d="${path}" stroke="var(--${tone})" pathLength="100" stroke-dasharray="${percent} 100"/>` : ''}
    </g>`;
  }).join('')}</svg>`;
const track = (color, percent) => `<div class="track" aria-hidden="true"><i style="--tone:var(--${color});--amount:${Math.min(percent, 100)}%"></i></div>`;
const line = (series, color, label, height = 43) =>
  `<canvas class="chart" role="img" aria-label="${label}" style="--height:${height}px" data-color="${color}" data-values="${series.join(',')}"></canvas>`;
const bars = (columns, height = 43) => `<div class="bars" style="--bar-height:${height}px">${columns.map(([label, segments]) =>
  `<div class="bar-day"><div class="bar-track">${segments.map(([color, amount]) => `<i style="--tone:var(--${color});--amount:${amount}%"></i>`).join('')}</div>${caption(label)}</div>`
).join('')}</div>`;
const row = (label, detail) => `<div class="split">${caption(label)}<span class="ink">${detail}</span></div>`;
const note = (title, detail = '') => `<div class="empty-note"><strong>${title}</strong>${detail ? caption(detail) : ''}</div>`;
const sports = { Strength: 'sport-strength', Running: 'sport-running' };
const calendarIcon = (sport, color) => `<i class="calendar-icon ${sport.toLowerCase()}" style="--marker:var(--${color})" aria-hidden="true"></i>`;
const weekLabels = ['M','T','W','T','F','S','S'];
const sessions = {
  2: ['Strength', 'Upper Body A', 'Completed', '45 min'],
  4: ['Running', 'Tempo run', 'Completed', '35 min'],
  7: ['Strength', 'Lower Body A', 'Completed', '50 min'],
  9: ['Running', 'Easy run', 'Completed', '32 min'],
  12: ['Running', 'Long run', 'Completed', '55 min'],
  14: ['Running', 'Easy run', 'Completed', '32 min'],
  16: ['Strength', 'Upper Body A', 'Planned', '6 exercises'],
  18: ['Running', 'Tempo run', 'Planned', '35 min'],
  20: ['Strength', 'Lower Body B', 'Planned', '5 exercises'],
  22: ['Running', 'Easy run', 'Planned', '30 min'],
  24: ['Strength', 'Upper Body B', 'Planned', '5 exercises'],
  27: ['Running', 'Long run', 'Planned', '55 min'],
};

function activity(layout, settings, state) {
  const metrics = [
    ['Steps', '8,420', '10,000', 'accent-primary', 84],
    ['Exercise minutes', '42 min', '60 min', 'exercise', 70],
    ['Exercise calories', '286 kcal', '', 'active-energy', 0],
  ].filter(([label]) => settings[label]);
  metrics.sort(([a], [b]) => Number(b === settings['Outer ring']) - Number(a === settings['Outer ring']));
  if (!metrics.length) return note('No metrics visible', 'Choose metrics in Card settings');
  const levels = metrics.map(([, , , tone, amount]) => [tone, state === 'Missing goals' ? 0 : amount]);
  const legend = metrics.map(([label, amount, goal, tone]) => row(`${dot(tone)} ${label}`, `${amount}${goal && state !== 'Missing goals' ? ` <span class="caption">/ ${goal}</span>` : ''}`)).join('');
  if (!layout.wide) return `<div class="activity-compact">${heartProgress(levels, 122)}<div class="activity-primary"><strong>${metrics[0][1]}</strong>${caption(metrics[0][0])}</div></div>`;
  return `<div class="split">${heartProgress(levels, layout.full ? 105 : 82)}<div class="list" style="flex:1">${legend}</div></div>
    ${layout.full && settings['Weekly history'] ? `<div class="push rule">${caption(`Last 7 days · ${metrics[0][0]}`)}${bars(weekLabels.map((_, i) => [['T','F','S','S','M','T','W'][i], [[metrics[0][3], [60,82,0,66,92,42,84][i]]]]))}</div>` : ''}`;
}

function body(layout, settings, state) {
  const values = {
    'Body fat': ['21.4','%', 'Dec 15', '−0.8 percentage points', [22.2,22,null,21.8,21.6,21.4]],
    Weight: ['74.2','kg', 'Dec 16', '−0.5 kg', [74.7,74.9,null,74.6,74.4,74.2]],
    'Muscle mass': ['55.8','kg', 'Dec 15', '+0.4 kg', [55.4,55.6,null,55.7,55.7,55.8]],
    'Body water': ['54.6','%', 'Dec 13', '+0.4 percentage points', [54.2,54.2,null,54.4,54.5,54.6]],
  };
  const metric = settings['Pinned metric'];
  if (state === 'No pinned reading') return note(metric, 'No reading · Log measurement');
  const [amount, unit, date, change] = values[metric];
  const days = settings['History (days)'];
  const forPeriod = trend => days === '7' ? trend.slice(2) : days === '90' ? [trend[0],null,...trend] : trend;
  const palette = { 'Body fat': 'cat-violet', Weight: 'cat-blue', 'Muscle mass': 'cat-green', 'Body water': 'hydration' };
  const labels = [metric, ...Object.keys(values).filter(label => label !== metric && settings[`Plot ${label.toLowerCase()}`])];
  const mixed = labels.length > 1;
  const plots = labels.map(label => {
    const readings = forPeriod(values[label][4]);
    const baseline = readings.find(reading => reading !== null);
    return { color: palette[label], points: mixed ? readings.map(reading => reading === null ? null : (reading / baseline - 1) * 100) : readings };
  });
  const chart = `<canvas class="chart" role="img" aria-label="${labels.join(', ')} · ${mixed ? 'percent change from first reading' : 'measurement trend'}" style="--height:${layout.full ? 48 : 32}px" data-plots='${JSON.stringify(plots)}'></canvas>`;
  const items = Object.entries(values).filter(([label]) => label !== metric);
  return `${caption(`${metric} · ${date}`)}${value(amount, unit)}
    <div class="push">${chart}${mixed ? caption(`% change · ${labels.map(label => `${dot(palette[label])} ${layout.wide ? label : ({ 'Body fat': 'Fat', 'Body water': 'Water', 'Muscle mass': 'Muscle' }[label] ?? label)}`).join(' ')}`) : layout.wide ? caption(`Last ${days} days · ${change}`) : ''}</div>
    ${layout.full && settings['Other metrics'] ? `<div class="list rule">${items.map(([label, [number, u, d]]) => row(`${label} · ${d}`, `${number} ${u}`)).join('')}</div>` : ''}`;
}

function live(layout, settings, state) {
  if (state === 'Idle') {
    return settings['Idle view'] === 'Latest synced reading'
      ? `${value(72, 'BPM')}${caption('Synced at 08:42')}${layout.wide ? link('Heart Rate report') : ''}`
      : note('No active workout');
  }
  if (state === 'Waiting for heart rate' || state === 'Stale reading')
    return note('Waiting for heart rate', layout.wide ? 'Easy run · Live session' : '');
  const strength = state === 'Strength session';
  return `<div class="split">${value(strength ? 128 : 148, 'BPM')}<span aria-hidden="true" class="pulse-heart ${state === 'Paused' ? '' : 'beating'}" style="--beat:${60 / (strength ? 128 : 148)}s">♥</span>${settings.Zone && layout.wide ? badge(strength ? 'Zone 2' : 'Zone 3') : ''}</div>
    ${!layout.wide ? caption(state === 'Paused' ? 'Paused' : !settings.Zone ? 'Live' : strength ? 'Live · Zone 2' : 'Live · Zone 3') : ''}
    ${layout.wide && settings['Workout context'] ? `<div class="list rule">${row(strength ? 'Upper Body A' : 'Easy run', '18:42 elapsed')}${row(strength ? 'Bench press' : '3.2 km', strength ? 'Set 2 of 4' : '5:50 / km')}</div>` : ''}
    ${layout.wide ? `<div class="push">${link('Return to workout')}</div>` : ''}`;
}

function next(layout, settings, state) {
  const history = state === 'Historical day';
  const days = history ? [14,16,18] : [16,18,20];
  const matching = days.filter(day => {
    const [sport, , status] = sessions[day];
    return (settings.Sport === 'All' || settings.Sport === sport) && (settings['Completed sessions'] || status !== 'Completed');
  });
  if (state === 'Nothing scheduled' || !matching.length) return note('Nothing scheduled', 'Open Training Calendar');
  const [sport, title, status, detail] = sessions[matching[0]];
  if (layout.wide) {
    const action = history ? 'Session details' : sport === 'Strength' ? 'Start workout' : 'View run program';
    return `<div class="workout-hero">
      <span class="workout-glyph">${calendarIcon(sport, sports[sport])}</span>
      <div class="stack">${caption(`Dec ${matching[0]} · ${status}`)}<strong>${title}</strong>${caption(`${sport} · ${detail}`)}${link(action)}</div>
    </div>
    ${layout.full ? `<div class="workout-upcoming">${caption('Upcoming')}${matching.length === 1 ? caption('No more sessions in this window') : matching.slice(1).map(day => {
      const [nextSport, name, , info] = sessions[day];
      return `<div class="upcoming-row">${calendarIcon(nextSport, sports[nextSport])}<div class="stack"><strong>${name}</strong>${caption(`${nextSport} · ${info}`)}</div>${caption(`Dec ${day}`)}</div>`;
    }).join('')}</div>` : ''}`;
  }
  return `<div>${badge(status === 'Completed' ? 'Completed' : matching[0] === 16 ? 'Today' : `Dec ${matching[0]}`, status === 'Completed' ? 'good' : '')}</div>
    <div class="stack"><strong>${title}</strong>${caption(`${sport} · ${detail}`)}</div>
    <div>${link(history ? 'Session details' : sport === 'Strength' ? 'Start workout' : 'View run program')}</div>
    `;
}

const muscleCounts = { quadriceps: 14, chest: 9, lats: 12, glutes: 7 };
const muscleNames = { quadriceps: 'Quadriceps', chest: 'Chest', lats: 'Lats', glutes: 'Glutes' };

function muscle(layout, settings, state) {
  const empty = state === 'No working sets';
  const sides = settings['Body view'] === 'Both' ? ['Front', 'Back'] : [settings['Body view']];
  const frontMuscles = ['quadriceps', 'chest'];
  const visible = sides.length === 2 ? Object.keys(muscleNames) :
    Object.keys(muscleNames).filter(key => frontMuscles.includes(key) === (sides[0] === 'Front'));
  const chosen = visible.includes(selectedMuscle) ? selectedMuscle : visible[0];
  const days = Number(settings['History (days)']);
  const setsFor = key => muscleCounts[key] * (days === 7 ? 1 : days === 30 ? 4 : 11);
  const position = settings['List position'].toLowerCase();
  const showList = settings['List muscles'] && !empty;
  const figures = `<div class="figures" style="--figure-height:${layout.full ? (showList && position === 'bottom' ? 119 : 151) : layout.wide ? 64 : showList && position === 'bottom' ? 64 : 94}px">${sides.map(side =>
    `<div><canvas class="muscle" role="img" aria-label="${side} muscle map" data-side="${side}" data-empty="${empty}" data-muscle="${chosen}"></canvas>${layout.wide ? caption(side) : ''}</div>`
  ).join('')}</div>`;
  const list = showList ? `<div class="muscle-controls" aria-label="Select a muscle">${visible.map(key =>
    `<button type="button" class="badge" data-muscle-pick="${key}" aria-label="${muscleNames[key]}, ${setsFor(key)} sets" aria-pressed="${key === chosen}"><span>${!layout.wide && key === 'quadriceps' ? 'Quads' : muscleNames[key]}</span><strong aria-hidden="true">${setsFor(key)}</strong></button>`
  ).join('')}</div>` : '';
  return `${layout.full ? caption(`Last ${days} days · Working sets`) : ''}
    <div class="muscle-layout list-${showList ? position : 'hidden'}">${figures}${list}</div>
    ${empty ? caption('No mapped working sets') : showList && layout.full ? caption(`${muscleNames[chosen]} · ${setsFor(chosen)} sets`) : ''}`;
}

function calendar(layout, settings, state) {
  const match = day => {
    const item = sessions[day];
    return state !== 'No sessions' && item &&
      (settings.Sport === 'All' || settings.Sport === item[0]) &&
      (settings.Sessions === 'Both' || settings.Sessions === item[2]) ? item : null;
  };
  const month = layout.full;
  const days = month ? [0, ...Array.from({ length: 31 }, (_, i) => i + 1)] : Array.from({ length: 7 }, (_, i) => i + 14);
  const picked = match(calendarDay);
  const completed = [14,15,16,17,18,19,20].filter(day => match(day)?.[2] === 'Completed').length;
  return `<div class="split"><strong>${month ? 'December 2026' : 'Dec 14–20'}</strong>${!month && settings['Weekly total'] ? caption(`${completed} completed`) : ''}</div>
    <div class="calendar" style="--day-height:${month ? 32 : 30}px">${weekLabels.map(label => caption(label)).join('')}
      ${days.map(day => {
        if (!day) return '<span></span>';
        const item = match(day);
        return `<button type="button" data-day="${day}" aria-pressed="${day === calendarDay}" aria-label="December ${day}${item ? `, ${item[0]} ${item[2].toLowerCase()}` : ''}">${day}${item ? calendarIcon(item[0], item[2] === 'Completed' ? 'icon-success' : 'text-muted') : '<i class="calendar-icon" aria-hidden="true"></i>'}</button>`;
      }).join('')}
    </div>
    ${month ? `<div class="split rule"><span class="caption">${calendarIcon('Strength', 'text-secondary')} Strength &nbsp; ${calendarIcon('Running', 'text-secondary')} Running &nbsp; ${dot('icon-success')} Done</span>${settings['Weekly total'] ? caption(`${completed} this week`) : ''}</div>` : ''}
    ${layout.rows > 1 ? `<div class="calendar-detail">${row(`Dec ${calendarDay} · ${picked ? picked[2] : 'No sessions'}`, picked ? picked[1] : '—')}</div>` : ''}`;
}

function readiness(layout, settings, state) {
  if (state === 'Learning' || state === 'Missing overnight data')
    return note(state === 'Learning' ? 'Learning your baseline' : 'Waiting for overnight data', 'Today');
  const score = state === 'Low' ? 39 : state === 'Moderate' ? 65 : 82;
  const guide = score < 50 ? 'Easy day or rest' : score < 75 ? 'Normal session' : 'Ready for a hard session';
  const tone = score < 75 ? 'icon-warning' : 'icon-success';
  const mood = score < 50 ? 'rest' : score < 75 ? 'steady' : 'ready';
  const silhouette = {
    ready: 'M12 41C12 23 25 12 43 13C62 14 74 28 72 46C70 63 59 74 41 74C23 74 12 62 12 41Z',
    steady: 'M14 37C14 21 25 14 39 15L56 17C68 19 74 27 73 42L71 53C69 66 59 72 45 71L29 69C17 67 11 58 13 46Z',
    rest: 'M10 48C10 35 18 27 29 24C39 21 45 25 52 25C63 26 74 34 74 47C74 61 63 68 43 68C23 68 10 61 10 48Z',
  }[mood];
  const expression = {
    ready: 'M28 42q4-6 8 0m13 0q4-6 8 0M36 51q7 9 14 0',
    steady: 'M31 40v3m22-3v3M37 53h10',
    rest: 'M27 45q5 4 10 0m11 0q5 4 10 0M40 56a3 2 0 1 0 6 0a3 2 0 1 0-6 0',
  }[mood];
  const face = `<svg class="readiness-face" viewBox="0 0 86 86" aria-hidden="true"><path class="face-back" d="${silhouette}" transform="translate(0 5)"/><path class="face-fill" d="${silhouette}"/><path class="face-expression" d="${expression}"/><path class="face-shine" d="M75 10v12m-6-6h12M8 61v8m-4-4h8"/></svg>`;
  const gauge = `<div class="readiness-hero mood-${mood}">${face}<div class="readiness-copy">${caption('Today')}${value(score, '/100')}<strong>${guide}</strong></div></div>`;
  const factorRows = [row('Overnight HRV', '58 ms / 54 ms'), row('Resting heart rate', '49 / 52 BPM'), row('Recent sleep', '7 h 42 m / 7 h 20 m')].join('');
  return `${gauge}
    ${layout.full && settings['Factor breakdown'] ? `<div class="list rule">${caption('Overnight signals · personal baseline')}${factorRows}</div>` : ''}
    ${layout.full && settings['Form context'] ? `<div class="split push rule">${caption('Fitness 42')}${caption('Fatigue 47')}${caption('Form −5')}</div>` : ''}`;
}

function weekly(layout, settings, state) {
  const all = settings.Sport === 'All';
  const running = settings.Sport === 'Running';
  const noPlan = state === 'No training plan';
  const completed = all ? 1 : running ? 1 : 0;
  const planned = all ? 4 : 2;
  const extra = running ? 0 : 1;
  const minutes = all ? 72 : running ? 32 : 40;
  const weeks = Number(settings.Weeks);
  const missing = state === 'Missing durations';
  const amounts = settings['Chart by'] === 'Sessions' ? [34,20,43,32,49,39,55,22] : [30,26,40,36,49,41,52,19];
  const chart = amounts.slice(-weeks).map((amount, i) => {
    const segments = [];
    if (!running) segments.push(['sport-strength', missing && settings['Chart by'] === 'Minutes' && i === weeks - 1 ? 0 : amount]);
    if (all || running) segments.push(['sport-running', amount * .72]);
    return [i === weeks - 1 ? 'Dec 14' : `−${weeks - i - 1}w`, segments];
  });
  return `${caption('Dec 14–20 · In progress')}${value(noPlan ? completed + extra : `${completed} / ${planned}`, noPlan ? 'logged' : 'completed')}
    <div class="split">${caption(missing ? 'Minutes incomplete' : `${minutes} min`)}${!noPlan && extra && layout.wide ? caption(`+${extra} extra session`) : ''}</div>
    ${layout.full ? `<div class="push rule">${caption(`Last ${weeks} weeks · ${settings['Chart by']}`)}${bars(chart, 72)}<div class="split">${!running ? caption(`${dot('sport-strength')} Strength`) : ''}${all || running ? caption(`${dot('sport-running')} Running`) : ''}</div></div>` : ''}`;
}

function goal(layout, settings, state) {
  const [normal, target, over, unit, tone] = {
    Calories: [1642,2100,2250,'kcal','calories'],
    Protein: [104,140,151,'g','macro-protein'],
    Water: [1600,2300,2490,'ml','hydration'],
  }[settings.Metric];
  const amount = state === 'Over target' ? over : normal;
  const percent = state === 'No goal' ? 0 : Math.round(amount / target * 100);
  const remaining = state === 'No goal' ? 'No goal set' : amount > target ? `${amount-target} ${unit} over target` : `${target-amount} ${unit} remaining`;
  return layout.wide && layout.rows > 1
    ? `<div class="split push">${ring([[tone, Math.min(percent, 100)]], 95, percent ? `${percent}%` : '—')}<div class="stack" style="flex:1">${caption(settings.Metric)}${value(amount.toLocaleString('en'), unit)}${caption(state === 'No goal' ? remaining : `Target ${target.toLocaleString('en')} ${unit}`)}${state === 'No goal' ? '' : `<strong>${remaining}</strong>`}</div></div>`
    : `<div class="split">${value(amount.toLocaleString('en'), unit)}${layout.wide ? caption(remaining) : state === 'No goal' ? '' : badge(settings.Metric)}</div>${state === 'No goal' ? caption(`${settings.Metric} · No goal`) : track(tone, percent)}`;
}

function sleep(layout, settings, state) {
  if (state === 'No sleep logged') return note('No sleep logged', 'Night ending Dec 16');
  const durationKnown = state !== 'Duration unavailable';
  const durationFirst = durationKnown && settings['Show first'] === 'Duration';
  const stages = [
    [6,0,'icon-warning'],[13,10,'cat-blue'],[8,15,'cat-violet'],[10,10,'cat-blue'],[8,5,'hydration'],[11,10,'cat-blue'],
    [5,0,'icon-warning'],[13,15,'cat-violet'],[12,10,'cat-blue'],[12,5,'hydration'],[4,0,'icon-warning'],
  ];
  const duration = `<div class="stack">${value(durationKnown ? '7h 42m' : '—')}${caption(durationKnown ? 'Time asleep' : 'Duration unavailable')}</div>`;
  const score = `<div class="sleep-score"><strong>87 <small>/100</small></strong><small>Sleep score</small></div>`;
  const timeline = `<div class="sleep-timeline"><div class="split"><strong>Sleep stages</strong>${caption('22:54–07:04')}</div>
    <div class="stage-band" role="img" aria-label="Timeline of awake, REM, light and deep sleep">${stages.map(([width, offset, tone]) => `<i style="--amount:${width};--offset:${offset * 1.6}px;--tone:var(--${tone})"></i>`).join('')}</div>
    <div class="sleep-legend">${caption(`${dot('icon-warning')} Awake`)}${caption(`${dot('hydration')} REM`)}${caption(`${dot('cat-blue')} Light`)}${caption(`${dot('cat-violet')} Deep`)}</div></div>`;
  const timing = `<div class="sleep-times"><div>${caption('Bedtime')}<strong>22:54</strong></div><div>${caption('Wake time')}<strong>07:04</strong></div></div>`;
  if (!layout.wide) return `${caption('Night ending Dec 16')}<div class="sleep-compact-values">${durationFirst ? duration + score : score + (durationKnown ? duration : '')}</div>`;
  return `<div class="sleep-hero"><div>${caption('Night ending Dec 16')}<div class="sleep-compact-values">${durationFirst ? duration + score : score + duration}</div></div>
    ${!layout.full && durationKnown ? timing : ''}</div>
    ${layout.full ? (durationKnown ? timing : caption('Bedtime and wake time unavailable')) : ''}
    ${layout.full && durationKnown && settings['Sleep stages'] ? (state === 'No stages' ? `<div class="sleep-timeline">${caption('Sleep stages unavailable')}</div>` : timeline) : ''}`;

}

function scores(layout, settings, state) {
  const metrics = {
    Recovery: [82, 'cat-green', [65,75,null,76,80,74,82]],
    Strain: [56, 'cat-blue', [32,43,null,39,67,48,56]],
    Sleep: [state === 'Missing sleep score' ? null : 87, 'cat-violet', [72,82,null,78,88,84,state === 'Missing sleep score' ? null : 87]],
  };
  const primary = settings['Primary score'];
  if (state === 'No scores yet') return note('No scores yet', 'Dec 16');
  const [num, tone, points] = metrics[primary];
  const days = settings['History (days)'];
  if (!layout.wide) return `<div class="stack center push">${ring([[tone, num ?? 0]], 76, num ?? '–')}${caption(primary)}${num === null ? caption('No score') : ''}</div>`;
  return `<div class="score-row score-tiles">${Object.entries(metrics).map(([label, [score, color]]) => `<div class="stack center score-tile" aria-label="${label}: ${score ?? 'unavailable'}" style="--score-tone:var(--${color})">${ring([[color, score ?? 0]], layout.full ? 72 : 54, score ?? '–')}${caption(label)}</div>`).join('')}</div>
    ${layout.full ? `<div class="score-history"><strong>${primary} trend</strong>${line(days === '30' ? [points[0],null,...points] : points, tone, `${primary} history with gaps`, 65)}<div class="split">${caption(days === '30' ? 'Nov 17' : 'Dec 10')}${caption('Dec 16')}</div></div>` : ''}`;
}

const views = { activity, body, live, next, muscle, calendar, readiness, weekly, goal, sleep, scores };

function renderCard(card, span, highlighted = false) {
  const [columns, rows] = span;
  const layout = { wide: columns >= 3 && rows > 1, medium: columns === 3 && rows === 2, full: columns === 4 && rows >= card.expanded[1] && rows > 2, rows };
  const state = card.id === selected ? scenario : 'Typical';
  const status = card.id === 'live' && state !== 'Idle' ? (state === 'Paused' ? 'Paused' : 'Live') : '';
  return `<article class="card ${card.id}-card ${options[card.id]['Show title'] ? '' : 'title-hidden'} ${rows === 1 ? 'short' : ''} ${layout.full ? 'expanded-card' : ''} ${layout.medium ? 'medium-card' : ''} ${highlighted ? 'selected' : ''}" style="--cols:${columns};--rows:${rows};--card-tone:var(--${card.color})" aria-label="${card.title}, ${columns} by ${rows}">
    ${options[card.id]['Show title'] ? `<h3 class="card-title"><button type="button" aria-label="Select ${card.title}" data-card="${card.id}">${card.title}</button>${status && rows > 1 ? `<small style="color:var(--heart-rate)">${status}</small>` : ''}</h3>` : ''}
    ${views[card.id](layout, options[card.id], state)}
  </article>`;
}

function fittedCanvas(canvas) {
  const bounds = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(bounds.width * scale);
  canvas.height = Math.round(bounds.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return [ctx, bounds.width, bounds.height];
}

function drawCharts() {
  const theme = getComputedStyle(document.documentElement);
  document.querySelectorAll('.chart').forEach(canvas => {
    const [ctx, width, height] = fittedCanvas(canvas);
    const plots = canvas.dataset.plots ? JSON.parse(canvas.dataset.plots) : [{
      color: canvas.dataset.color,
      points: canvas.dataset.values.split(',').map(point => point === '' ? null : Number(point)),
    }];
    const valid = plots.flatMap(plot => plot.points).filter(point => point !== null);
    const min = Math.min(...valid);
    const range = Math.max(.01, Math.max(...valid) - min);
    ctx.strokeStyle = theme.getPropertyValue('--border-subtle');
    ctx.beginPath();
    ctx.moveTo(0, height - 3);
    ctx.lineTo(width, height - 3);
    ctx.stroke();
    for (const { color, points } of plots) {
      ctx.strokeStyle = ctx.fillStyle = theme.getPropertyValue(`--${color}`);
      ctx.lineWidth = 2;
      let previous;
      points.forEach((point, index) => {
        if (point === null) {
          previous = undefined;
          return;
        }
        const x = 4 + (width - 8) * index / (points.length - 1);
        const y = height - 6 - (height - 12) * (point - min) / range;
        if (previous) {
          ctx.beginPath();
          ctx.moveTo(...previous);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
        previous = [x, y];
    });
    }
  });
  document.querySelectorAll('.muscle').forEach(canvas => {
    const [ctx, width, height] = fittedCanvas(canvas);
    const side = canvas.dataset.side;
    const sourceWidth = 267.5;
    const scale = Math.min(width / sourceWidth, height / 462);
    const sourceStart = side === 'Front' ? 0 : sourceWidth;
    ctx.translate((width - sourceWidth * scale) / 2, (height - 462 * scale) / 2);
    ctx.scale(scale, scale);
    ctx.translate(-sourceStart, 0);
    ctx.beginPath();
    ctx.rect(sourceStart, 0, sourceWidth, 462);
    ctx.clip();
    const fills = { quads: '#e11d48', chest: '#eab308', lats: '#22c55e', glutes: '#86efac' };
    const paths = [...musclePaths.filter(path => path.svgClass !== 'lats'), ...musclePaths.filter(path => path.svgClass === 'lats')];
    paths.forEach(({ d, outline, svgClass }) => {
      const rendered = new Path2D(d);
      ctx.fillStyle = (canvas.dataset.empty === 'false' && fills[svgClass]) ||
        theme.getPropertyValue(outline ? '--raised' : '--progress-track');
      ctx.strokeStyle = theme.getPropertyValue(outline ? '--border-strong' : '--border');
      if (canvas.dataset.empty === 'false' && (svgClass === canvas.dataset.muscle ||
        (svgClass === 'quads' && canvas.dataset.muscle === 'quadriceps'))) {
        ctx.strokeStyle = theme.getPropertyValue('--text-primary');
      }
      ctx.lineWidth = 2;
      ctx.fill(rendered);
      ctx.stroke(rendered);
    });
  });
}

function updatePreviews() {
  const card = cards.find(item => item.id === selected);
  const compare = [card, ...cards.filter(item => item !== card)];
  byId('compact').innerHTML = compare.map(item => renderCard(item, item.compact, item === card)).join('');
  byId('compact-size').textContent = card.compact.join(' × ');
  const span = byId('size').value.split('x').map(Number);
  const related = ['goal', 'live', 'sleep', 'scores', 'next'].filter(id => id !== selected)
    .map(id => cards.find(item => item.id === id));
  const medium = span[0] === 3;
  const featured = renderCard(card, span);
  byId('expanded').innerHTML = [medium ? `<div class="medium-band" style="--band-rows:${span[1]}">${featured}</div>` : featured,
    ...related.map(item => renderCard(item, item.compact))].join('');
  drawCharts();
}

function selectCard(id) {
  if (id === selected && byId('size').options.length) return;
  selected = id;
  scenario = 'Typical';
  selectedMuscle = undefined;
  calendarDay = 16;
  const card = cards.find(item => item.id === id);
  byId('catalog').querySelectorAll('button').forEach(button => button.setAttribute('aria-current', String(button.dataset.card === id)));
  byId('scenario').replaceChildren(...['Typical', ...card.states].map(state => new Option(state, state)));
  const spans = [];
  for (let columns = card.compact[0]; columns <= card.expanded[0]; columns++) {
    for (let rows = card.compact[1]; rows <= card.expanded[1]; rows++) {
      if (columns < 4 && rows > 2) continue;
      const span = [columns, rows];
      spans.push(new Option(span.join(' × '), span.join('x')));
    }
  }
  byId('size').replaceChildren(...spans);
  byId('size').value = card.expanded.join('x');
  byId('settings').innerHTML = Object.entries({ 'Show title': card.id !== 'scores', ...card.settings }).map(([label, initial]) => {
    const current = options[id][label];
    return `<label>${label}${Array.isArray(initial)
      ? `<select data-setting="${label}">${initial.map(item => `<option ${current === item ? 'selected' : ''}>${item}</option>`).join('')}</select>`
      : `<input data-setting="${label}" type="checkbox" ${current ? 'checked' : ''}>`}</label>`;
  }).join('');
  updatePreviews();
  document.querySelectorAll('.phone').forEach(phone => { phone.scrollTop = 0; });
}

let group;
byId('catalog').innerHTML = cards.map(card => {
  const heading = group === card.group ? '' : `<div class="group">${card.group}</div>`;
  group = card.group;
  return `${heading}<button type="button" data-card="${card.id}">${dot(card.color)}${card.title}</button>`;
}).join('');

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.card) {
    const grid = button.closest('.grid');
    selectCard(button.dataset.card);
    grid?.querySelector(`[data-card="${selected}"]`)?.focus({ preventScroll: true });
  }
  if (button.dataset.day) {
    calendarDay = Number(button.dataset.day);
    const grid = button.closest('.grid').id;
    updatePreviews();
    byId(grid).querySelector(`[data-day="${calendarDay}"]`)?.focus({ preventScroll: true });
  }
  if (button.dataset.musclePick) {
    const grid = button.closest('.grid').id;
    selectedMuscle = button.dataset.musclePick;
    updatePreviews();
    byId(grid).querySelector(`[data-muscle-pick="${selectedMuscle}"]`)?.focus({ preventScroll: true });
  }
});
byId('scenario').addEventListener('change', event => {
  scenario = event.target.value;
  updatePreviews();
});
byId('settings').addEventListener('change', ({ target }) => {
  options[selected][target.dataset.setting] = target.type === 'checkbox' ? target.checked : target.value;
  selectedMuscle = undefined;
  updatePreviews();
});
byId('size').addEventListener('change', updatePreviews);
byId('theme').addEventListener('change', event => {
  document.documentElement.dataset.theme = event.target.value.toLowerCase();
  drawCharts();
});
byId('large').addEventListener('change', event => {
  document.body.classList.toggle('large', event.target.checked);
  drawCharts();
});
window.addEventListener('resize', drawCharts);
selectCard(selected);
