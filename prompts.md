# Prompt 1:

You are setting up the local development environment for an energy-meter data platform. Create the Docker setup only; do not write application code yet.

Context
- Local development only. The client deploys to their own platform later.
- Services: MongoDB 8 as a single-node replica set (rs0), Eclipse Mosquitto 2 as the MQTT broker, and Node-RED (optional dev tool for injecting and watching test packets).
- The real device broker is a production system. Never point anything here at it. Broker host and port must come from environment variables, defaulting to the local Mosquitto.

Deliver
1. docker-compose.yml with the three services, named volumes for data, healthchecks, and a MongoDB init that creates the replica set automatically. Use directConnection=true in connection strings, since members advertise localhost.
2. infra/mosquitto/mosquitto.conf: listener 1883, persistence on, anonymous access allowed for local only, with a clear comment that this is not for production. Keep it ready for a password file later.
3. A .env.example with MONGO_URI, MQTT_URL, MQTT_USERNAME, MQTT_PASSWORD and NODE_ENV. Add .env to .gitignore.
4. Dockerfiles for two Node 24 apps that will exist later (apps/ingest and apps/api): multi-stage, non-root user, and a dev compose profile with a bind mount and watch mode. Mark them as profile "apps" so the base stack runs without them.
5. A short infra/README.md with: start, stop, reset data, how to connect with mongosh and Compass, how to publish and subscribe with mosquitto_pub and mosquitto_sub, and the Node-RED editor URL.

Acceptance
- docker compose up -d brings MongoDB (replica set PRIMARY), Mosquitto and Node-RED to healthy.
- A mosquitto_pub message to GWY00013/message is visible in mosquitto_sub and in a Node-RED MQTT-in node.
- docker compose down -v followed by up recreates everything cleanly.
List the exact commands you ran to verify and their output.

# Prompt 2:
Build the backend foundation for an energy-meter data platform. Node 24, TypeScript, ESM. Work in a monorepo with npm workspaces: packages/contracts, apps/ingest, apps/api, apps/simulator. Docker is already set up (docker-compose.yml, .env.example).

Important rules
- All data and packet examples I give are SAMPLE STRUCTURES, not complete or final. Keep every mapping in data (database documents or config), not hard-coded, so changes are cheap.
- Code must be easy to merge into an existing Node app.js MQTT worker later: write plain functions such as handlePacket(packet, ctx), no framework-specific code in the core logic, and keep MQTT, MongoDB and the clock behind small interfaces.
- Do not create documentation files beyond a short README per app.

Packets (device-to-cloud on {GwySerNo}/message, cloud-to-device on {GwySerNo}/command; route by JsonPacketID)
- Energy meter: 151 (command: Action ADD|UPDATE|REMOVE, Label max 19, RegCount max 30, RegisterMap of {ParamIdx, Available, ModbusAddr, DataType}); 160 (ack: ErrorSource GATEWAY|NODE, ErrorCode, ErrorMsg, Rssi); 152/153 (readings: Readings [{Idx, Available, Raw}], ErrorCode, ErrorMsg).
- AC: 3/103 commands; 13/113 acks; 4/104 manual-remote events; each with a currACState object. Use AmbientTemperature(Analog) only. Group/multi-unicast acks 119, 120, 20, 21 use "Seq".
- Treat the exact schemas as configurable; accept unknown extra fields.

