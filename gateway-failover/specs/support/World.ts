import { Context, Effect, Layer, Option, Ref } from "effect"
import type { Link } from "../../src/domain/Link.ts"
import type { Mode } from "../../src/domain/Mode.ts"
import type { Status } from "../../src/domain/Status.ts"
import { ModeSetting } from "../../src/mode/ModeSetting.ts"
import { HostNetwork, HostNetworkUnreadable, SwitchFailed } from "../../src/network/HostNetwork.ts"
import { LinkProbe } from "../../src/probe/LinkProbe.ts"
import { StatusPublisher } from "../../src/status/StatusPublisher.ts"

export interface WorldState {
  readonly reachable: Readonly<Record<Link, boolean>>
  readonly active: Option.Option<Link>
  readonly probes: Readonly<Record<Link, number>>
  readonly switches: ReadonlyArray<Link>
  readonly mode: Mode
  readonly published: ReadonlyArray<Status>
  readonly switchFails: boolean
  readonly networkReadable: boolean
}

const initialState: WorldState = {
  reachable: { primary: true, backup: true },
  active: Option.some("primary"),
  probes: { primary: 0, backup: 0 },
  switches: [],
  mode: "automatic",
  published: [],
  switchFails: false,
  networkReadable: true,
}

export class World extends Context.Service<World, Ref.Ref<WorldState>>()("specs/World") {}

const linkProbe = Layer.effect(
  LinkProbe,
  Effect.gen(function* () {
    const world = yield* World
    return LinkProbe.of({
      reaches: (link) =>
        Ref.modify(world, (state) => [
          state.reachable[link],
          { ...state, probes: { ...state.probes, [link]: state.probes[link] + 1 } },
        ]),
    })
  }),
)

const hostNetwork = Layer.effect(
  HostNetwork,
  Effect.gen(function* () {
    const world = yield* World
    return HostNetwork.of({
      activeLink: Effect.gen(function* () {
        const state = yield* Ref.get(world)
        if (!state.networkReadable) {
          return yield* new HostNetworkUnreadable({ message: "supervisor unavailable" })
        }
        return state.active
      }),
      use: (link) =>
        Effect.gen(function* () {
          const state = yield* Ref.get(world)
          if (state.switchFails) {
            return yield* new SwitchFailed({ link, message: "supervisor refused" })
          }
          yield* Ref.set(world, { ...state, active: Option.some(link), switches: [...state.switches, link] })
        }),
    })
  }),
)

const modeSetting = Layer.effect(
  ModeSetting,
  Effect.gen(function* () {
    const world = yield* World
    return ModeSetting.of({
      current: Ref.get(world).pipe(Effect.map((state) => state.mode)),
      change: (mode) => Ref.update(world, (state) => ({ ...state, mode })),
    })
  }),
)

const statusPublisher = Layer.effect(
  StatusPublisher,
  Effect.gen(function* () {
    const world = yield* World
    return StatusPublisher.of({
      publish: (status) => Ref.update(world, (state) => ({ ...state, published: [...state.published, status] })),
    })
  }),
)

export const world = (overrides: Partial<Pick<WorldState, "reachable" | "active" | "mode" | "switchFails" | "networkReadable">> = {}) =>
  Layer.mergeAll(linkProbe, hostNetwork, modeSetting, statusPublisher).pipe(
    Layer.provideMerge(Layer.effect(World, Ref.make({ ...initialState, ...overrides }))),
  )

export const activeLink = World.pipe(
  Effect.flatMap(Ref.get),
  Effect.map((state) => Option.getOrUndefined(state.active)),
)

export const probeCount = (link: Link) =>
  World.pipe(
    Effect.flatMap(Ref.get),
    Effect.map((state) => state.probes[link]),
  )

export const switches = World.pipe(
  Effect.flatMap(Ref.get),
  Effect.map((state) => state.switches),
)

export const published = World.pipe(
  Effect.flatMap(Ref.get),
  Effect.map((state) => state.published),
)

export const setReachable = (link: Link, reachable: boolean) =>
  World.pipe(
    Effect.flatMap((world) =>
      Ref.update(world, (state) => ({
        ...state,
        reachable: { ...state.reachable, [link]: reachable },
      })),
    ),
  )

export const setMode = (mode: Mode) =>
  World.pipe(Effect.flatMap((world) => Ref.update(world, (state) => ({ ...state, mode }))))

export const setSwitchFails = (switchFails: boolean) =>
  World.pipe(Effect.flatMap((world) => Ref.update(world, (state) => ({ ...state, switchFails }))))

export const setNetworkReadable = (networkReadable: boolean) =>
  World.pipe(Effect.flatMap((world) => Ref.update(world, (state) => ({ ...state, networkReadable }))))
