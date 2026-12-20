import { Clock, Duration, Effect, Option, Ref } from "effect"
import { HostNetwork } from "../network/HostNetwork.ts"
import { LinkProbe } from "../probe/LinkProbe.ts"

const switchToBackupAfter = Duration.minutes(2)

export const runFailover = Effect.gen(function* () {
  const probe = yield* LinkProbe
  const network = yield* HostNetwork
  const primaryDownSince = yield* Ref.make(Option.none<number>())

  const cycle = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const primaryUp = yield* probe.reaches("primary")
    if (primaryUp) {
      yield* Ref.set(primaryDownSince, Option.none())
      return
    }
    const downSince = yield* Ref.updateAndGet(primaryDownSince, Option.orElseSome(() => now))
    if (now - Option.getOrElse(downSince, () => now) < Duration.toMillis(switchToBackupAfter)) {
      return
    }
    const backupUp = yield* probe.reaches("backup")
    if (backupUp) {
      yield* network.use("backup")
    }
  })

  return yield* cycle.pipe(Effect.andThen(Effect.sleep("30 seconds")), Effect.forever)
})
