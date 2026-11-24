# Device simulator

The simulator publishes sample-shaped meter readings to the local MQTT broker
and responds to meter/AC commands. It reads the shared fleet and value mapping
from `config/fleet.json`; `MONGO_URI` seeds the corresponding master records.

```powershell
npm run dev --workspace=@energy/simulator -- run --meters 100 --days 1 --speed 288 --scenario faults
npm run dev --workspace=@energy/simulator -- list-scenarios
npm run dev --workspace=@energy/simulator -- ac --meter meter-00001 --packet-id 13
npm run dev --workspace=@energy/simulator -- ac --meter meter-00001 --packet-id 119
```

Meter counts are 10, 100, or 1000. `MQTT_URL` defaults to
`mqtt://localhost:1883` (the broker inside Node-RED); `mqtt://node-red:1883` is accepted in Compose.
Non-local brokers are refused unless `ALLOW_REMOTE=true`. The simulator never
publishes to a command topic. `_simTs` is emitted only when both
`NODE_ENV=development` and `SIM_CLOCK=true`.
