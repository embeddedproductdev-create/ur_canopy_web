import {
  MongoClient,
  type Db,
  type Document,
} from "mongodb";
import {
  normalizeRegisterDataType,
  type MeterIdentity,
  type RegisterDefinition,
} from "@energy/contracts";
import { config, isSiteType, type SiteType } from "./config.js";

export interface SimulatorMeter extends MeterIdentity {
  SlaveAddr: number;
  meterId: string;
  tenantId: string;
  siteId: string;
  siteType: SiteType;
  ElementAddr: number;
  NodeType: 1;
  readingPacketId: 152 | 153;
  label?: string;
  registerTemplate: RegisterDefinition[];
}

/** An AC unit streaming state. `acId` follows the API's rule: ac-<gateway>-<node>-<slave>. */
export interface SimulatorAcUnit {
  acId: string;
  tenantId: string;
  siteId: string;
  siteType: SiteType;
  name: string;
  GwySerNo: string;
  NodeSerNo: string;
  /** BLE Mesh address of the RS485 node the controller sits on. */
  ElementAddr: number;
  SlaveAddr: number;
  setTemperature: number;
  location: { label: string; lat: number; lng: number };
}

export interface SimulatorFleet {
  tenants: Document[];
  sites: Document[];
  gateways: Document[];
  meters: SimulatorMeter[];
  acUnits: SimulatorAcUnit[];
}

function createAcUnits(): SimulatorAcUnit[] {
  const siteById = new Map(config.sites.map((site) => [site.siteId, site]));
  return config.acUnits.map((entry) => {
    const gateway = config.gateways.find((candidate) => candidate.GwySerNo === entry.GwySerNo);
    if (!gateway) throw new Error(`Fleet seed has no gateway ${entry.GwySerNo} for AC unit "${entry.name}"`);
    const site = siteById.get(gateway.siteId);
    if (!site || !isSiteType(site.siteType)) {
      throw new Error(`Fleet seed has no usable site for AC unit "${entry.name}"`);
    }
    return {
      acId: `ac-${entry.GwySerNo}-${entry.NodeSerNo}-${entry.SlaveAddr}`,
      tenantId: gateway.tenantId,
      siteId: gateway.siteId,
      siteType: site.siteType,
      name: entry.name,
      GwySerNo: entry.GwySerNo,
      NodeSerNo: entry.NodeSerNo,
      ElementAddr: entry.ElementAddr,
      SlaveAddr: entry.SlaveAddr,
      setTemperature: entry.setTemperature,
      location: { ...entry.location },
    };
  });
}

function isReadingPacketId(value: number): value is 152 | 153 {
  return value === 152 || value === 153;
}

export function createFleet(meterCount: number): SimulatorFleet {
  if (![10, 100, 1000].includes(meterCount)) {
    throw new Error("Meter count must be one of 10, 100, or 1000");
  }

  const siteById = new Map(config.sites.map((site) => [site.siteId, site]));
  const gatewayBySerial = new Map(
    config.gateways.map((gateway) => [gateway.GwySerNo, gateway]),
  );
  const meters = Array.from({ length: meterCount }, (_, index) => {
    const seedNode = config.nodes[index];
    const gateway =
      seedNode === undefined
        ? config.gateways[index % config.gateways.length]
        : gatewayBySerial.get(seedNode.GwySerNo);
    if (!gateway) {
      throw new Error(`Fleet seed has no gateway for meter index ${index}`);
    }
    const site = siteById.get(gateway.siteId);
    if (!site) {
      throw new Error(`Fleet seed has no site for gateway ${gateway.GwySerNo}`);
    }
    if (!isSiteType(site.siteType)) {
      throw new Error(`Unsupported site type "${site.siteType}" in fleet config`);
    }
    const meterNumber = String(index + 1).padStart(
      config.nodeDefaults.meterIdDigits,
      "0",
    );
    const nodeNumber = seedNode?.NodeSerNo ??
      `${config.nodeDefaults.nodeSerialPrefix}${String(index + 1).padStart(
        config.nodeDefaults.nodeSerialDigits,
        "0",
      )}`;
    const readingPacketId = seedNode?.readingPacketId ?? 152;
    if (!isReadingPacketId(readingPacketId)) {
      throw new Error(
        `Unsupported reading packet ID "${readingPacketId}" for node ${nodeNumber}`,
      );
    }
    const meterId =
      seedNode?.meterId ??
      `${config.nodeDefaults.meterIdPrefix}${meterNumber}`;
    const registerTemplate = config.meterDefaults.registerTemplate.map((entry) => {
      const DataType = normalizeRegisterDataType(entry.DataType);
      if (DataType === null) {
        throw new Error(`Unsupported register DataType "${entry.DataType}"`);
      }
      return {
        ParamIdx: entry.ParamIdx,
        Available: entry.Available === 0 ? 0 : 1,
        ModbusAddr: entry.ModbusAddr,
        DataType,
      };
    });
    return {
      meterId,
      tenantId: gateway.tenantId,
      siteId: gateway.siteId,
      siteType: site.siteType,
      GwySerNo: gateway.GwySerNo,
      NodeSerNo: nodeNumber,
      ElementAddr: seedNode?.ElementAddr ?? index + 5,
      NodeType: 1 as const,
      readingPacketId,
      label: `${config.meterDefaults.labelPrefix} ${meterId.slice(-5)}`.slice(0, 19),
      SlaveAddr:
        seedNode?.SlaveAddr ??
        ((index % config.nodeDefaults.slaveAddressCycle) + 1),
      registerTemplate,
    };
  });

  return {
    tenants: config.tenants.map((tenant) => ({ ...tenant })),
    sites: config.sites.map((site) => ({ ...site })),
    gateways: config.gateways.map((gateway) => ({ ...gateway })),
    meters,
    acUnits: createAcUnits(),
  };
}

