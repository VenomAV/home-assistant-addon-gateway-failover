import { Effect, Layer, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { connect } from "node:net"
import type { Link } from "../domain/Link.ts"
import type { Options, ProbeTarget } from "../options/Options.ts"
import { LinkProbe } from "../probe/LinkProbe.ts"

const tables: Readonly<Record<Link, string>> = { primary: "4701", backup: "4702" }

const Rules = Schema.fromJsonString(Schema.Array(Schema.Struct({ dst: Schema.optionalKey(Schema.String) })))
const decodeRules = Schema.decodeEffect(Rules)

class RouteNotSet extends Schema.TaggedError<RouteNotSet>()("RouteNotSet", {
  command: Schema.String,
}) {}

class Unanswered extends Schema.TaggedError<Unanswered>()("Unanswered", {}) {}

const answers = (target: ProbeTarget) =>
  Effect.callback<void, Unanswered>((resume) => {
    const socket = connect({ host: target.address, port: target.port })
    socket.once("connect", () => {
      socket.destroy()
      resume(Effect.void)
    })
    socket.once("error", () => resume(Effect.fail(new Unanswered())))
    return Effect.sync(() => socket.destroy())
  }).pipe(Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.fail(new Unanswered()) }))

export const layer = (options: Options) =>
  Layer.effect(
    LinkProbe,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

      const ip = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
        const code = yield* spawner.exitCode(ChildProcess.make("ip", args))
        if (code !== 0) {
          return yield* new RouteNotSet({ command: ["ip", ...args].join(" ") })
        }
      })

      const routeThrough = Effect.fnUntraced(function* (link: Link) {
        const table = tables[link]
        const profile = options[link]
        yield* ip("route", "replace", "default", "via", profile.gateway, "dev", options.interface, "table", table)
        const listed = yield* spawner.string(ChildProcess.make("ip", ["-j", "rule", "show", "table", table]))
        const rules = yield* decodeRules(listed.trim() === "" ? "[]" : listed)
        const present = rules.flatMap((rule) => (rule.dst === undefined ? [] : [rule.dst]))
        const wanted = profile.probes.map((probe) => probe.address)
        const stale = present.filter((address) => !wanted.includes(address))
        const missing = [...new Set(wanted)].filter((address) => !present.includes(address))
        yield* Effect.forEach(stale, (address) => ip("rule", "del", "to", address, "table", table, "priority", table))
        yield* Effect.forEach(missing, (address) => ip("rule", "add", "to", address, "table", table, "priority", table))
      })

      const reaches = Effect.fn("reaches")(
        function* (link: Link) {
          yield* routeThrough(link)
          yield* Effect.raceAll(options[link].probes.map(answers))
          return true
        },
        (effect, link) =>
          effect.pipe(
            Effect.catchTag("Unanswered", () => Effect.succeed(false)),
            Effect.catch((error) =>
              Effect.logError(`Cannot route the ${link} probes`, error.message).pipe(Effect.as(false)),
            ),
          ),
      )

      return LinkProbe.of({ reaches })
    }),
  )
