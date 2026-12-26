import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { SwitchFailure, UnexpectedGateway } from "../src/domain/Problem.ts"
import type { Status } from "../src/domain/Status.ts"
import { runFailover } from "../src/failover/Failover.ts"
import {
  activeLink,
  probeCount,
  published,
  setNetworkReadable,
  setReachable,
  setSwitchFails,
  switches,
  world,
} from "./support/World.ts"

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

  it.effect("returns to the primary link after five minutes of stable primary", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("270 seconds")
      const beforeFiveMinutes = yield* activeLink
      assert.strictEqual(beforeFiveMinutes, "backup")

      yield* TestClock.adjust("30 seconds")
      const afterFiveMinutes = yield* activeLink
      assert.strictEqual(afterFiveMinutes, "primary")
    }).pipe(Effect.provide(world({ active: Option.some("backup") }))),
  )

  it.effect("restarts the five minutes when the primary drops again", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("4 minutes")
      yield* setReachable("primary", false)
      yield* TestClock.adjust("30 seconds")
      yield* setReachable("primary", true)

      yield* TestClock.adjust("4 minutes")
      const beforeFiveStableMinutes = yield* activeLink
      assert.strictEqual(beforeFiveStableMinutes, "backup")

      yield* TestClock.adjust("90 seconds")
      const afterFiveStableMinutes = yield* activeLink
      assert.strictEqual(afterFiveStableMinutes, "primary")
    }).pipe(Effect.provide(world({ active: Option.some("backup") }))),
  )

  it.effect("probes the backup every five minutes while the primary is healthy", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("10 minutes")

      const backupProbes = yield* probeCount("backup")
      assert.strictEqual(backupProbes, 3)
    }).pipe(Effect.provide(world())),
  )

  it.effect("probes the backup every thirty seconds while the primary is failing", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("60 seconds")

      const backupProbes = yield* probeCount("backup")
      assert.strictEqual(backupProbes, 3)
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true } }))),
  )

  it.effect("probes the backup every thirty seconds while on the backup link", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("60 seconds")

      const backupProbes = yield* probeCount("backup")
      assert.strictEqual(backupProbes, 3)
    }).pipe(Effect.provide(world({ active: Option.some("backup") }))),
  )

  it.effect("does not reapply the link that is already active", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")

      const applied = yield* switches
      assert.deepStrictEqual(applied, ["backup"])
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true } }))),
  )

  it.effect("only observes in observe mode", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")

      const applied = yield* switches
      assert.deepStrictEqual(applied, [])
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true }, mode: "observe" }))),
  )

  it.effect("uses the backup link when forced, even with a healthy primary", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("1 minute")

      const applied = yield* switches
      assert.deepStrictEqual(applied, ["backup"])
    }).pipe(Effect.provide(world({ mode: "force-backup" }))),
  )

  it.effect("uses the primary link when forced, even with the primary down", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")

      const applied = yield* switches
      assert.deepStrictEqual(applied, ["primary"])
    }).pipe(
      Effect.provide(
        world({ reachable: { primary: false, backup: true }, active: Option.some("backup"), mode: "force-primary" }),
      ),
    ),
  )

  it.effect("corrects an unexpected gateway right away", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("0 seconds")

      const applied = yield* switches
      assert.deepStrictEqual(applied, ["primary"])
    }).pipe(Effect.provide(world({ active: Option.none() }))),
  )

  it.effect("publishes the status only when it changes", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("1 minute")
      yield* setReachable("primary", false)
      yield* TestClock.adjust("150 seconds")

      const statuses = yield* published
      const expected: ReadonlyArray<Status> = [
        { active: Option.some("primary"), primaryUp: true, backupUp: true, problem: Option.none() },
        { active: Option.some("primary"), primaryUp: false, backupUp: true, problem: Option.none() },
        { active: Option.some("backup"), primaryUp: false, backupUp: true, problem: Option.none() },
      ]
      assert.deepStrictEqual(statuses, expected)
    }).pipe(Effect.provide(world())),
  )

  it.effect("reports a failed switch and retries it on the next cycle", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("2 minutes")
      const afterFailure = yield* published
      const failureReported: Status = {
        active: Option.some("primary"),
        primaryUp: false,
        backupUp: true,
        problem: Option.some(new SwitchFailure({ link: "backup", message: "supervisor refused" })),
      }
      assert.deepStrictEqual(afterFailure.at(-1), failureReported)

      yield* setSwitchFails(false)
      yield* TestClock.adjust("30 seconds")
      const afterRetry = yield* published
      const recovered: Status = { active: Option.some("backup"), primaryUp: false, backupUp: true, problem: Option.none() }
      assert.deepStrictEqual(afterRetry.at(-1), recovered)
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true }, switchFails: true }))),
  )

  it.effect("reports a persisting switch failure once", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")

      const statuses = yield* published
      const failures = statuses.filter((status) => Option.isSome(status.problem))
      assert.strictEqual(failures.length, 1)
    }).pipe(Effect.provide(world({ reachable: { primary: false, backup: true }, switchFails: true }))),
  )

  it.effect("reports an unexpected gateway along with its correction", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("0 seconds")

      const statuses = yield* published
      const corrected: Status = {
        active: Option.some("primary"),
        primaryUp: true,
        backupUp: true,
        problem: Option.some(new UnexpectedGateway()),
      }
      assert.deepStrictEqual(statuses, [corrected])
    }).pipe(Effect.provide(world({ active: Option.none() }))),
  )

  it.effect("reports an unexpected gateway without correcting it in observe mode", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("0 seconds")

      const statuses = yield* published
      const reported: Status = {
        active: Option.none(),
        primaryUp: true,
        backupUp: true,
        problem: Option.some(new UnexpectedGateway()),
      }
      assert.deepStrictEqual(statuses, [reported])
    }).pipe(Effect.provide(world({ active: Option.none(), mode: "observe" }))),
  )

  it.effect("returns to the primary link when the backup fails too", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("0 seconds")

      const applied = yield* switches
      assert.deepStrictEqual(applied, ["primary"])
    }).pipe(
      Effect.provide(world({ reachable: { primary: false, backup: false }, active: Option.some("backup") })),
    ),
  )

  it.effect("skips cycles while the host network cannot be read", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(runFailover)

      yield* TestClock.adjust("5 minutes")
      const appliedWhileUnreadable = yield* switches
      const publishedWhileUnreadable = yield* published
      assert.deepStrictEqual(appliedWhileUnreadable, [])
      assert.deepStrictEqual(publishedWhileUnreadable, [])

      yield* setNetworkReadable(true)
      yield* TestClock.adjust("30 seconds")
      const statuses = yield* published
      assert.strictEqual(statuses.length, 1)
    }).pipe(Effect.provide(world({ active: Option.none(), networkReadable: false }))),
  )
})
