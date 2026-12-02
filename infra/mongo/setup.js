const dbName = "energy";
const database = db.getSiblingDB(dbName);
const existingCollections = new Set(database.getCollectionNames());

const collections = {
  sites: "updatedAt",
  gateways: "updatedAt",
  energy_meters: "updatedAt",
  parameter_catalog: "updatedAt",
  meter_commands: "createdAt",
  readings_energy: "receivedAt",
  ac_units: "updatedAt",
  ac_state_events: "receivedAt",
  alerts: "createdAt",
  filter_cleanings: "createdAt",
  dead_letters: "receivedAt",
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

database.sites.createIndex({ tenantId: 1, siteId: 1 }, { unique: true });
database.gateways.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1 },
  { unique: true }
);
database.energy_meters.createIndex(
  { tenantId: 1, siteId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
  { unique: true, name: "meter_device_identity" }
);
database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, key: 1 },
  { unique: true, name: "parameter_scope_key" }
);
database.parameter_catalog.createIndex(
  { tenantId: 1, siteId: 1, ParamIdx: 1 },
  { unique: true, name: "parameter_scope_index" }
);
// The app no longer keeps a copy of every packet (user decision 2026-11-28): drop the old collection.
if (existingCollections.has("raw_packets")) {
  database.raw_packets.drop();
}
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
database.filter_cleanings.createIndex(
  { tenantId: 1, acId: 1, cleanedOn: -1 },
  { name: "filter_cleaning_history" }
);

print(`MongoDB ${dbName} collections and indexes are ready.`);
