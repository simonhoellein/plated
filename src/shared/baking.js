// Oven modes for baking stages. Each one has a line icon drawn like the symbols on
// oven dials, on a 24 × 24 grid with a 1.6 px stroke. Labels live in i18n.js.

const FRAME = '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/>';
const TOP = '<path d="M7 7.5h10"/>';
const BOTTOM = '<path d="M7 16.5h10"/>';
const GRILL = '<path d="M6.5 8.2l1.38-1.4 1.37 1.4 1.38-1.4 1.37 1.4 1.38-1.4 1.37 1.4 1.38-1.4 1.37 1.4"/>';
// Three curved blades around the centre, drawn at the origin for a 4.6 px radius and
// scaled; the stroke keeps its width.
const BLADE = 'M0-1C-1.7-1.6-2.3-3.9-0.8-4.8C0.5-5.5 1.9-4.8 1.6-3.6C1.4-2.7 0.6-2 0.9-1.1';
const fan = (cx = 12, cy = 12, r = 4.6) => `<g transform="translate(${cx} ${cy}) scale(${Math.round((r / 4.6) * 100) / 100})">`
  + [0, 120, 240].map((a) => `<path vector-effect="non-scaling-stroke" transform="rotate(${a})" d="${BLADE}"/>`).join('')
  + '<circle vector-effect="non-scaling-stroke" r="0.6"/></g>';
const STEAM = '<path d="M9 17c-1.2-1.4 1.2-2.6 0-4s1.2-2.6 0-4M12 17c-1.2-1.4 1.2-2.6 0-4s1.2-2.6 0-4M15 17c-1.2-1.4 1.2-2.6 0-4s1.2-2.6 0-4"/>';

export const HEAT_MODES = [
  { id: 'top-bottom', svg: FRAME + TOP + BOTTOM },
  { id: 'fan', svg: FRAME + fan() },
  { id: 'hot-air', svg: FRAME + fan(12, 12, 3.6) + '<circle cx="12" cy="12" r="6"/>' },
  { id: 'top', svg: FRAME + TOP },
  { id: 'bottom', svg: FRAME + BOTTOM },
  { id: 'grill', svg: FRAME + GRILL },
  { id: 'fan-grill', svg: FRAME + GRILL + fan(12, 13.6, 3.4) },
  { id: 'pizza', svg: FRAME + fan(12, 10.8, 3.4) + BOTTOM },
  { id: 'steam', svg: FRAME + STEAM },
];

export const HEAT_MODE_IDS = HEAT_MODES.map((m) => m.id);

// Icons for the values of a stage.
export const STAGE_ICONS = {
  temp: '<path d="M12 3.8a2.1 2.1 0 0 0-2.1 2.1v8a3.7 3.7 0 1 0 4.2 0v-8A2.1 2.1 0 0 0 12 3.8Z"/><path d="M12 9.5v7"/>',
  time: '<circle cx="12" cy="12.5" r="8"/><path d="M12 8v4.5l3 2M10 3h4"/>',
  rack: '<path d="M4.5 4v16M19.5 4v16M4.5 8h15M4.5 12h15M4.5 16h15"/>',
  preheat: FRAME + '<path d="M12 16.5v-8M8.8 11.5 12 8.3l3.2 3.2"/>',
};

export function heatModeSvg(id) {
  return (HEAT_MODES.find((m) => m.id === id) || HEAT_MODES[0]).svg;
}

export const RACKS = ['', 'top', 'middle', 'bottom'];

// Older recipes stored the rail as 1 to 5, counted from the bottom like on most ovens.
const LEGACY_RACKS = { 1: 'bottom', 2: 'bottom', 3: 'middle', 4: 'top', 5: 'top' };

export function normalizeRack(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (RACKS.includes(v)) return v;
  return LEGACY_RACKS[v] || '';
}

// "35-40" and "35 - 40" become "35–40", followed by the unit.
export function formatDuration(stage) {
  const value = String(stage.duration ?? '').trim().replace(/\s*-\s*/g, '–');
  if (!value) return '';
  return `${value} ${stage.durationUnit === 'h' ? 'h' : 'min'}`;
}

export function formatTemp(stage) {
  const value = String(stage.temp ?? '').trim().replace(/\s*°?\s*C?$/i, '').replace(/\s*-\s*/g, '–');
  return value ? `${value} °C` : '';
}
