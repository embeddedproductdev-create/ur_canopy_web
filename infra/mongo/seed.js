const database = db.getSiblingDB("energy");
const now = new Date();
const fleetConfig = JSON.parse(
  fs.readFileSync("/scripts/fleet.json", "utf8")
);
const siteRows = fleetConfig.sites;
const gatewayRows = fleetConfig.gateways;
const registerTemplate = fleetConfig.meterDefaults.registerTemplate;
const parameterRows = fleetConfig.parameters;
const siteById = new Map(siteRows.map((site) => [site.siteId, site]));
const gatewayBySerial = new Map(
  gatewayRows.map((gateway) => [gateway.GwySerNo, gateway])
);
const meters = fleetConfig.nodes.map((node) => {
  const gateway = gatewayBySerial.get(node.GwySerNo);
  const site = gateway && siteById.get(gateway.siteId);
  if (!gateway || !site) {
    throw new Error(`Fleet seed has no gateway or site for node ${node.NodeSerNo}`);
  }
  return {
    ...node,
    tenantId: gateway.tenantId,
    siteId: gateway.siteId,
    NodeType: 1,
    // The same label the meter's readings carry (Node-RED auto traffic).
    label: `${fleetConfig.meterDefaults.labelPrefix} ${node.meterId.slice(-5)}`.slice(0, 19),
    registerTemplate,
    enabled: true,
    createdAt: now,
    updatedAt: now
  };
});

function upsertBy(collection, filter, document) {
  database.getCollection(collection).replaceOne(
    filter,
    { ...document, createdAt: document.createdAt ?? now, updatedAt: now },
    { upsert: true }
  );
}

for (const site of siteRows) {
  // Insert only: sites are editable in the app, so a re-seed must not undo an administrator's changes.
  database.sites.updateOne(
    { tenantId: site.tenantId, siteId: site.siteId },
    { $setOnInsert: { ...site, createdAt: now, updatedAt: now } },
    { upsert: true }
  );
}
for (const gateway of gatewayRows) {
  upsertBy(
    "gateways",
    { tenantId: gateway.tenantId, GwySerNo: gateway.GwySerNo },
    gateway
  );
}
for (const site of siteRows) {
  // Remove catalog rows that clash with the configured numbering (for example the old
  // 1-based ParamIdx rows) so the upserts below do not hit the unique key/ParamIdx indexes.
  database.getCollection("parameter_catalog").deleteMany({
    tenantId: site.tenantId,
    siteId: site.siteId,
    $or: parameterRows.flatMap((parameter) => [
      { key: parameter.key, ParamIdx: { $ne: parameter.ParamIdx } },
      { ParamIdx: parameter.ParamIdx, key: { $ne: parameter.key } }
    ])
  });
  for (const parameter of parameterRows) {
    upsertBy(
      "parameter_catalog",
      {
        tenantId: site.tenantId,
        siteId: site.siteId,
        ParamIdx: parameter.ParamIdx
      },
      // The catalog row as the Parameter List has it.
      {
        tenantId: site.tenantId,
        siteId: site.siteId,
        ParamIdx: parameter.ParamIdx,
        key: parameter.key,
        unit: parameter.unit,
        description: parameter.description
      }
    );
  }
}
for (const meter of meters) {
  upsertBy(
    "energy_meters",
    {
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: meter.SlaveAddr
    },
    meter
  );
}

// AC units: insert only, so a rename, a removal or a recorded state survives a re-seed.
for (const unit of fleetConfig.acUnits) {
  const gateway = gatewayBySerial.get(unit.GwySerNo);
  if (!gateway) {
    throw new Error(`Fleet seed has no gateway ${unit.GwySerNo} for AC unit "${unit.name}"`);
  }
  database.ac_units.updateOne(
    { tenantId: gateway.tenantId, GwySerNo: unit.GwySerNo, NodeSerNo: unit.NodeSerNo, SlaveAddr: unit.SlaveAddr },
    {
      $setOnInsert: {
        acId: `ac-${unit.GwySerNo}-${unit.NodeSerNo}-${unit.SlaveAddr}`,
        siteId: gateway.siteId,
        name: unit.name,
        location: unit.location,
        enabled: true,
        state: null,
        lastSeenAt: null,
        createdAt: now,
        updatedAt: now
      }
    },
    { upsert: true }
  );
}

print(`Seeded ${siteRows.length} sites, ${gatewayRows.length} gateways, ${meters.length} meters, ${fleetConfig.acUnits.length} AC units and the meter parameter catalog.`);
