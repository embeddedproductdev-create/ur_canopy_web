import {
  MongoClient,
  type Db,
  type Document,
} from "mongodb";
import type { MeterIdentity, RegisterDefinition } from "@energy/contracts";
import { config, isSiteType, type SiteType } from "./config.js";

export interface SimulatorMeter extends MeterIdentity {
  meterId: string;
  tenantId: string;
  siteId: string;
  siteType: SiteType;
  registerTemplate: RegisterDefinition[];
}

export interface SimulatorFleet {
  tenants: Document[];
  sites: Document[];
  gateways: Document[];
  meters: SimulatorMeter[];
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
    const meterId =
      seedNode?.meterId ??
      `${config.nodeDefaults.meterIdPrefix}${meterNumber}`;
    return {
      meterId,
      tenantId: gateway.tenantId,
      siteId: gateway.siteId,
      siteType: site.siteType,
      GwySerNo: gateway.GwySerNo,
      NodeSerNo: nodeNumber,
      SlaveAddr:
        seedNode?.SlaveAddr ??
        ((index % config.nodeDefaults.slaveAddressCycle) + 1),
      registerTemplate: config.meterDefaults.registerTemplate.map((entry) => ({
        ...entry,
      })),
    };
  });

  return {
    tenants: config.tenants.map((tenant) => ({ ...tenant })),
    sites: config.sites.map((site) => ({ ...site })),
    gateways: config.gateways.map((gateway) => ({ ...gateway })),
    meters,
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
        label: `${config.meterDefaults.labelPrefix} ${meter.meterId}`,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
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
