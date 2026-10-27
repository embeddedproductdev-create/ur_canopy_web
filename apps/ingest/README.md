# Ingest app

Node 24 TypeScript ESM MQTT-to-Mongo worker. Configure `MQTT_URL`, `MONGO_URI`,
and optional broker credentials. Register arrays are interpreted as big-endian
16-bit Modbus words; scalar `Raw` values are treated as already decoded values.
It persists raw packets before schema
validation, records invalid packets in `dead_letters`, and currently handles
meter acknowledgements and energy readings. Other configured packet routes
are stubs.
