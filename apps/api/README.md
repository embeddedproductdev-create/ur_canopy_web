# API app

Node 24 TypeScript ESM. Tenant-scoped meter management: `GET /meters`,
`GET /meters/:id`, `GET /meters/:id/commands`, `POST /meters`, `PUT /meters/:id`,
`DELETE /meters/:id`, plus `GET /sites` and a development-only
`POST /auth/dev-login`. Contract: `packages/contracts/openapi.yaml`.

Each write publishes a 151 to `{GwySerNo}/command`, then holds the request until
the ingest worker records the 160 ack (watched through a change stream) or
`COMMAND_TIMEOUT_MS` (default 30000) expires. `COMMAND_RETRIES` (default 0)
re-publishes the same MsgSeqNo.

Environment: `JWT_DEV_SECRET` (required), `API_PORT`, `MONGO_URI`, `MQTT_URL`,
`WEB_ORIGIN`. Remote brokers are refused unless `ALLOW_REMOTE=true`.

Run locally: `docker compose --profile apps up -d`, start the simulator
(`npm run dev --workspace=@energy/simulator -- run --meters 10`), then
`npm run start:api --workspace=@energy/web`.
