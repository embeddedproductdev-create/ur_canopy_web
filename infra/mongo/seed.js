const database = db.getSiblingDB("energy");
const now = new Date();
const fleetConfig = JSON.parse(
  fs.readFileSync("/scripts/fleet.json", "utf8")
);
const tenantRows = fleetConfig.tenants;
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
    siteType: site.siteType,
    brandKey: fleetConfig.meterDefaults.brandKey,
    registerTemplate,
    enabled: true,
    siteName: site.name,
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

for (const tenant of tenantRows) {
  upsertBy("tenants", { tenantId: tenant.tenantId }, tenant);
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
  upsertBy(
    "energy_meter_brands",
    {
      tenantId: site.tenantId,
      siteId: site.siteId,
      brandKey: fleetConfig.meterDefaults.brandKey
    },
    {
      tenantId: site.tenantId,
      siteId: site.siteId,
      brandKey: fleetConfig.meterDefaults.brandKey,
      name: "Placeholder brand template",
      registerTemplate
    }
  );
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
      { tenantId: site.tenantId, siteId: site.siteId, ...parameter }
    );
  }
}
for (const meter of meters) {
  const site = siteRows.find((row) => row.siteId === meter.siteId);
  upsertBy(
    "energy_meters",
    {
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: meter.SlaveAddr
    },
    { ...meter, siteName: site.name }
  );
}

print(`Seeded ${tenantRows.length} tenants, ${siteRows.length} sites, ${gatewayRows.length} gateways, ${meters.length} meters, and shared simulator templates.`);
