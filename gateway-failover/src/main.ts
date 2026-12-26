import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Clock, Config, Effect, FileSystem, Layer, Schedule, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import * as AcceleratedClock from "./accelerated-clock/AcceleratedClock.ts"
import { runFailover } from "./failover/Failover.ts"
import * as ModeFile from "./mode-file/ModeFile.ts"
import * as MqttJs from "./mqtt-js/MqttJs.ts"
import * as MqttStatus from "./mqtt/MqttStatus.ts"
import { Options } from "./options/Options.ts"
import * as RoutedProbe from "./routed-probe/RoutedProbe.ts"
import { mqttBroker } from "./supervisor/MqttService.ts"
import * as SupervisorNetwork from "./supervisor/SupervisorNetwork.ts"

const optionsPath = "/data/options.json"
const modePath = "/data/mode.json"

const decodeOptions = Schema.decodeEffect(Schema.fromJsonString(Options))

const application = Effect.gen(function* () {
  const token = yield* Config.Redacted("SUPERVISOR_TOKEN")
  const fileSystem = yield* FileSystem.FileSystem
  const rawOptions = yield* fileSystem.readFileString(optionsPath)
  const options = yield* decodeOptions(rawOptions)
  const broker = yield* mqttBroker(token).pipe(
    Effect.tapError((error) => Effect.logWarning("Waiting for the MQTT service", error.message)),
    Effect.retry({ schedule: Schedule.spaced("10 seconds"), times: 30 }),
  )

  const modeSetting = ModeFile.layer(modePath)
  const brokerConnection = MqttJs.layer({
    ...broker,
    will: { topic: MqttStatus.availabilityTopic, payload: "offline", retain: true },
  })
  const failoverLayer = Layer.mergeAll(
    RoutedProbe.layer(options),
    SupervisorNetwork.layer(options, token),
    modeSetting,
    MqttStatus.layer.pipe(Layer.provide(Layer.merge(brokerConnection, modeSetting))),
  )

  yield* Effect.logInfo("Gateway failover started", `interface ${options.interface}`)
  return yield* runFailover.pipe(Effect.provide(failoverLayer))
})

const platform = Layer.merge(NodeServices.layer, FetchHttpClient.layer)

const program = Effect.gen(function* () {
  const timeScale = yield* Config.Int("TIME_SCALE").pipe(Config.withDefault(1))
  if (timeScale === 1) {
    return yield* application
  }
  yield* Effect.logWarning("Running on an accelerated clock", `scale ${timeScale}`)
  return yield* application.pipe(Effect.provideService(Clock.Clock, AcceleratedClock.make(timeScale)))
})

NodeRuntime.runMain(program.pipe(Effect.provide(platform)))
