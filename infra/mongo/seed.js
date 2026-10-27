const database = db.getSiblingDB("energy");
const now = new Date();
const tenantRows = [
  { tenantId: "tenant-001", siteId: null, slug: "sample-tenant-one", name: "Sample Tenant One" },
  { tenantId: "tenant-002", siteId: null, slug: "sample-tenant-two", name: "Sample Tenant Two" }
];
const siteRows = [
  { tenantId: "tenant-001", siteId: "site-001", name: "Sample Site One" },
  { tenantId: "tenant-001", siteId: "site-002", name: "Sample Site Two" },
  { tenantId: "tenant-002", siteId: "site-003", name: "Sample Site Three" }
];
const gatewayRows = [
  { tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY00013" },
  { tenantId: "tenant-001", siteId: "site-002", GwySerNo: "GWY00014" },
  { tenantId: "tenant-002", siteId: "site-003", GwySerNo: "GWY00015" }
];
const registerTemplate = [
  { ParamIdx: 1, Available: 1, ModbusAddr: 0, DataType: "float32" },
  { ParamIdx: 2, Available: 1, ModbusAddr: 2, DataType: "int16" },
  { ParamIdx: 3, Available: 1, ModbusAddr: 3, DataType: "uint16" },
  { ParamIdx: 4, Available: 1, ModbusAddr: 4, DataType: "float32" }
];
const parameterRows = [
  { ParamIdx: 1, key: "placeholder_parameter_1", unit: "", group: "placeholder", rollupType: "last" },
  { ParamIdx: 2, key: "placeholder_parameter_2", unit: "", group: "placeholder", rollupType: "last" },
  { ParamIdx: 3, key: "placeholder_parameter_3", unit: "", group: "placeholder", rollupType: "last" },
  { ParamIdx: 4, key: "placeholder_parameter_4", unit: "", group: "placeholder", rollupType: "last" }
];
const meters = [];

for (let index = 0; index < 10; index += 1) {
  const gateway = gatewayRows[Math.floor(index / 4)];
  const nodeNumber = String(index + 1).padStart(5, "0");
  meters.push({
    tenantId: gateway.tenantId,
    siteId: gateway.siteId,
    meterId: `meter-${nodeNumber}`,
    GwySerNo: gateway.GwySerNo,
    NodeSerNo: `NODE${nodeNumber}`,
    SlaveAddr: (index % 4) + 1,
    brandKey: "sample-brand",
    registerTemplate,
    enabled: true,
    createdAt: now,
    updatedAt: now
  });
}

async function upsertBy(collection, filter, document) {
  await database.getCollection(collection).replaceOne(
    filter,
    { ...document, createdAt: document.createdAt ?? now, updatedAt: now },
    { upsert: true }
  );
}

for (const tenant of tenantRows) {
  await upsertBy("tenants", { tenantId: tenant.tenantId }, tenant);
}
for (const site of siteRows) {
  await upsertBy("sites", { tenantId: site.tenantId, siteId: site.siteId }, site);
}
for (const gateway of gatewayRows) {
  await upsertBy(
    "gateways",
    { tenantId: gateway.tenantId, GwySerNo: gateway.GwySerNo },
    gateway
  );
}
for (const site of siteRows) {
  await upsertBy(
    "energy_meter_brands",
    { tenantId: site.tenantId, siteId: site.siteId, brandKey: "sample-brand" },
    {
      tenantId: site.tenantId,
      siteId: site.siteId,
      brandKey: "sample-brand",
      name: "Placeholder brand template",
      registerTemplate
    }
  );
  for (const parameter of parameterRows) {
    await upsertBy(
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
  await upsertBy(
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

print("Seeded 2 tenants, 3 sites, 3 gateways, 10 meters, and site-scoped placeholder brand templates and parameters.");
