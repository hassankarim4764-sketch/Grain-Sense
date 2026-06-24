/**
 * Scheduled Cloud Function — runs every 1 minute.
 *
 * Fixed cadence (same for every account — no per-user interval any more):
 *   • Sensor readings refresh every ~10 seconds — each invocation runs 6 sensor
 *     ticks spaced 10s apart across the minute.
 *   • Alerts are evaluated exactly ONCE per minute, on the latest readings.
 *
 *   Per-sensor architecture:
 *     1. Reads active sensors from accounts/{uid}/sensors
 *     2. Applies one physics tick per sensor type
 *     3. Writes new reading to accounts/{uid}/sensorReadings/{sensorId}
 *     4. Aggregates sensor readings to warehouse-level averages
 *     5. Writes computed cache to accounts/{uid}/warehouseReadings/{whId}
 *     6. Once per minute, edge-triggered alerts are synced from those averages
 *        (a new alert only fires on a fresh threshold crossing — existing alerts
 *        are never overwritten).
 */

import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as admin from 'firebase-admin';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

// ─── Alert thresholds ─────────────────────────────────────────────────────────

const THR = {
  temp:     { medium: 29,  high: 32  },
  humidity: { medium: 65,  high: 72  },
  moisture: { medium: 13,  high: 15  },
  co2:      { medium: 550, high: 650 },
  aqi:      { medium: 50,  high: 80  },
};

// ─── Per-user configurable alert thresholds ──────────────────────────────────
// Written by the app's Settings → Sensors tab to accounts/{uid}/meta/thresholds.
// Drives when alerts fire (the warehouse health status above stays on a fixed scale).

interface ParamThreshold { value: number; alertEnabled: boolean; }
interface UserThresholds {
  temp: ParamThreshold; humidity: ParamThreshold; moisture: ParamThreshold;
  co2: ParamThreshold; aqi: ParamThreshold; capacity: ParamThreshold;
}

const DEFAULT_USER_THRESHOLDS: UserThresholds = {
  temp:     { value: 32,  alertEnabled: true  },
  humidity: { value: 70,  alertEnabled: true  },
  moisture: { value: 14,  alertEnabled: true  },
  co2:      { value: 600, alertEnabled: true  },
  aqi:      { value: 100, alertEnabled: false },
  capacity: { value: 90,  alertEnabled: true  },
};

