# Local infrastructure

This stack is for local development only. It starts MongoDB 8 as a one-member
`rs0` replica set, Mosquitto, and Node-RED. All published ports bind to
`127.0.0.1`; no production broker is configured. Mosquitto allows anonymous
connections only for this local setup.

## Start and stop

Copy `.env.example` to `.env` at the repository root, then run:

```powershell
docker compose up -d --build
docker compose ps
```

Wait until `mongo`, `mosquitto`, and `node-red` report `healthy`. The ingest
worker starts by default after the database setup completes. The
`mongo-rs-init` one-shot service creates `rs0` and waits for it to become
PRIMARY. MongoDB advertises `localhost:27017`, so client connection strings
must use `directConnection=true`.

The API placeholder is optional and can be started with:

```powershell
docker compose --profile apps up -d --build
```

Stop the services but keep their data:

```powershell
docker compose down
```

Reset all local stack and development dependency data:

```powershell
docker compose down -v
docker compose up -d
```

## MongoDB access

Connect with `mongosh`:

```powershell
mongosh "mongodb://localhost:27017/energy?directConnection=true"
```

Confirm the server is PRIMARY:

```powershell
mongosh "mongodb://localhost:27017/admin?directConnection=true" --eval "db.hello().isWritablePrimary"
```

In MongoDB Compass, use this connection string:

```text
mongodb://localhost:27017/energy?directConnection=true
```

The default local MongoDB port is `27017`; set `MONGO_PORT` in `.env` to
change its host-side published port and update the client URI accordingly.

## MQTT

The local broker listens on port `1883`. In two terminals, subscribe and then
publish a test packet:

```powershell
docker compose exec mosquitto mosquitto_sub -h localhost -t GWY00013/message -v
```

```powershell
docker compose exec mosquitto mosquitto_pub -h localhost -t GWY00013/message -m "test packet"
```

For host-installed Mosquitto clients, replace `-h localhost` above with
`-h 127.0.0.1`. Set `MQTT_PORT` in `.env` to change its host-side port mapping
and update the port in `MQTT_URL`. The broker still listens on port `1883`
inside the compose network. In Node-RED, open the editor at
<http://localhost:1880>, add an **MQTT in** node, and configure its broker
host as `mosquitto`, port `1883`, and topic `GWY00013/message`. Connect it to
a Debug node to view packets. The editor is unauthenticated and local-only.

`MQTT_URL` in `.env` is the host-side local endpoint. Inside Compose, the
ingest worker receives `APP_MQTT_URL` as its `MQTT_URL`, defaulting to
`mqtt://mosquitto:1883` on the compose network. Keep both values local; do not
set them to the production device broker. The optional API profile is only a
workspace placeholder and has no application behavior yet. Follow ingest
processing with:

```powershell
docker compose logs -f ingest
```

The app containers run Node's `--watch` mode and bind-mount their source.
Mosquitto anonymous access is not suitable for production; configure a
password file and disable anonymous access before using Mosquitto anywhere
other than this isolated local development stack.
