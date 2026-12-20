import { Clock, Duration, Effect, Option, Ref } from "effect"
import { HostNetwork } from "../network/HostNetwork.ts"
import { LinkProbe } from "../probe/LinkProbe.ts"

const switchToBackupAfter = Duration.minutes(2)
const returnToPrimaryAfter = Duration.minutes(5)
const backupIdleCadence = Duration.minutes(5)

interface PrimaryStatus {
  readonly up: boolean
  readonly since: number
}

const observe = (up: boolean, now: number) => (previous: Option.Option<PrimaryStatus>) =>
  previous.pipe(
    Option.filter((status) => status.up === up),
    Option.getOrElse((): PrimaryStatus => ({ up, since: now })),
  )

export const runFailover = Effect.gen(function* () {
  const probe = yield* LinkProbe
  const network = yield* HostNetwork
  const primaryStatus = yield* Ref.make(Option.none<PrimaryStatus>())
  const lastBackupProbe = yield* Ref.make(Option.none<number>())

  const cycle = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const primaryUp = yield* probe.reaches("primary")
    const previous = yield* Ref.get(primaryStatus)
    const status = observe(primaryUp, now)(previous)
    yield* Ref.set(primaryStatus, Option.some(status))
    const stableFor = now - status.since
    const active = yield* network.activeLink

    if (primaryUp) {
      const lastProbe = yield* Ref.get(lastBackupProbe)
      if (Option.match(lastProbe, { onNone: () => true, onSome: (at) => now - at >= Duration.toMillis(backupIdleCadence) })) {
        yield* Ref.set(lastBackupProbe, Option.some(now))
        yield* probe.reaches("backup")
      }
      if (Option.contains(active, "backup") && stableFor >= Duration.toMillis(returnToPrimaryAfter)) {
        yield* network.use("primary")
      }
      return
    }
    if (stableFor < Duration.toMillis(switchToBackupAfter)) {
      return
    }
    const backupUp = yield* probe.reaches("backup")
    if (backupUp) {
      yield* network.use("backup")
    }
  })

  return yield* cycle.pipe(Effect.andThen(Effect.sleep("30 seconds")), Effect.forever)
})
