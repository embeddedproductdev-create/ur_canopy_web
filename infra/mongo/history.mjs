// Mock history for the previous months, so the Analytics and AC report screens have data to show from the start.
//
//   node infra/mongo/history.mjs            fill an empty database (run by scripts/mongo-reset.sh after the seed)
//   node infra/mongo/history.mjs --replace  clear readings_energy and ac_state_events first, then fill them
//
// Meter readings: 36 months back, hourly for the last 60 days and every 6 hours before. The energy is a running
// counter (kWh) built hour by hour from the site's daily load, the weekday and the season, so a month, a day
// and an hour all add up. AC state: every 5 minutes for the last 14 days, hourly up to 3 months, every 6 hours before.
// Everything is deterministic (a seeded generator), written in the shape of the live packets that Node-RED sends,
// and ends at the current hour, so the live traffic carries on from it.
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const IST = 5.5 * HOUR;

// Maximum power (kW) and the share of it by local hour (IST) of the three kinds of site of the seed.
const SITES = {
  "site-001": { kind: "office", maxKw: 42, weekend: 0.55, open: [8, 19], weekendOpen: false, load: [[0, 6, 0.12], [6, 8, 0.35], [8, 18, 0.82], [18, 21, 0.38], [21, 24, 0.16]] },
  "site-002": { kind: "mall", maxKw: 105, weekend: 1.15, open: [10, 22], weekendOpen: true, load: [[0, 7, 0.1], [7, 10, 0.4], [10, 21, 0.9], [21, 24, 0.24]] },
  "site-003": { kind: "factory", maxKw: 180, weekend: 0.9, open: [0, 24], weekendOpen: true, load: [[0, 5, 0.55], [5, 7, 0.72], [7, 19, 0.94], [19, 22, 0.74], [22, 24, 0.6]] },
};
const DEFAULT_SITE = SITES["site-001"];
// Cooling load by month (January first): hottest in April and May, lowest in winter.
const SEASON = [0.72, 0.78, 1.0, 1.25, 1.3, 1.12, 1.0, 1.0, 1.02, 0.95, 0.82, 0.72];

function seeded(text) {
  let seed = 1779033703 ^ text.length;
  for (let index = 0; index < text.length; index += 1) seed = Math.imul(seed ^ text.charCodeAt(index), 3432918353) << 13 | seed >>> 19;
  return () => {
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507);
    seed = Math.imul(seed ^ (seed >>> 13), 3266489909);
    return (((seed ^= seed >>> 16) >>> 0) / 4294967296);
  };
}

const local = (time) => new Date(time + IST);
const localHour = (time) => local(time).getUTCHours();
const isWeekend = (time) => [0, 6].includes(local(time).getUTCDay());
const season = (time) => SEASON[local(time).getUTCMonth()];
const float = Math.fround;
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

function loadShare(site, time) {
  const hour = localHour(time);
  const band = site.load.find(([from, to]) => hour >= from && hour < to);
  return band ? band[2] : 0.1;
}

/** The hour [start, end) of a month `months` before `now`, aligned to the hour. */
function startOf(now, months) {
  const start = new Date(now.getTime());
  start.setUTCMonth(start.getUTCMonth() - months);
  return Math.floor(start.getTime() / HOUR) * HOUR;
}

function siteOfGateway(fleet, gateway) {
  const row = fleet.gateways.find((candidate) => candidate.GwySerNo === gateway);
  if (!row) throw new Error(`The fleet has no gateway ${gateway}`);
  return row;
}

