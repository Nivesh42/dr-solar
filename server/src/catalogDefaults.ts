import { q, one, json } from './db.js';

export const CLEAN_STAGES = [
  { status: 'booked', label: 'Booked' },
  { status: 'assigned', label: 'Technician assigned' },
  { status: 'on_the_way', label: 'On the way' },
  { status: 'started', label: 'Cleaning started' },
  { status: 'work_submitted', label: 'Cleaning done' },
  { status: 'completed', label: 'Completed' },
];

export const REPAIR_STAGES = [
  { status: 'booked', label: 'Booked' },
  { status: 'assigned', label: 'Technician assigned' },
  { status: 'on_the_way', label: 'On the way' },
  { status: 'started', label: 'Diagnosis' },
  { status: 'quote_pending', label: 'Quote approval' },
  { status: 'in_progress', label: 'Repair in progress' },
  { status: 'work_submitted', label: 'Repaired' },
  { status: 'completed', label: 'Completed' },
];

export const BASE_SERVICE_TYPES = [
  {
    code: 'cleaning',
    name: 'Panel Cleaning',
    description: 'Water + soft-brush cleaning of all panels. Removes dust & bird droppings to restore output.',
    icon: '🧽',
    base_min: 200,
    base_max: 300,
    per_panel_min: 35,
    per_panel_max: 50,
    stages: CLEAN_STAGES,
    checklist: [
      'All panels cleaned',
      'Bird droppings removed',
      'Soft water / no detergent used',
      'Panel frames & mounting visually checked',
      'Inverter generation reading noted',
    ],
    sort: 1,
  },
  {
    code: 'maintenance',
    name: 'Preventive Maintenance',
    description: 'Full health check: wiring, earthing, MC4 connectors, inverter, structure tightness + cleaning.',
    icon: '🛠️',
    base_min: 600,
    base_max: 900,
    per_panel_min: 40,
    per_panel_max: 60,
    stages: [
      ...CLEAN_STAGES.slice(0, 4).map((s) => (s.status === 'started' ? { ...s, label: 'Inspection' } : s)),
      { status: 'in_progress', label: 'Maintenance in progress' },
      { status: 'work_submitted', label: 'Maintenance done' },
      { status: 'completed', label: 'Completed' },
    ],
    checklist: [
      'Panels cleaned',
      'DC & AC wiring inspected',
      'MC4 connectors checked',
      'Earthing / lightning arrestor checked',
      'Structure bolts tightened',
      'Inverter error log checked',
      'Generation reading (kWh) noted',
    ],
    sort: 2,
  },
  {
    code: 'repair',
    name: 'Repair / Breakdown',
    description: 'Inverter fault, low generation, damaged panel, wiring issue. Final price after diagnosis.',
    icon: '⚡',
    base_min: 500,
    base_max: 2500,
    per_panel_min: 0,
    per_panel_max: 0,
    stages: REPAIR_STAGES,
    checklist: [
      'Fault diagnosed',
      'Customer informed of root cause',
      'Faulty part replaced / repaired',
      'System tested after repair',
      'Generation restored',
    ],
    sort: 3,
  },
  {
    code: 'inspection',
    name: 'Site Inspection',
    description: 'Expert visit to check your solar system and recommend a plan.',
    icon: '🔍',
    base_min: 299,
    base_max: 299,
    per_panel_min: 0,
    per_panel_max: 0,
    stages: CLEAN_STAGES.map((s) =>
      s.status === 'started'
        ? { ...s, label: 'Inspection started' }
        : s.status === 'work_submitted'
          ? { ...s, label: 'Report shared' }
          : s,
    ),
    checklist: [
      'System photos taken',
      'Shading / dust level assessed',
      'Inverter & wiring checked',
      'Recommendation explained',
    ],
    sort: 4,
  },
];

/** Idempotently inserts the 4 base service types if missing (never overwrites admin customizations). */
export async function ensureBaseServiceTypes(): Promise<Record<string, any>> {
  for (const st of BASE_SERVICE_TYPES) {
    await q(
      `INSERT INTO service_types(code,name,description,icon,base_min,base_max,per_panel_min,per_panel_max,stages,checklist,sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (code) DO NOTHING`,
      [
        st.code,
        st.name,
        st.description,
        st.icon,
        st.base_min,
        st.base_max,
        st.per_panel_min,
        st.per_panel_max,
        json(st.stages),
        json(st.checklist),
        st.sort,
      ],
    );
  }
  const rows = await q<any>(`SELECT * FROM service_types ORDER BY sort, id`);
  return Object.fromEntries(rows.map((r) => [r.code, r]));
}

export async function getServiceTypeByCode(code: string) {
  return one<any>(`SELECT * FROM service_types WHERE code=$1`, [code]);
}
