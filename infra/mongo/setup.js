const dbName = "energy";
const database = db.getSiblingDB(dbName);
const existingCollections = new Set(database.getCollectionNames());

const collections = {
  tenants: "updatedAt",
  sites: "updatedAt",
  gateways: "updatedAt",
  energy_meters: "updatedAt",
  energy_meter_brands: "updatedAt",
  parameter_catalog: "updatedAt",
  meter_commands: "createdAt",
  readings_energy: "receivedAt",
  ac_units: "updatedAt",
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
    database.runCommand({
      collMod: name,
      validator,
      validationLevel: "strict",
      validationAction: "error"
    });
  } else {
    database.createCollection(name, {
      validator,
      validationLevel: "strict",
      validationAction: "error"
    });
    existingCollections.add(name);
  }

  database.getCollection(name).createIndex(
    { tenantId: 1, siteId: 1, [timeField]: -1 },
    { name: `tenant_site_${timeField}` }
  );
}

database.tenants.createIndex({ tenantId: 1, slug: 1 }, { unique: true });
database.sites.createIndex({ tenantId: 1, siteId: 1 }, { unique: true });
database.gateways.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1 },
  { unique: true }
);
database.energy_meters.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
  { unique: true, name: "meter_device_identity" }
);
database.energy_meter_brands.createIndex(
  { tenantId: 1, siteId: 1, brandKey: 1 },
  { unique: true, name: "brand_scope_key" }
);
database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, key: 1 },
  { unique: true, name: "parameter_scope_key" }
);
database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, ParamIdx: 1 },
  { unique: true, name: "parameter_scope_index" }
);
// Raw packets are the audit log and are kept forever. Earlier setups created a 7-day TTL
// index; drop it so existing databases stop expiring packets.
if (
  database.raw_packets
    .getIndexes()
    .some((index) => index.name === "raw_packets_ttl_7d")
) {
  database.raw_packets.dropIndex("raw_packets_ttl_7d");
}
database.raw_packets.createIndex(
  { receivedAt: 1 },
  { name: "raw_packets_received_at" }
);
database.packet_dedup.createIndex(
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
database.packet_dedup.createIndex(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "duplicate_packet_ttl_24h" }
);
database.meter_commands.createIndex(
  {
    GwySerNo: 1,
    NodeSerNo: 1,
    SlaveAddr: 1,
    MsgSeqNo: 1,
    status: 1
  },
  { name: "pending_meter_command_match" }
);
database.meter_commands.createIndex(
  { GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "one_pending_command_per_meter"
  }
);
database.meter_commands.createIndex(
  { tenantId: 1, meterId: 1, createdAt: -1 },
  { name: "meter_command_history" }
);
database.readings_energy.createIndex(
  { tenantId: 1, siteId: 1, meterId: 1, receivedAt: -1 },
  { name: "meter_readings_time" }
);
database.ac_units.createIndex(
  { tenantId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
  { unique: true, name: "ac_unit_device_identity" }
);
database.ac_units.createIndex(
  { tenantId: 1, acId: 1 },
  { unique: true, name: "ac_unit_id" }
);
database.ac_state_events.createIndex(
  { tenantId: 1, siteId: 1, deviceId: 1, receivedAt: -1 },
  { name: "ac_state_device_time" }
);

print(`MongoDB ${dbName} collections and indexes are ready.`);
