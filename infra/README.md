# Local infrastructure

This stack is for local development only. It starts MongoDB 8 as a one-member
`rs0` replica set, Node-RED (which also hosts the MQTT broker), and a browser
viewer for MongoDB. All published ports bind to `127.0.0.1`; no production
broker is configured. The local broker allows anonymous connections only for
this local setup.

| Open in a browser | Address |
|---|---|
| Node-RED editor | <http://localhost:1880> |
| MongoDB (mongo-express) | <http://localhost:8081> |
| API home | <http://localhost:3000> |

## Start and stop

Copy `.env.example` to `.env` at the repository root, then run:

```powershell
docker compose up -d --build
docker compose ps
```

Wait until `mongo` and `node-red` report `healthy`. The ingest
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

## MongoDB in the browser

Open <http://localhost:8081> (mongo-express, local-only; sign in with `MONGO_EXPRESS_USER` / `MONGO_EXPRESS_PASSWORD` from `.env`, default `admin` / `change-me`) and choose
the `energy` database to browse its collections. Set `MONGO_EXPRESS_PORT` in
`.env` to change the port.

## MQTT

The local broker is the **aedes** node in the Node-RED "MQTT broker" tab, listening
on port `1883`. There is no separate broker container. Open the editor at
<http://localhost:1880>: the **Monitor** tab shows every packet in the Debug
sidebar, and the **Doc sample tests** tab publishes sample packets with one click.
Set `MQTT_PORT` in `.env` to change the host-side port mapping and update the
port in `MQTT_URL`. The broker still listens on port `1883` inside the compose
network. Node-RED's own MQTT nodes use broker host `localhost`, port `1883`.
The editor is unauthenticated and local-only. Deploying flows from the editor
briefly disconnects MQTT clients, and they reconnect on their own.

`MQTT_URL` in `.env` is the host-side local endpoint. Inside Compose, the
ingest worker receives `APP_MQTT_URL` as its `MQTT_URL`, defaulting to
`mqtt://node-red:1883` on the compose network. Keep both values local; do not
set them to the production device broker. The optional API profile is only a
workspace placeholder and has no application behavior yet. Follow ingest
processing with:

```powershell
docker compose logs -f ingest
```

The app containers run Node's `--watch` mode and bind-mount their source.
Anonymous broker access is not suitable for production; configure
authentication on the broker before using it anywhere other than this isolated
local development stack.
