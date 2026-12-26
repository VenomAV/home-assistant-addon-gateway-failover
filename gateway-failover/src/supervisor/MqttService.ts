import { Effect, type Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

const ServiceInfo = Schema.Struct({
  data: Schema.Struct({
    host: Schema.String,
    port: Schema.Int,
    ssl: Schema.Boolean,
    username: Schema.String,
    password: Schema.Redacted(Schema.String),
  }),
})

const decodeServiceInfo = HttpClientResponse.schemaBodyJson(ServiceInfo)

export class MqttServiceUnavailable extends Schema.TaggedError<MqttServiceUnavailable>()("MqttServiceUnavailable", {
  message: Schema.String,
}) {}

export interface MqttBroker {
  readonly url: string
  readonly username: string
  readonly password: Redacted.Redacted<string>
}

export const mqttBroker = Effect.fn("mqttBroker")(
  function* (token: Redacted.Redacted<string>) {
    const client = yield* HttpClient.HttpClient
    const request = HttpClientRequest.get("http://supervisor/services/mqtt").pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.acceptJson,
    )
    const response = yield* client.execute(request).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk))
    const { data } = yield* decodeServiceInfo(response)
    const broker: MqttBroker = {
      url: `${data.ssl ? "mqtts" : "mqtt"}://${data.host}:${data.port}`,
      username: data.username,
      password: data.password,
    }
    return broker
  },
  (effect) => effect.pipe(Effect.mapError((error) => new MqttServiceUnavailable({ message: error.message }))),
)