async function loadUserThresholds(uid: string): Promise<UserThresholds> {
  try {
    const snap = await db.doc(`accounts/${uid}/meta/thresholds`).get();
    if (!snap.exists) return DEFAULT_USER_THRESHOLDS;
    const data = (snap.data() ?? {}) as Record<string, { value?: number; alertEnabled?: boolean }>;
    const pick = (k: keyof UserThresholds): ParamThreshold => {
      const e = data[k];
      return e && typeof e.value === 'number'
        ? { value: e.value, alertEnabled: e.alertEnabled ?? DEFAULT_USER_THRESHOLDS[k].alertEnabled }
        : DEFAULT_USER_THRESHOLDS[k];
    };
    return {
      temp: pick('temp'), humidity: pick('humidity'), moisture: pick('moisture'),
      co2: pick('co2'), aqi: pick('aqi'), capacity: pick('capacity'),
    };
  } catch {
    return DEFAULT_USER_THRESHOLDS;
  }
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function gauss(mean: number, std: number): number {
  const u = Math.max(1e-10, Math.random());
  const v = Math.random();
  return mean + Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * std;
}

function circadian(): number {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  return Math.sin(((h - 9) / 12) * Math.PI) * 1.8;
}

// ─── Types ────────────────────────────────────────────────────────────────────

type SensorType = 'temperature' | 'humidity' | 'moisture' | 'co2' | 'aqi' | 'multi';

interface SensorDoc {
  zoneId:      string;
  warehouseId: string;
  type:        SensorType;
  status:      string;
  baseValue:   number;
}

interface SensorReading {
  sensorId:    string;
  zoneId:      string;
  warehouseId: string;
  type:        SensorType;
  value:       number;
  values?:     { temperature?: number; humidity?: number; moisture?: number; co2?: number; aqi?: number };
  unit:        string;
  status:      'normal' | 'warning' | 'critical';
}

interface WarehouseAggregate {
  warehouseId:  string;
  temperature:  number;
  humidity:     number;
  moisture:     number;
  co2:          number;
  aqi:          number;
  capacity:     number;
  spoilageRisk: number;
  health:       number;
  status:       'good' | 'medium' | 'high';
  trend:        'up' | 'down' | 'stable';
  updatedAt:    admin.firestore.FieldValue;
}

// ─── Per-sensor physics tick ──────────────────────────────────────────────────

function unitForType(type: SensorType): string {
  switch (type) {
    case 'temperature': return '°C';
    case 'humidity':    return '%';
    case 'moisture':    return '%';
    case 'co2':         return 'ppm';
    case 'aqi':         return '';
    case 'multi':       return '°C';
  }
}

function readingStatus(type: SensorType, value: number): 'normal' | 'warning' | 'critical' {
  switch (type) {
    case 'temperature':
      return value >= THR.temp.high ? 'critical' : value >= THR.temp.medium ? 'warning' : 'normal';
    case 'humidity':
      return value >= THR.humidity.high ? 'critical' : value >= THR.humidity.medium ? 'warning' : 'normal';
    case 'moisture':
      return value >= THR.moisture.high ? 'critical' : value >= THR.moisture.medium ? 'warning' : 'normal';
    case 'co2':
      return value >= THR.co2.high ? 'critical' : value >= THR.co2.medium ? 'warning' : 'normal';
    case 'aqi':
      return value >= THR.aqi.high ? 'critical' : value >= THR.aqi.medium ? 'warning' : 'normal';
    case 'multi':
      return value >= THR.temp.high ? 'critical' : value >= THR.temp.medium ? 'warning' : 'normal';
  }
}

function defaultBaseForType(type: SensorType): number {
  switch (type) {
    case 'temperature': return 26;
    case 'humidity':    return 58;
    case 'moisture':    return 11;
    case 'co2':         return 500;
    case 'aqi':         return 35;
    case 'multi':       return 26;
  }
}

// NaN-safe fallback: `??` only catches null/undefined, NOT NaN — so a stale NaN
// reading would otherwise propagate forever. This breaks that loop.
function finiteOr(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Deterministic per-sensor base offset so multiple same-type sensors (and
// different zones) each generate their OWN distinct readings.
function sensorOffset(sensorId: string, type: SensorType): number {
  const r = (hashStr(sensorId) % 1000) / 1000 - 0.5; // -0.5 .. 0.5
  const span = type === 'humidity' ? 8 : type === 'co2' ? 60 : type === 'aqi' ? 12 : type === 'moisture' ? 2 : 3;
  return +(r * span).toFixed(2);
}

function tickSensor(
  sensor: SensorDoc,
  sensorId: string,
  prev: Partial<SensorReading>,
): SensorReading {
  const base = ((typeof sensor.baseValue === 'number' && Number.isFinite(sensor.baseValue))
    ? sensor.baseValue
    : defaultBaseForType(sensor.type)) + sensorOffset(sensorId, sensor.type);
  const circ = circadian();

  let value: number;
  let values: SensorReading['values'] | undefined;

  switch (sensor.type) {
    case 'temperature': {
      const prevVal = finiteOr(prev.value, base);
      const target  = base + circ;
      value = clamp(
        +(prevVal + gauss(0, 0.12) + (target - prevVal) * 0.04).toFixed(1),
        base - 5, base + 9,
      );
      break;
    }
    case 'humidity': {
      const prevVal = finiteOr(prev.value, base);
      value = clamp(
        Math.round(prevVal + gauss(0, 0.4) + (base - prevVal) * 0.03),
        40, 94,
      );
      break;
    }
    case 'moisture': {
      const prevVal = finiteOr(prev.value, base);
      value = clamp(
        +((prevVal + gauss(0, 0.025) + (base - prevVal) * 0.015).toFixed(1)),
        9, 16.5,
      );
      break;
    }
    case 'co2': {
      const prevVal = finiteOr(prev.value, base);
      value = clamp(
        Math.round(prevVal + gauss(0, 2.5) + (base - prevVal) * 0.02),
        400, 850,
      );
      break;
    }
    case 'aqi': {
      const prevVal = finiteOr(prev.value, base);
      value = clamp(
        Math.round(prevVal + gauss(0, 1) + (base - prevVal) * 0.02),
        20, 120,
      );
      break;
    }
    case 'multi': {
      const prevTemp  = finiteOr(prev.values?.temperature, base);
      const prevHum   = finiteOr(prev.values?.humidity,    58);
      const prevMoist = finiteOr(prev.values?.moisture,    11);
      const prevCO2   = finiteOr(prev.values?.co2,         500);
      const prevAQI   = finiteOr(prev.values?.aqi,         35);

      const temperature = clamp(+(prevTemp + gauss(0, 0.12) + (base + circ - prevTemp) * 0.04).toFixed(1), base - 5, base + 9);
      const humidity    = clamp(Math.round(prevHum   + gauss(0, 0.4)  + (58  - prevHum)   * 0.03), 40, 94);
      const moisture    = clamp(+(prevMoist + gauss(0, 0.025) + (11  - prevMoist) * 0.015).toFixed(1), 9, 16.5);
      const co2         = clamp(Math.round(prevCO2   + gauss(0, 2.5)  + (500 - prevCO2)   * 0.02), 400, 850);
      const aqi         = clamp(Math.round(prevAQI   + gauss(0, 1)    + (35  - prevAQI)   * 0.02), 20, 120);

      value  = temperature;
      values = { temperature, humidity, moisture, co2, aqi };
      break;
    }
    default:
      value = base;
  }

  return {
    sensorId,
    zoneId:      sensor.zoneId,
    warehouseId: sensor.warehouseId,
    type:        sensor.type,
    value,
    values,
    unit:        unitForType(sensor.type),
    status:      readingStatus(sensor.type, value),
  };
}

// ─── Warehouse aggregate computation ─────────────────────────────────────────

function computeWarehouseAggregates(
  readings: SensorReading[],
  prevAggregates: Record<string, Partial<WarehouseAggregate>>,
): Record<string, WarehouseAggregate> {
  const byWarehouse: Record<string, SensorReading[]> = {};
  for (const r of readings) {
    (byWarehouse[r.warehouseId] ??= []).push(r);
  }

  const result: Record<string, WarehouseAggregate> = {};

  for (const [whId, whReadings] of Object.entries(byWarehouse)) {
    const avg = (type: SensorType): number => {
      const vals: number[] = [];
      for (const r of whReadings) {
        if (r.type === type) {
          vals.push(r.value);
        } else if (r.type === 'multi' && r.values) {
          const v = r.values[type as keyof typeof r.values];
          if (v !== undefined) vals.push(v);
        }
      }
      if (!vals.length) return 0;
      return +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
    };

    const temperature  = avg('temperature');
    const humidity     = avg('humidity');
    const moisture     = avg('moisture');
    const co2          = avg('co2');
    const aqi          = avg('aqi');
    const capacity     = prevAggregates[whId]?.capacity ?? 65;

    const tfRisk   = Math.max(0, (temperature - 25) / 10) * 40;
    const hfRisk   = Math.max(0, (humidity    - 55) / 15) * 28;
    const mfRisk   = Math.max(0, (moisture    - 10) /  5) * 22;
    const co2FRisk = Math.max(0, (co2 - 500) / 150) * 10;
    const spoilageRisk = clamp(Math.round(tfRisk + hfRisk + mfRisk + co2FRisk), 0, 100);
    const health       = clamp(Math.round(100 - spoilageRisk * 0.65), 15, 100);

    const status: WarehouseAggregate['status'] =
      temperature >= THR.temp.high || humidity >= THR.humidity.high || moisture >= THR.moisture.high
        ? 'high'
        : temperature >= THR.temp.medium || humidity >= THR.humidity.medium || moisture >= THR.moisture.medium
        ? 'medium'
        : 'good';

    const prevTemp = prevAggregates[whId]?.temperature ?? temperature;
    const delta    = temperature - prevTemp;
    const trend: WarehouseAggregate['trend'] = delta > 0.05 ? 'up' : delta < -0.05 ? 'down' : 'stable';

    result[whId] = {
      warehouseId: whId,
      temperature, humidity, moisture, co2, aqi,
      capacity, spoilageRisk, health, status, trend,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
  }

  return result;
}

// ─── Per-zone aggregate (only types that actually have a sensor in the zone) ──

interface ZoneAggregate {
  zoneId:      string;
  warehouseId: string;
  temperature: number | null;
  humidity:    number | null;
  moisture:    number | null;
  co2:         number | null;
  aqi:         number | null;
  status:      'good' | 'medium' | 'high';
  sensorCount: number;
  updatedAt:   admin.firestore.FieldValue;
}

function computeZoneAggregates(readings: SensorReading[]): Record<string, ZoneAggregate> {
  const byZone: Record<string, SensorReading[]> = {};
  for (const r of readings) (byZone[r.zoneId] ??= []).push(r);

  const result: Record<string, ZoneAggregate> = {};
  for (const [zoneId, zr] of Object.entries(byZone)) {
    const avgOrNull = (type: SensorType): number | null => {
      const vals: number[] = [];
      for (const r of zr) {
        if (r.type === type) vals.push(r.value);
        else if (r.type === 'multi' && r.values) {
          const v = r.values[type as keyof typeof r.values];
          if (typeof v === 'number') vals.push(v);
        }
      }
      if (!vals.length) return null; // no sensor of this type in this zone → hidden in the UI
      return +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
    };

    const temperature = avgOrNull('temperature');
    const humidity    = avgOrNull('humidity');
    const moisture    = avgOrNull('moisture');
    const co2         = avgOrNull('co2');
    const aqi         = avgOrNull('aqi');

    const hi = (v: number | null, t: number) => v !== null && v >= t;
    const status: ZoneAggregate['status'] =
      hi(temperature, THR.temp.high) || hi(humidity, THR.humidity.high) || hi(moisture, THR.moisture.high)
        ? 'high'
        : hi(temperature, THR.temp.medium) || hi(humidity, THR.humidity.medium) || hi(moisture, THR.moisture.medium)
        ? 'medium'
        : 'good';

    result[zoneId] = {
      zoneId,
      warehouseId: zr[0].warehouseId,
      temperature, humidity, moisture, co2, aqi,
      status,
      sensorCount: zr.length,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
  }
  return result;
}

// ─── Alert management ─────────────────────────────────────────────────────────

interface AlertCheck {
  param: string; value: number; unit: string;
  thr: number; sev: 'critical' | 'high' | 'medium'; msg: string;
}

function buildChecks(agg: WarehouseAggregate, thr: UserThresholds): AlertCheck[] {
  const checks: AlertCheck[] = [];
  const medium = (v: number) => +(v * 0.9).toFixed(2);

  if (thr.temp.alertEnabled) {
    checks.push({ param: 'Temperature', value: agg.temperature, unit: '°C', thr: thr.temp.value,          sev: 'critical', msg: `Temperature critical at ${agg.temperature.toFixed(1)}°C` });
    checks.push({ param: 'Temperature', value: agg.temperature, unit: '°C', thr: medium(thr.temp.value),  sev: 'medium',   msg: `Temperature elevated at ${agg.temperature.toFixed(1)}°C` });
  }
  if (thr.humidity.alertEnabled) {
    checks.push({ param: 'Humidity', value: agg.humidity, unit: '%', thr: thr.humidity.value,         sev: 'high',   msg: `Humidity exceeded ${thr.humidity.value}% at ${agg.humidity}%` });
    checks.push({ param: 'Humidity', value: agg.humidity, unit: '%', thr: medium(thr.humidity.value), sev: 'medium', msg: `Humidity warning at ${agg.humidity}%` });
  }
  if (thr.moisture.alertEnabled) {
    checks.push({ param: 'Moisture', value: agg.moisture, unit: '%', thr: thr.moisture.value,         sev: 'high',   msg: `Moisture critical at ${agg.moisture.toFixed(1)}%` });
    checks.push({ param: 'Moisture', value: agg.moisture, unit: '%', thr: medium(thr.moisture.value), sev: 'medium', msg: `Moisture rising at ${agg.moisture.toFixed(1)}%` });
  }
  if (thr.co2.alertEnabled) {
    checks.push({ param: 'CO2', value: agg.co2, unit: 'ppm', thr: thr.co2.value, sev: 'medium', msg: `CO₂ elevated at ${agg.co2} ppm` });
  }
  if (thr.aqi.alertEnabled) {
    checks.push({ param: 'AQI', value: agg.aqi, unit: '', thr: thr.aqi.value, sev: 'medium', msg: `Air quality index at ${agg.aqi}` });
  }
  if (thr.capacity.alertEnabled) {
    checks.push({ param: 'Capacity', value: agg.capacity, unit: '%', thr: thr.capacity.value, sev: 'high', msg: `Storage capacity high at ${agg.capacity}%` });
  }
  return checks;
}

/**
 * Edge-triggered alert sync — runs ONCE per minute on the latest readings.
 *
 *   • A new alert is created only when a parameter FIRST crosses its threshold.
 *     While the condition persists the original alert is left frozen (its value
 *     is never overwritten on later ticks).
 *   • When a parameter clears (with 5% hysteresis) the alert is resolved — only
 *     its status changes, the recorded value stays as it was when it fired.
 *   • If the same parameter crosses again later, a brand-new alert fires and the
 *     previous one stays in history.
 *
 * The active doc id is stable per (warehouse, param, severity); each firing also
 * writes a uniquely-id'd history entry so the audit log keeps every event.
 */
async function syncAlertsForUser(
  uid: string,
  aggregates: Record<string, WarehouseAggregate>,
  thr: UserThresholds,
): Promise<void> {
  const now   = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const ts    = () => admin.firestore.FieldValue.serverTimestamp();

  // Read every currently-active alert once (single-field query — no composite index).
  const activeSnap = await db.collection(`accounts/${uid}/alerts`).where('status', '==', 'active').get();
  const activeById = new Map<string, admin.firestore.DocumentData>();
  activeSnap.docs.forEach(d => activeById.set(d.id, d.data()));

  const batch = db.batch();
  let writes = 0;

  for (const agg of Object.values(aggregates)) {
    for (const c of buildChecks(agg, thr)) {
      const baseId    = `${agg.warehouseId}_${c.param.toLowerCase().replace(/[^a-z0-9]/g, '')}_${c.sev}`;
      const activeRef = db.collection(`accounts/${uid}/alerts`).doc(baseId);
      const existing  = activeById.get(baseId);

      if (c.value > c.thr) {
        // Fire only on a fresh crossing — don't touch an already-active alert.
        if (!existing) {
          const payload = {
            id: baseId, warehouseId: agg.warehouseId, param: c.param, value: c.value,
            unit: c.unit, threshold: c.thr, severity: c.sev, message: c.msg,
            timestamp: now, firstFiredAt: now, resolved: false, status: 'active' as const,
            date: today, updatedAt: ts(),
          };
          batch.set(activeRef, payload); // overwrite any stale resolved doc at this id
          const histId = `${baseId}_${now}`;
          batch.set(db.collection(`accounts/${uid}/alertHistory`).doc(histId),
            { ...payload, id: histId, triggeredAt: now, resolvedAt: null });
          writes += 2;
        }
      } else if (c.value < c.thr * 0.95 && existing && existing.resolved === false) {
        // Cleared (with hysteresis) → resolve; value stays frozen, only status changes.
        batch.set(activeRef, { resolved: true, status: 'resolved', updatedAt: ts() }, { merge: true });
        const firedAt = (existing.firstFiredAt as number) ?? (existing.timestamp as number) ?? now;
        batch.set(db.collection(`accounts/${uid}/alertHistory`).doc(`${baseId}_${firedAt}`),
          { resolved: true, status: 'resolved', resolvedAt: now, updatedAt: ts() }, { merge: true });
        writes += 2;
      }
    }
  }

  if (writes > 0) await batch.commit();
}

// ─── One sensor physics tick (no alerts) ──────────────────────────────────────

async function runSensorTick(uid: string): Promise<Record<string, WarehouseAggregate>> {
  const sensorSnap = await db.collection(`accounts/${uid}/sensors`).where('status', '==', 'active').get();
  if (sensorSnap.empty) return {};

  const readingRefs  = sensorSnap.docs.map(d => db.doc(`accounts/${uid}/sensorReadings/${d.id}`));
  const readingSnaps = await db.getAll(...readingRefs);
  const prevReadings: Record<string, Partial<SensorReading>> = {};
  for (const snap of readingSnaps) {
    if (snap.exists) prevReadings[snap.id] = snap.data() as SensorReading;
  }

  const aggSnap = await db.collection(`accounts/${uid}/warehouseReadings`).get();
  const prevAggregates: Record<string, Partial<WarehouseAggregate>> = {};
  aggSnap.docs.forEach(d => { prevAggregates[d.id] = d.data() as WarehouseAggregate; });

  const updatedReadings: SensorReading[] = [];
  for (const sDoc of sensorSnap.docs) {
    const sensor = sDoc.data() as SensorDoc;
    const next   = tickSensor(sensor, sDoc.id, prevReadings[sDoc.id] ?? {});
    updatedReadings.push(next);
  }

  const BATCH_SIZE = 400;
  for (let i = 0; i < updatedReadings.length; i += BATCH_SIZE) {
    const slice = updatedReadings.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const r of slice) {
      batch.set(db.doc(`accounts/${uid}/sensorReadings/${r.sensorId}`), {
        ...r,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
  }

  const aggregates     = computeWarehouseAggregates(updatedReadings, prevAggregates);
  const zoneAggregates = computeZoneAggregates(updatedReadings);
  const aggBatch       = db.batch();
  for (const [whId, agg] of Object.entries(aggregates)) {
    aggBatch.set(db.doc(`accounts/${uid}/warehouseReadings/${whId}`), agg);
  }
  for (const [zoneId, za] of Object.entries(zoneAggregates)) {
    aggBatch.set(db.doc(`accounts/${uid}/zoneReadings/${zoneId}`), za);
  }
  await aggBatch.commit();

  return aggregates;
}

// ─── Fixed cadence: sensors every 10s, alerts evaluated once per minute ───────

const SENSOR_TICKS_PER_MINUTE = 6;      // 6 × 10s = 60s
const TICK_SPACING_MS         = 10_000; // sensor readings refresh every ~10 seconds
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function processUser(uid: string): Promise<void> {
  // Generate sensor readings every ~10 seconds across the minute.
  let latest: Record<string, WarehouseAggregate> = {};
  for (let i = 0; i < SENSOR_TICKS_PER_MINUTE; i++) {
    if (i > 0) await sleep(TICK_SPACING_MS);
    latest = await runSensorTick(uid);
  }

  // Alerts are checked exactly ONCE per minute, on the latest readings.
  if (Object.keys(latest).length > 0) {
    const thr = await loadUserThresholds(uid);
    await syncAlertsForUser(uid, latest, thr);
  }
}

// ─── Scheduled function ───────────────────────────────────────────────────────

export const simulateSensorData = onSchedule(
  { schedule: 'every 1 minutes', region: 'us-central1', timeoutSeconds: 540, memory: '512MiB' },
  async () => {
    const usersSnap = await db.collection('users').where('approvalStatus', '==', 'approved').get();

    if (usersSnap.empty) {
      console.log('[simulateSensorData] No approved users.');
      return;
    }

    let processed = 0;
    let failed    = 0;

    const BATCH = 5;
    const docs   = usersSnap.docs;

    for (let i = 0; i < docs.length; i += BATCH) {
      const slice   = docs.slice(i, i + BATCH);
      const results = await Promise.allSettled(
        slice.map(d => processUser(d.id)),
      );
      for (const r of results) {
        if (r.status === 'fulfilled') processed++;
        else { failed++; console.error('[simulateSensorData]', r.reason); }
      }
    }

    console.log(`[simulateSensorData] processed=${processed} failed=${failed} total=${docs.length}`);
  },
);
