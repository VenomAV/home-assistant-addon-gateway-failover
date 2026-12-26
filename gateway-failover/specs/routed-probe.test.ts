import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Ref, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { createServer, type Server } from "node:net"
import { Options } from "../src/options/Options.ts"
import { LinkProbe } from "../src/probe/LinkProbe.ts"
import * as RoutedProbe from "../src/routed-probe/RoutedProbe.ts"
import { rawOptions } from "./support/options.ts"

const decodeOptions = Schema.decodeUnknownSync(Options)

const listening = Effect.acquireRelease(
  Effect.callback<Server>((resume) => {
    const server = createServer((socket) => socket.end())
    server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)))
  }),
  (server) =>
    Effect.callback<void>((resume) => {
      server.close(() => resume(Effect.void))
    }),
)

const port = (server: Server) => {
  const address = server.address()
  return typeof address === "object" && address !== null ? address.port : 0
}

const closedPort = Effect.scoped(listening.pipe(Effect.map(port)))

const backupProbingLocally = (ports: ReadonlyArray<number>) =>
  decodeOptions({
    ...rawOptions,
    backup: { ...rawOptions.backup, probes: ports.map((probePort) => ({ address: "127.0.0.1", port: probePort })) },
  })

interface Ip {
  readonly rules: string
  readonly exitCode: number
}

const ip = (options: Options, configured: Partial<Ip> = {}) =>
  Effect.gen(function* () {
    const { rules, exitCode } = { rules: "[]", exitCode: 0, ...configured }
    const commands = yield* Ref.make<ReadonlyArray<string>>([])
    const record = (command: ChildProcess.Command) =>
      Ref.update(commands, (all) => [
        ...all,
        ChildProcess.isStandardCommand(command) ? [command.command, ...command.args].join(" ") : "piped",
      ])
    const spawner = ChildProcessSpawner.ChildProcessSpawner.of({
      spawn: () => Effect.die("not used"),
      streamString: () => Stream.die("not used"),
      streamLines: () => Stream.die("not used"),
      lines: () => Effect.die("not used"),
      string: (command) => record(command).pipe(Effect.as(rules)),
      exitCode: (command) => record(command).pipe(Effect.as(ChildProcessSpawner.ExitCode(exitCode))),
    })
    const probe = Layer.provide(
      RoutedProbe.layer(options),
      Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    )
    return { commands: Ref.get(commands), probe }
  })

const reachesBackup = LinkProbe.pipe(Effect.flatMap((probe) => probe.reaches("backup")))

describe("routed probe", () => {
  it.effect("reaches a link when any of its targets answers", () =>
    Effect.gen(function* () {
      const server = yield* listening
      const closed = yield* closedPort
      const { probe } = yield* ip(backupProbingLocally([closed, port(server)]))

      const reached = yield* reachesBackup.pipe(Effect.provide(probe))

      assert.isTrue(reached)
    }).pipe(Effect.scoped),
  )

  it.effect("does not reach a link when none of its targets answers", () =>
    Effect.gen(function* () {
      const closed = yield* closedPort
      const { probe } = yield* ip(backupProbingLocally([closed]))

      const reached = yield* reachesBackup.pipe(Effect.provide(probe))

      assert.isFalse(reached)
    }),
  )

  it.effect("routes the probes through the link's gateway", () =>
    Effect.gen(function* () {
      const closed = yield* closedPort
      const { probe, commands } = yield* ip(backupProbingLocally([closed]))

      yield* reachesBackup.pipe(Effect.provide(probe))

      const issued = yield* commands
      assert.deepStrictEqual(issued, [
        "ip route replace default via 192.168.178.16 dev enp0s18 table 4702",
        "ip -j rule show table 4702",
        "ip rule add to 127.0.0.1 table 4702 priority 4702",
      ])
    }),
  )

  it.effect("keeps the rules in place and removes stale ones", () =>
    Effect.gen(function* () {
      const closed = yield* closedPort
      const rules = JSON.stringify([
        { priority: 4702, src: "all", dst: "127.0.0.1", table: "4702" },
        { priority: 4702, src: "all", dst: "203.0.113.9", table: "4702" },
      ])
      const { probe, commands } = yield* ip(backupProbingLocally([closed]), { rules })

      yield* reachesBackup.pipe(Effect.provide(probe))

      const issued = yield* commands
      assert.deepStrictEqual(issued, [
        "ip route replace default via 192.168.178.16 dev enp0s18 table 4702",
        "ip -j rule show table 4702",
        "ip rule del to 203.0.113.9 table 4702 priority 4702",
      ])
    }),
  )

  it.effect("does not reach a link whose route cannot be set", () =>
    Effect.gen(function* () {
      const server = yield* listening
      const { probe } = yield* ip(backupProbingLocally([port(server)]), { exitCode: 2 })

      const reached = yield* reachesBackup.pipe(Effect.provide(probe))

      assert.isFalse(reached)
    }).pipe(Effect.scoped),
  )
})