function buildReadings(fleet, now, months, liveEnergyBase) {
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  const start = startOf(now, months);
  const docs = [];
  fleet.nodes.forEach((node, meterIndex) => {
    const gateway = siteOfGateway(fleet, node.GwySerNo);
    const site = SITES[gateway.siteId] ?? DEFAULT_SITE;
    const random = seeded(node.meterId);
    const scale = 0.85 + 0.03 * (meterIndex % 5);
    const label = `${fleet.meterDefaults.labelPrefix} ${node.meterId.slice(-5)}`.slice(0, 19);
    // The live traffic sends the single-phase packet 153 for NODE00002.
    const packetId = node.NodeSerNo === "NODE00002" ? 153 : 152;
    let kwh = 0;
    let sequence = 0;
    const first = docs.length;
    for (let time = start; time <= end; time += HOUR) {
      const age = now.getTime() - time;
      const power = site.maxKw * scale * loadShare(site, time) * (isWeekend(time) ? site.weekend : 1) * season(time) * (1 + (random() * 2 - 1) * 0.06);
      const sample = age < 60 * DAY || (time / HOUR) % 6 === 0;
      if (time > start) kwh += power; // one hour of this power
      if (!sample) continue;
      const pf = 0.88 + random() * 0.11;
      const volts = [226 + random() * 8, 226 + random() * 8, 226 + random() * 8];
      const amps = volts.map((volt) => (power * 1000) / (3 * volt * pf));
      const thd = () => 1 + random() * 4;
      const hours = (time - start) / HOUR;
      const all = {
        active_energy: kwh, total_power: power,
        voltage_L1: volts[0], voltage_L2: volts[1], voltage_L3: volts[2],
        current_L1: amps[0], current_L2: amps[1], current_L3: amps[2], current_average: (amps[0] + amps[1] + amps[2]) / 3,
        power_L1: power / 3, power_L2: power / 3, power_L3: power / 3,
        power_factor_L1: pf, power_factor_L2: 0.88 + random() * 0.11, power_factor_L3: 0.88 + random() * 0.11, total_power_factor: pf,
        frequency: 49.8 + random() * 0.4, active_energy_export: null,
        reactive_power: power * Math.tan(Math.acos(pf)), apparent_power: power / pf,
        voltage_thd_L1: thd(), voltage_thd_L2: thd(), voltage_thd_L3: thd(),
        current_thd_L1: thd(), current_thd_L2: thd(), current_thd_L3: thd(),
        running_hours: Math.floor(hours),
      };
      const values = {};
      for (const parameter of fleet.parameters) {
        const value = all[parameter.key];
        values[parameter.key] = value === null || parameter.key === "running_hours" ? value : float(value);
      }
      sequence = (sequence % 65535) + 1;
      docs.push({
        tenantId: gateway.tenantId,
        siteId: gateway.siteId,
        meterId: node.meterId,
        ElementAddr: node.ElementAddr,
        NodeType: 1,
        Label: label,
        GwySerNo: node.GwySerNo,
        NodeSerNo: node.NodeSerNo,
        SlaveAddr: node.SlaveAddr,
        JsonPacketID: packetId,
        MsgSeqNo: sequence,
        receivedAt: new Date(time),
        values,
      });
    }
    // Carry on into the live traffic: shift the counter so that it ends where the live meter starts.
    if (liveEnergyBase) {
      const offset = liveEnergyBase(meterIndex) - docs[docs.length - 1].values.active_energy;
      for (let index = first; index < docs.length; index += 1) docs[index].values.active_energy = float(docs[index].values.active_energy + offset);
    }
  });
  return docs;
}

/** Sample times of an AC: 5 minutes for 14 days, hourly up to 3 months, every 6 hours before; oldest first. */
function acTimes(now, months) {
  const start = startOf(now, months);
  const fiveMinutes = Math.floor(now.getTime() / (5 * MINUTE)) * 5 * MINUTE;
  const hourly = now.getTime() - 14 * DAY;
  const threeMonths = new Date(now.getTime());
  threeMonths.setUTCMonth(threeMonths.getUTCMonth() - 3);
  const times = [];
  for (let time = start; time <= fiveMinutes; time += HOUR) {
    const age = now.getTime() - time;
    if (age >= 14 * DAY && (age < now.getTime() - threeMonths.getTime() || (time / HOUR) % 6 === 0)) times.push(time);
  }
  for (let time = Math.ceil(hourly / (5 * MINUTE)) * 5 * MINUTE; time <= fiveMinutes; time += 5 * MINUTE) times.push(time);
  return times.sort((left, right) => left - right);
}

