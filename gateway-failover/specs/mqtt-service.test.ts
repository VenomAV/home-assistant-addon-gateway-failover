import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { mqttBroker } from "../src/supervisor/MqttService.ts"

const answering = (status: number, body: unknown) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
        ),
      ),
    ),
  )

const service = (ssl: boolean) => ({
  result: "ok",
  data: { host: "core-mosquitto", port: 1883, ssl, protocol: "3.1.1", username: "addons", password: "secret" },
})

describe("mqtt service", () => {
  it.effect("finds the broker offered by the supervisor", () =>
    Effect.gen(function* () {
      const broker = yield* mqttBroker(Redacted.make("token")).pipe(Effect.provide(answering(200, service(false))))

      assert.deepStrictEqual(
        { url: broker.url, username: broker.username, password: Redacted.value(broker.password) },
        { url: "mqtt://core-mosquitto:1883", username: "addons", password: "secret" },
      )
    }),
  )

  it.effect("connects over TLS when the broker requires it", () =>
    Effect.gen(function* () {
      const broker = yield* mqttBroker(Redacted.make("token")).pipe(Effect.provide(answering(200, service(true))))

      assert.strictEqual(broker.url, "mqtts://core-mosquitto:1883")
    }),
  )

  it.effect("fails when no broker is offered", () =>
    Effect.gen(function* () {
      const error = yield* mqttBroker(Redacted.make("token")).pipe(
        Effect.provide(answering(400, { result: "error", message: "No mqtt service" })),
        Effect.flip,
      )

      assert.strictEqual(error._tag, "MqttServiceUnavailable")
    }),
  )
})
