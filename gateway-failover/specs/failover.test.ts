import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { runFailover } from "../src/failover/Failover.ts"
import { activeLink, setReachable, world } from "./support/World.ts"

describe("failover", () => {
  it.effect("moves to the backup link after the primary has been down for two minutes", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("2 minutes")

      const active = yield* activeLink
      assert.strictEqual(active, "backup")
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true } }))),
  )

  it.effect("keeps the primary link through an outage shorter than two minutes", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("90 seconds")
      yield* setReachable("primary", true)
      yield* TestClock.adjust("5 minutes")

      const active = yield* activeLink
      assert.strictEqual(active, "primary")
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true } }))),
  )

  it.effect("stays on the primary link when the backup is down too", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")

      const active = yield* activeLink
      assert.strictEqual(active, "primary")
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: false } }))),
  )
})
