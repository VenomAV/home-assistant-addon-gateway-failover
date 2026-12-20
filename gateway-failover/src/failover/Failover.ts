import { Clock, Duration, Effect, Option, Ref } from "effect"
import { HostNetwork } from "../network/HostNetwork.ts"
import { ModeSetting } from "../mode/ModeSetting.ts"
import { LinkProbe } from "../probe/LinkProbe.ts"

const switchToBackupAfter = Duration.minutes(2)
const returnToPrimaryAfter = Duration.minutes(5)
const backupIdleCadence = Duration.minutes(5)

interface Observation {
  readonly up: boolean
  readonly since: number
}

interface BackupObservation {
  readonly up: boolean
  readonly at: number
}

const observe = (up: boolean, now: number) => (previous: Option.Option<Observation>) =>
  previous.pipe(
    Option.filter((status) => status.up === up),
    Option.getOrElse((): Observation => ({ up, since: now })),
  )

const isDue = (now: number) => (last: Option.Option<BackupObservation>) =>
  Option.match(last, {
    onNone: () => true,
    onSome: (observation) => now - observation.at >= Duration.toMillis(backupIdleCadence),
  })

export const runFailover = Effect.gen(function* () {
  const probe = yield* LinkProbe
  const network = yield* HostNetwork
  const modeSetting = yield* ModeSetting
  const primaryStatus = yield* Ref.make(Option.none<Observation>())
  const lastBackup = yield* Ref.make(Option.none<BackupObservation>())

  const backupReachable = Effect.fnUntraced(function* (now: number, watching: boolean) {
    const last = yield* Ref.get(lastBackup)
    if (!watching && !isDue(now)(last)) {
      return Option.exists(last, (observation) => observation.up)
    }
    const up = yield* probe.reaches("backup")
    yield* Ref.set(lastBackup, Option.some({ up, at: now }))
    return up
  })

  const cycle = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const primaryUp = yield* probe.reaches("primary")
    const previous = yield* Ref.get(primaryStatus)
    const status = observe(primaryUp, now)(previous)
    yield* Ref.set(primaryStatus, Option.some(status))
    const stableFor = now - status.since
    const active = yield* network.activeLink
    const onBackup = Option.contains(active, "backup")
    const backupUp = yield* backupReachable(now, !primaryUp || onBackup)
    const mode = yield* modeSetting.current
    if (mode === "observe") {
      return
    }

    if (primaryUp) {
      if (onBackup && stableFor >= Duration.toMillis(returnToPrimaryAfter)) {
        yield* network.use("primary")
      }
      return
    }
    if (!onBackup && backupUp && stableFor >= Duration.toMillis(switchToBackupAfter)) {
      yield* network.use("backup")
    }
  })

  return yield* cycle.pipe(Effect.andThen(Effect.sleep("30 seconds")), Effect.forever)
})