async function upsert(
  database: Db,
  collectionName: string,
  filter: Document,
  document: Document,
): Promise<void> {
  await database.collection(collectionName).replaceOne(
    filter,
    {
      ...document,
      createdAt: document.createdAt ?? new Date(),
      updatedAt: new Date(),
    },
    { upsert: true },
  );
}

export async function ensureFleetInDatabase(
  database: Db,
  fleet: SimulatorFleet,
): Promise<void> {
  const now = new Date();
  for (const tenant of fleet.tenants) {
    await upsert(
      database,
      "tenants",
      { tenantId: tenant.tenantId },
      { ...tenant, createdAt: now, updatedAt: now },
    );
  }
  for (const site of fleet.sites) {
    await upsert(
      database,
      "sites",
      { tenantId: site.tenantId, siteId: site.siteId },
      { ...site, createdAt: now, updatedAt: now },
    );
  }
  for (const gateway of fleet.gateways) {
    await upsert(
      database,
      "gateways",
      { tenantId: gateway.tenantId, GwySerNo: gateway.GwySerNo },
      { ...gateway, createdAt: now, updatedAt: now },
    );
  }

  for (const site of fleet.sites) {
    const parameters = config.parameters.map((parameter) => ({
      ...parameter,
      tenantId: site.tenantId,
      siteId: site.siteId,
      createdAt: now,
      updatedAt: now,
    }));
    // Remove catalog rows that clash with the configured numbering (for example the old
    // 1-based ParamIdx rows) so the upserts below do not hit the unique key/ParamIdx indexes.
    await database.collection("parameter_catalog").deleteMany({
      tenantId: site.tenantId,
      siteId: site.siteId,
      $or: config.parameters.flatMap((parameter) => [
        { key: parameter.key, ParamIdx: { $ne: parameter.ParamIdx } },
        { ParamIdx: parameter.ParamIdx, key: { $ne: parameter.key } },
      ]),
    });
    for (const parameter of parameters) {
      await upsert(
        database,
        "parameter_catalog",
        {
          tenantId: site.tenantId,
          siteId: site.siteId,
          ParamIdx: parameter.ParamIdx,
        },
        parameter,
      );
    }
    await upsert(
      database,
      "energy_meter_brands",
      {
        tenantId: site.tenantId,
        siteId: site.siteId,
        brandKey: config.meterDefaults.brandKey,
      },
      {
        tenantId: site.tenantId,
        siteId: site.siteId,
        brandKey: config.meterDefaults.brandKey,
        name: "Sample register template",
        registerTemplate: config.meterDefaults.registerTemplate,
        createdAt: now,
        updatedAt: now,
      },
    );
  }

  for (const meter of fleet.meters) {
    await upsert(
      database,
      "nodes",
      {
        tenantId: meter.tenantId,
        GwySerNo: meter.GwySerNo,
        NodeSerNo: meter.NodeSerNo,
      },
      {
        tenantId: meter.tenantId,
        siteId: meter.siteId,
        GwySerNo: meter.GwySerNo,
        NodeSerNo: meter.NodeSerNo,
        ElementAddr: meter.ElementAddr,
        NodeType: meter.NodeType,
        provisioned: true,
        provisionedAt: now,
      },
    );
  }

  for (const meter of fleet.meters) {
    await upsert(
      database,
      "energy_meters",
      {
        tenantId: meter.tenantId,
        siteId: meter.siteId,
        GwySerNo: meter.GwySerNo,
        NodeSerNo: meter.NodeSerNo,
        SlaveAddr: meter.SlaveAddr,
      },
      {
        ...meter,
        brandKey: config.meterDefaults.brandKey,
        label: meter.label,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    );
  }

  // AC units are only created, never rewritten: a rename, a removal or a state ingest recorded
  // must survive a simulator restart.
  for (const unit of fleet.acUnits) {
    await database.collection("ac_units").updateOne(
      {
        tenantId: unit.tenantId,
        GwySerNo: unit.GwySerNo,
        NodeSerNo: unit.NodeSerNo,
        SlaveAddr: unit.SlaveAddr,
      },
      {
        $setOnInsert: {
          acId: unit.acId,
          siteId: unit.siteId,
          name: unit.name,
          location: unit.location,
          enabled: true,
          state: null,
          lastSeenAt: null,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }
}

export async function seedFleet(mongoUri: string, fleet: SimulatorFleet): Promise<void> {
  const client = new MongoClient(mongoUri);
  await client.connect();
  try {
    await ensureFleetInDatabase(client.db(), fleet);
  } finally {
    await client.close();
  }
}