Phase 1 scope
1. packages/contracts: JSON Schemas and TypeScript types for the packets above, error-code tables (separate tables per ErrorSource), and a parameter catalog structure (key, unit, group, rollupType). Include a validator built with Ajv.
2. MongoDB setup script: create collections with indexes for energy_meters, energy_meter_brands, parameter_catalog, meter_commands, readings_energy, ac_state_events, rollups_hourly, rollups_daily, rollups_monthly, alert_rules, alerts, kpi_settings, dead_letters, raw_packets (TTL 7 days). Every document carries tenantId and siteId, indexed together with time. Add a seed script with 2 tenants, 3 sites, 3 gateways, 10 meters, and a sample brand register template with placeholder ParamIdx mapping.
3. apps/ingest skeleton: connect to the broker from MQTT_URL, subscribe to +/message, store each message in raw_packets, validate with Ajv (bad ones go to dead_letters with the reason), route by JsonPacketID to handler stubs. Implement fully: the 160 ack handler (match to a pending row in meter_commands by gateway, node, slave and MsgSeqNo; update status and error fields) and the 152 reading handler (resolve the meter and tenant from GwySerNo, NodeSerNo and SlaveAddr; decode Raw using the meter's register template and the parameter catalog; store named values, null when Available is 0).
4. Duplicate handling: a message is a duplicate if gateway, node, slave and MsgSeqNo match one seen in the last 24 hours AND the values are identical. Use a unique index with a TTL for the window. Batch inserts, unordered, and acknowledge the MQTT message only after the database write.
5. Time: there is no device timestamp. Use receivedAt from an injectable Clock. In development only (NODE_ENV=development and SIM_CLOCK=true), accept an optional _simTs field and use it; in any other environment ignore it.
6. Tests with vitest: schema validation for each sample packet, the duplicate rule, decode of a float and an integer register, the ack matching, and rejection of malformed messages.

Do not implement yet: roll-ups, alerts, the HTTP API, authentication, GPIO, or the debug packet (ID 10).

Acceptance
- npm test passes.
- With docker compose up, publishing a sample 152 packet to GWY00013/message creates one document in readings_energy with named fields, and publishing it again is ignored.
- A malformed packet lands in dead_letters with a reason.
End by listing what you built, what is stubbed, and any assumption you had to make.

# Prompt 3:
Build the Angular 20 front end for an energy-meter and AC monitoring dashboard in apps/web. Start with the foundation and a working shell on mock data; the real API comes later.

Stack (use these, no substitutes)
Angular 20 standalone components, Signals for state with RxJS for streams, Angular Material 20, ngx-bootstrap 20, ng-select, ngx-toastr, Tailwind CSS 3.4.11, Bootstrap 5 utilities where needed, Font Awesome 7, Flaticon Uicons 2.6, ApexCharts 5.3.5 with ng-apexcharts, ExcelJS for exports. Use the default font for now; Be Vietnam Pro will be added at the final merge.

Design source: the client's Figma file [FIGMA_LINK]. Follow it as-is; do not redesign. If you cannot read the Figma file, build clean placeholder layouts and mark each with a TODO naming the Figma frame.

Structure
- core/: auth service (JWT stored safely, claims: tenantId, role, siteIds), HTTP interceptor, role guard, error handling.
- shared/: layout (sidebar, header, notification bell, profile menu), reusable chart wrappers around ng-apexcharts, KPI card, filter bar (date range, state, city, zone), data table with pagination and export, status badges.
- features/: dashboard (Analytical Report), analytics, ac-report, alerts, location, settings (AC list and meter management), testing (placeholder).
- A data layer that talks to services through interfaces; supply a mock implementation with realistic sample data and switch to the real API by configuration. Define the API as an OpenAPI file in packages/contracts so the client can be generated later.
- Role-based menus and routes: platform admin, company admin, site manager, viewer. A user only sees their own company and sites.

Phase 1 scope
1. App shell, login screen, route guards, role-based sidebar.
2. Filter bar and KPI strip (total consumption, energy saved in kWh and rupees, CO2 mitigated, efficacy ratio, running hours) on the dashboard using mock data.
3. Two charts: monthly versus today energy consumption, and set versus room temperature for an AC.
4. Alerts page: paginated table with filters and Export All (Excel).
5. Settings > Meters: list of meters with status; an add/update/remove form where Label is limited to 19 characters, a register table (up to 30 rows with ParamIdx, Available, ModbusAddr, DataType), validation, and a pending/success/error status that mimics the command acknowledgement flow. Everything runs on mock data for now.
6. Responsive for desktop, laptop and tablet. Loading, empty and error states on every list and chart.

Rules
- Keep components small and typed; no any. Use OnPush change detection.
- Do not add libraries beyond the stack above.
- All numbers and names in mock data are samples.

Acceptance
- ng build and ng test pass; lint is clean.
- npm start serves the app; logging in as each of the four mock roles shows the correct menu and data scope.
- Add a meter with a 20-character label is rejected; with 19 characters it shows the pending state and then success.
List what you built, what is a placeholder, and what you need from me (Figma access, API contract decisions).

# Prompt 4:
Build the device simulator in apps/simulator for the energy-meter platform. It publishes realistic, sample-shaped packets to the local MQTT broker so the ingest worker can be tested without real devices. Node 24, TypeScript, ESM. Reuse the schemas and builders from packages/contracts so the simulator and ingest worker cannot drift apart.

Rules
- Broker address comes only from MQTT_URL (default: the local Mosquitto). Refuse to start if the URL does not point to localhost or the compose service name, unless ALLOW_REMOTE=true is set explicitly. Never publish to a /command topic on a remote broker.
- All packet shapes and parameter values are SAMPLE structures. Keep the parameter map, value ranges, and fault rates in a config file, not in code.
- No documentation files beyond a short README.

Build
1. Fleet: read a seed config (tenants, sites, gateways, nodes, meters) and make sure the same fleet exists in the master collections (reuse the seed script from the ingest app). A command-line option sets the number of meters (10, 100, 1000).
2. Energy readings (152): one packet per meter every 5 minutes, with each meter at its own offset inside the 5 minutes (hash of the meter id mod 300 seconds). Values follow a daily load pattern for each site type (office, mall, factory) plus noise. Cumulative energy only increases: kWh += kW x dt. Voltage near 230 V, frequency near 50 Hz, a power factor and THD in plausible ranges. Use the meter's register template: values with Available 0 are sent with Raw 0.
3. AC packets: acknowledgements 13 and 113, manual-remote events 4 and 104, with currACState, and the group and multi-unicast acknowledgements 119, 120, 20, 21 on request.
4. Command responder: subscribe to +/command. Answer a 151 (ADD, UPDATE, REMOVE) with a 160. Follow the rules: ADD on an existing slave returns MODBUS_DEVICE_ALREADY_EXISTS, UPDATE on a missing one returns MODBUS_DEVICE_NOT_FOUND, plus registry full, missing label and node timeout (no reply). Reply latency and failure rates are configurable.
5. Fault scenarios, selected by name and run on chosen meters: duplicate delivery (same packet and MsgSeqNo twice), counter reset, offline gap, bad JSON, missing required field, out-of-range value, delayed burst of old messages, out-of-order delivery, node communication timeout.
6. Clock: a speed option (for example 1 day in 5 minutes). In development only (NODE_ENV=development and SIM_CLOCK=true) add a _simTs field to each packet with the simulated time; the ingest worker already uses it.
7. Known answer: the simulator tracks the true energy each meter used. At the end of a run, print the expected hourly totals per meter as JSON to the console (not a file), so they can be compared with the roll-ups later.
8. Command line: sim run --meters 100 --days 1 --speed 288 --scenario faults. Also sim list-scenarios.
9. Tests with vitest: every generated packet validates against its schema; the counter never decreases except in the reset scenario; offsets are spread; the expected totals match a manual calculation on a small run.

Acceptance
- npm test passes.
- A 100-meter, 1-day, fault-free run produces about 28,800 readings; the ingest worker stores each exactly once and none land in dead_letters.
- Each fault scenario produces the expected outcome in the worker (deduplicated, rejected to dead_letters, or stored).
- Starting the simulator against a non-local broker without ALLOW_REMOTE=true fails with a clear message.
End with what you built, the scenario list with expected outcomes, and any assumption.