function buildAcEvents(fleet, now, months) {
  const times = acTimes(now, months);
  const docs = [];
  for (const unit of fleet.acUnits) {
    const gateway = siteOfGateway(fleet, unit.GwySerNo);
    const site = SITES[gateway.siteId] ?? DEFAULT_SITE;
    const hasNode = unit.NodeSerNo !== undefined;
    const acId = hasNode ? `ac-${unit.GwySerNo}-${unit.NodeSerNo}-${unit.SlaveAddr}` : `ac-${unit.GwySerNo}-${unit.SlaveAddr}`;
    const random = seeded(acId);
    const suman = unit.nodeType === 1;
    const packetId = suman ? 157 : hasNode ? 104 : 4;
    let comp = Math.floor(random() * 300);
    let fan = comp + Math.floor(random() * 200);
    let previous = null;
    for (const time of times) {
      const hour = localHour(time);
      const open = hour >= site.open[0] && hour < site.open[1] && (site.weekendOpen || !isWeekend(time));
      const on = open && random() < 0.97;
      // The set point moves by a degree between months, so the trend is not a flat line.
      const monthStep = (local(time).getUTCFullYear() * 12 + local(time).getUTCMonth()) % 3;
      const set = Math.min(32, Math.max(18, unit.setTemperature + monthStep - 1));
      const ambient = 24 + (season(time) - 0.72) * 10;
      const room = round(on ? set + 0.3 + random() * 1.5 : ambient + random() * 1.5, 1);
      if (previous !== null && on) {
        comp += (time - previous) / HOUR;
        fan += (time - previous) / HOUR;
      }
      previous = time;
      let currACState;
      if (suman) {
        currACState = {
          IsEventDriven: false, Label: unit.name,
          PcSetTemp: set * 10, CtrlSetTemp: set * 10, CtrlOperatingMode: 0,
          ReturnAirTemp: Math.round(room * 10), SupplyAirTemp: Math.round(room * 10 - (on ? 70 : 0)),
          Humidity1: Math.round(550 + random() * 150), Humidity2: Math.round(550 + random() * 150),
          Comp1Current: on ? Math.round(70 + random() * 25) : 0,
          CompressorStatus: on ? 1 : 0, FanStatus: on ? 1 : 0,
          Comp1RunHours: Math.floor(comp), FanRunHours: Math.floor(fan), AlarmStatus: 0,
          Power: on ? 1 : 0, Mode: "Cool", Temperature: set, "AmbientTemperature(Analog)": room,
        };
      } else {
        currACState = {
          Power: on ? 1 : 0, Mode: "Cool", FanSpeed: Math.floor(random() * 4), Temperature: set,
          "AmbientTemperature(Digital)": Math.round(room * 10), "AmbientTemperature(Analog)": room,
          SwingH: 0, SwingV: 0, OnTimer: 0, OffTimer: 0, Locking: 0, TempLockUpLimit: 30, TempLockLowLimit: 18,
        };
      }
      docs.push({
        tenantId: gateway.tenantId,
        siteId: gateway.siteId,
        acId,
        deviceId: acId,
        GwySerNo: unit.GwySerNo,
        ...(hasNode ? { NodeSerNo: unit.NodeSerNo } : {}),
        SlaveAddr: unit.SlaveAddr,
        JsonPacketID: packetId,
        source: suman ? "periodic" : "manual_remote",
        currACState,
        receivedAt: new Date(time),
      });
    }
  }
  return docs;
}

/** Where the Node-RED Auto traffic starts each meter's energy counter (kWh); the history ends here so the two join. */
export const LIVE_ENERGY_BASE = (meterIndex) => 4_000_000 + meterIndex * 1000;

/** The meter readings and AC events of the `months` before `now` for the fleet of infra/mongo/fleet.json. */
export function buildHistory({ fleet, now, months = 36, liveEnergyBase = undefined }) {
  return { readings: buildReadings(fleet, now, months, liveEnergyBase), acEvents: buildAcEvents(fleet, now, months) };
}

async function main() {
  const { MongoClient } = await import("mongodb");
  const replace = process.argv.includes("--replace");
  const uri = process.env.MONGO_URI ?? "mongodb://localhost:27017/energy?directConnection=true";
  const fleet = JSON.parse(readFileSync(fileURLToPath(new URL("./fleet.json", import.meta.url)), "utf8"));
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const database = client.db();
    const readings = database.collection("readings_energy");
    const events = database.collection("ac_state_events");
    const existing = (await readings.estimatedDocumentCount()) + (await events.estimatedDocumentCount());
    if (existing > 0 && !replace) {
      console.error(`readings_energy and ac_state_events already hold ${existing} documents. Run again with --replace to clear them first.`);
      process.exitCode = 1;
      return;
    }
    if (replace) {
      await readings.deleteMany({});
      await events.deleteMany({});
    }
    const { readings: meterDocs, acEvents } = buildHistory({ fleet, now: new Date(), liveEnergyBase: LIVE_ENERGY_BASE });
    for (const [collection, docs] of [[readings, meterDocs], [events, acEvents]]) {
      for (let index = 0; index < docs.length; index += 5000) await collection.insertMany(docs.slice(index, index + 5000), { ordered: false });
    }
    console.log(`Mock history written: ${meterDocs.length} meter readings and ${acEvents.length} AC events (36 months, up to the current hour).`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
