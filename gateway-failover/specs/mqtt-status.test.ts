import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Layer, Option, PubSub, Ref, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Broker, type Message } from "../src/broker/Broker.ts"
import type { Mode } from "../src/domain/Mode.ts"
import { SwitchFailure } from "../src/domain/Problem.ts"
import type { Status } from "../src/domain/Status.ts"
import { ModeSetting } from "../src/mode/ModeSetting.ts"
import * as MqttStatus from "../src/mqtt/MqttStatus.ts"
import { StatusPublisher } from "../src/status/StatusPublisher.ts"

const healthy: Status = { active: Option.some("primary"), primaryUp: true, backupUp: true, problem: Option.none() }

const broker = Effect.gen(function* () {
  const published = yield* Ref.make<ReadonlyArray<Message>>([])
  const connections = yield* PubSub.unbounded<void>()
  const incoming = yield* PubSub.unbounded<{ readonly topic: string; readonly payload: string }>()
  const mode = yield* Ref.make<Mode>("observe")
  const fakeBroker = Broker.of({
    publish: (message) => Ref.update(published, (all) => [...all, message]),
    connections: Stream.fromPubSub(connections),
    subscribe: (topic) =>
      Stream.fromPubSub(incoming).pipe(
        Stream.filter((message) => message.topic === topic),
        Stream.map((message) => message.payload),
      ),
  })
  const modeSetting = ModeSetting.of({ current: Ref.get(mode), change: (next) => Ref.set(mode, next) })
  const scope = yield* Scope.make()
  const context = yield* Layer.buildWithScope(
    MqttStatus.layer.pipe(
      Layer.provide(Layer.mergeAll(Layer.succeed(Broker, fakeBroker), Layer.succeed(ModeSetting, modeSetting))),
    ),
    scope,
  )
  yield* TestClock.adjust("0 seconds")
  const settle = TestClock.adjust("0 seconds")
  return {
    connect: PubSub.publish(connections, undefined).pipe(Effect.andThen(settle)),
    receive: (topic: string, payload: string) => PubSub.publish(incoming, { topic, payload }).pipe(Effect.andThen(settle)),
    publish: (status: Status) =>
      StatusPublisher.pipe(
        Effect.flatMap((publisher) => publisher.publish(status)),
        Effect.provideContext(context),
        Effect.andThen(settle),
      ),
    stop: Scope.close(scope, Exit.void),
    published: Ref.get(published),
    mode: Ref.get(mode),
  }
})

const on = (messages: ReadonlyArray<Message>, topic: string) => messages.filter((message) => message.topic === topic)

const lastState = (messages: ReadonlyArray<Message>) => {
  const state = on(messages, "gateway_failover/state").at(-1)
  return state === undefined ? undefined : { retain: state.retain, payload: JSON.parse(state.payload) }
}

describe("mqtt status", () => {
  it.effect("announces the device, its availability and its mode on connection", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.connect

      const messages = yield* mqtt.published
      const discovery = on(messages, "homeassistant/device/gateway_failover/config")
      assert.strictEqual(discovery.length, 1)
      assert.deepStrictEqual(Object.keys(JSON.parse(discovery[0]?.payload ?? "{}").components), [
        "active_link",
        "primary_link",
        "backup_link",
        "problem",
        "mode",
      ])
      assert.deepStrictEqual(on(messages, "gateway_failover/availability"), [
        { topic: "gateway_failover/availability", payload: "online", retain: true },
      ])
      assert.deepStrictEqual(on(messages, "gateway_failover/mode"), [
        { topic: "gateway_failover/mode", payload: "observe", retain: true },
      ])
    }),
  )

  it.effect("publishes the status as retained state", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.publish(healthy)

      const messages = yield* mqtt.published
      assert.deepStrictEqual(lastState(messages), {
        retain: true,
        payload: {
          active: "primary",
          primary_up: true,
          backup_up: true,
          problem: "none",
          problem_link: null,
          problem_message: null,
        },
      })
    }),
  )

  it.effect("describes a failed switch and an unknown active link", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.publish({
        active: Option.none(),
        primaryUp: false,
        backupUp: true,
        problem: Option.some(new SwitchFailure({ link: "backup", message: "Invalid gateway" })),
      })

      const messages = yield* mqtt.published
      assert.deepStrictEqual(lastState(messages)?.payload, {
        active: "unknown",
        primary_up: false,
        backup_up: true,
        problem: "switch_failure",
        problem_link: "backup",
        problem_message: "Invalid gateway",
      })
    }),
  )

  it.effect("publishes the last status again on reconnection", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker
      yield* mqtt.connect
      yield* mqtt.publish(healthy)

      yield* mqtt.connect

      const messages = yield* mqtt.published
      assert.strictEqual(on(messages, "gateway_failover/state").length, 2)
    }),
  )

  it.effect("changes the mode on command and confirms it", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.receive("gateway_failover/mode/set", "automatic")

      const mode = yield* mqtt.mode
      const messages = yield* mqtt.published
      assert.strictEqual(mode, "automatic")
      assert.deepStrictEqual(on(messages, "gateway_failover/mode").at(-1), {
        topic: "gateway_failover/mode",
        payload: "automatic",
        retain: true,
      })
    }),
  )

  it.effect("ignores an unknown mode", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.receive("gateway_failover/mode/set", "sideways")

      const mode = yield* mqtt.mode
      assert.strictEqual(mode, "observe")
    }),
  )

  it.effect("goes offline when stopped", () =>
    Effect.gen(function* () {
      const mqtt = yield* broker

      yield* mqtt.stop

      const messages = yield* mqtt.published
      assert.deepStrictEqual(on(messages, "gateway_failover/availability").at(-1), {
        topic: "gateway_failover/availability",
        payload: "offline",
        retain: true,
      })
    }),
  )
})
