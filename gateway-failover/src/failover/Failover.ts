import { Clock, Duration, Effect, Equal, Match, Option, Ref } from "effect"
import type { Link } from "../domain/Link.ts"
import type { Mode } from "../domain/Mode.ts"
import { type Problem, SwitchFailure, UnexpectedGateway } from "../domain/Problem.ts"
import type { Status } from "../domain/Status.ts"
import { HostNetwork, type SwitchFailed } from "../network/HostNetwork.ts"
import { ModeSetting } from "../mode/ModeSetting.ts"
import { LinkProbe } from "../probe/LinkProbe.ts"
import { StatusPublisher } from "../status/StatusPublisher.ts"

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

interface Situation {
  readonly primary: Observation
  readonly backupUp: boolean
  readonly active: Option.Option<Link>
  readonly now: number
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

const automaticTarget = ({ primary, backupUp, active, now }: Situation): Option.Option<Link> => {
  const stableFor = now - primary.since
  const current = Option.orElseSome(active, (): Link => "primary")
  if (primary.up) {
    return stableFor >= Duration.toMillis(returnToPrimaryAfter) ? Option.some("primary") : current
  }
  if (!backupUp) {
    return Option.some("primary")
  }
  return stableFor >= Duration.toMillis(switchToBackupAfter) ? Option.some("backup") : current
}

const target = (mode: Mode, situation: Situation): Option.Option<Link> =>
  Match.value(mode).pipe(
    Match.when("observe", () => Option.none<Link>()),
    Match.when("force-primary", () => Option.some<Link>("primary")),
    Match.when("force-backup", () => Option.some<Link>("backup")),
    Match.when("automatic", () => automaticTarget(situation)),
    Match.exhaustive,
  )

interface Outcome {
  readonly active: Option.Option<Link>
  readonly problem: Option.Option<Problem>
}

const sameStatus = (a: Status) => (b: Status) =>
  Equal.equals(a.active, b.active) &&
  a.primaryUp === b.primaryUp &&
  a.backupUp === b.backupUp &&
  Equal.equals(a.problem, b.problem)

const gatewayProblem = (active: Option.Option<Link>): Option.Option<Problem> =>
  Option.isNone(active) ? Option.some(new UnexpectedGateway()) : Option.none()

const failedSwitch =
  (active: Option.Option<Link>) =>
  (error: SwitchFailed): Outcome => ({
    active,
    problem: Option.some(new SwitchFailure({ link: error.link, message: error.message })),
  })

export const runFailover = Effect.gen(function* () {
  const probe = yield* LinkProbe
  const network = yield* HostNetwork
  const modeSetting = yield* ModeSetting
  const publisher = yield* StatusPublisher
  const lastPublished = yield* Ref.make(Option.none<Status>())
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

  const apply = Effect.fnUntraced(function* (active: Option.Option<Link>, next: Option.Option<Link>) {
    if (Option.isNone(next) || Option.contains(active, next.value)) {
      return { active, problem: gatewayProblem(active) } satisfies Outcome
    }
    yield* network.use(next.value)
    return { active: next, problem: gatewayProblem(active) } satisfies Outcome
  }, (effect, active) => effect.pipe(Effect.catchTag("SwitchFailed", (error) => Effect.succeed(failedSwitch(active)(error)))))

  const publish = Effect.fnUntraced(function* (status: Status) {
    const last = yield* Ref.get(lastPublished)
    if (Option.exists(last, sameStatus(status))) {
      return
    }
    yield* publisher.publish(status)
    yield* Ref.set(lastPublished, Option.some(status))
  })

  const cycle = Effect.fnUntraced(
    function* () {
      const now = yield* Clock.currentTimeMillis
      const primaryUp = yield* probe.reaches("primary")
      const previous = yield* Ref.get(primaryStatus)
      const primary = observe(primaryUp, now)(previous)
      yield* Ref.set(primaryStatus, Option.some(primary))
      const active = yield* network.activeLink
      const backupUp = yield* backupReachable(now, !primaryUp || Option.contains(active, "backup"))
      const mode = yield* modeSetting.current

      const next = target(mode, { primary, backupUp, active, now })
      const outcome = yield* apply(active, next)
      yield* publish({ ...outcome, primaryUp, backupUp })
    },
    (effect) =>
      effect.pipe(
        Effect.catchTag("HostNetworkUnreadable", (error) =>
          Effect.logWarning("Skipping cycle, host network unreadable", error.message),
        ),
      ),
  )

  return yield* cycle().pipe(Effect.andThen(Effect.sleep("30 seconds")), Effect.forever)
})
