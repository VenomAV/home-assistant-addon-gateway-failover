import { Effect, Layer, Queue, Redacted, Schema, Stream } from "effect"
import { connect, type MqttClient } from "mqtt"
import { Broker, type Message } from "../broker/Broker.ts"

export interface Connection {
  readonly url: string
  readonly username: string
  readonly password: Redacted.Redacted<string>
  readonly will: Message
}

class PublishFailed extends Schema.TaggedError<PublishFailed>()("PublishFailed", {
  topic: Schema.String,
  message: Schema.String,
}) {}

const events = <A>(register: (emit: (value: A) => void) => () => void) =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => register((value) => Queue.offerUnsafe(queue, value))),
      (unregister) => Effect.sync(unregister),
    ),
  )

const connected = (client: MqttClient) =>
  events<void>((emit) => {
    const onConnect = () => emit(undefined)
    client.on("connect", onConnect)
    if (client.connected) {
      emit(undefined)
    }
    return () => client.off("connect", onConnect)
  })

const failures = (client: MqttClient) =>
  events<Error>((emit) => {
    client.on("error", emit)
    return () => client.off("error", emit)
  })

export const layer = (connection: Connection) =>
  Layer.effect(
    Broker,
    Effect.gen(function* () {
      const client = yield* Effect.acquireRelease(
        Effect.sync(() =>
          connect(connection.url, {
            username: connection.username,
            password: Redacted.value(connection.password),
            will: { ...connection.will, qos: 0 },
            reconnectPeriod: 5000,
            queueQoSZero: false,
          }),
        ),
        (client) => Effect.promise(() => client.endAsync()),
      )

      yield* failures(client).pipe(
        Stream.runForEach((error) => Effect.logWarning("MQTT error", error.message)),
        Effect.forkScoped,
      )

      const publish = (message: Message) =>
        Effect.callback<void, PublishFailed>((resume) => {
          client.publish(message.topic, message.payload, { qos: 0, retain: message.retain }, (error) =>
            resume(
              error === undefined ? Effect.void : Effect.fail(new PublishFailed({ topic: message.topic, message: error.message })),
            ),
          )
        }).pipe(
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () => Effect.fail(new PublishFailed({ topic: message.topic, message: "timed out" })),
          }),
          Effect.catchTag("PublishFailed", (failure) =>
            Effect.logWarning(`MQTT publish on ${failure.topic} failed`, failure.message),
          ),
        )

      const subscribe = (topic: string) =>
        events<string>((emit) => {
          const onMessage = (received: string, payload: Buffer) => {
            if (received === topic) {
              emit(payload.toString())
            }
          }
          client.on("message", onMessage)
          return () => client.off("message", onMessage)
        }).pipe(
          Stream.merge(
            connected(client).pipe(
              Stream.tap(() => Effect.sync(() => client.subscribe(topic, { qos: 0 }))),
              Stream.drain,
            ),
          ),
        )

      return Broker.of({ publish, connections: connected(client), subscribe })
    }),
  )
