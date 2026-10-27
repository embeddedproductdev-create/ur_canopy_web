const dbName = "energy";
const database = db.getSiblingDB(dbName);
const existingCollections = new Set(await database.getCollectionNames());

const collections = {
  tenants: "updatedAt",
  sites: "updatedAt",
  gateways: "updatedAt",
  energy_meters: "updatedAt",
  energy_meter_brands: "updatedAt",
  parameter_catalog: "updatedAt",
  meter_commands: "createdAt",
  readings_energy: "receivedAt",
  ac_state_events: "receivedAt",
  rollups_hourly: "periodStart",
  rollups_daily: "periodStart",
  rollups_monthly: "periodStart",
  alert_rules: "updatedAt",
  alerts: "createdAt",
  kpi_settings: "updatedAt",
  dead_letters: "receivedAt",
  raw_packets: "receivedAt",
  packet_dedup: "receivedAt"
};

for (const [name, timeField] of Object.entries(collections)) {
  const validator = {
    $jsonSchema: {
      bsonType: "object",
      required: ["tenantId", "siteId"],
      properties: {
        tenantId: { bsonType: ["string", "null"] },
        siteId: { bsonType: ["string", "null"] }
      }
    }
  };

  if (existingCollections.has(name)) {
    await database.runCommand({
      collMod: name,
      validator,
      validationLevel: "strict",
      validationAction: "error"
    });
  } else {
    await database.createCollection(name, {
      validator,
      validationLevel: "strict",
      validationAction: "error"
    });
    existingCollections.add(name);
  }

  await database.getCollection(name).createIndex(
    { tenantId: 1, siteId: 1, [timeField]: -1 },
    { name: `tenant_site_${timeField}` }
  );
}

await database.tenants.createIndex({ tenantId: 1, slug: 1 }, { unique: true });
await database.sites.createIndex({ tenantId: 1, siteId: 1 }, { unique: true });
await database.gateways.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1 },
  { unique: true }
);
await database.energy_meters.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
  { unique: true, name: "meter_device_identity" }
);
await database.energy_meter_brands.createIndex(
  { tenantId: 1, siteId: 1, brandKey: 1 },
  { unique: true, name: "brand_scope_key" }
);
await database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, key: 1 },
  { unique: true, name: "parameter_scope_key" }
);
await database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, ParamIdx: 1 },
  { unique: true, name: "parameter_scope_index" }
);
await database.raw_packets.createIndex(
  { receivedAt: 1 },
  { expireAfterSeconds: 604800, name: "raw_packets_ttl_7d" }
);
await database.packet_dedup.createIndex(
  {
    tenantId: 1,
    siteId: 1,
    GwySerNo: 1,
    NodeSerNo: 1,
    SlaveAddrKey: 1,
    MsgSeqNoKey: 1,
    payloadHash: 1
  },
  { unique: true, name: "duplicate_packet_fingerprint" }
);
await database.packet_dedup.createIndex(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "duplicate_packet_ttl_24h" }
);
await database.meter_commands.createIndex(
  {
    GwySerNo: 1,
    NodeSerNo: 1,
    SlaveAddr: 1,
    MsgSeqNo: 1,
    status: 1
  },
  { name: "pending_meter_command_match" }
);
await database.readings_energy.createIndex(
  { tenantId: 1, siteId: 1, meterId: 1, receivedAt: -1 },
  { name: "meter_readings_time" }
);
await database.ac_state_events.createIndex(
  { tenantId: 1, siteId: 1, deviceId: 1, receivedAt: -1 },
  { name: "ac_state_device_time" }
);

print(`MongoDB ${dbName} collections and indexes are ready.`);
