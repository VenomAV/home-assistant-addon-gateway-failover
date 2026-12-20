import { Context, Effect, Layer, Option, Ref } from "effect"
import type { Link } from "../../src/domain/Link.ts"
import { HostNetwork } from "../../src/network/HostNetwork.ts"
import { LinkProbe } from "../../src/probe/LinkProbe.ts"

export interface WorldState {
  readonly reachable: Readonly<Record<Link, boolean>>
  readonly active: Option.Option<Link>
}

const initialState: WorldState = {
  reachable: { primary: true, backup: true },
  active: Option.some("primary"),
}

export class World extends Context.Service<World, Ref.Ref<WorldState>>()("specs/World") {}

const linkProbe = Layer.effect(
  LinkProbe,
  Effect.gen(function* () {
    const world = yield* World
    return LinkProbe.of({
      reaches: (link) => Ref.get(world).pipe(Effect.map((state) => state.reachable[link])),
    })
  }),
)

const hostNetwork = Layer.effect(
  HostNetwork,
  Effect.gen(function* () {
    const world = yield* World
    return HostNetwork.of({
      activeLink: Ref.get(world).pipe(Effect.map((state) => state.active)),
      use: (link) => Ref.update(world, (state) => ({ ...state, active: Option.some(link) })),
    })
  }),
)

export const world = (overrides: Partial<WorldState> = {}) =>
  Layer.mergeAll(linkProbe, hostNetwork).pipe(
    Layer.provideMerge(Layer.effect(World, Ref.make({ ...initialState, ...overrides }))),
  )

export const activeLink = World.pipe(
  Effect.flatMap(Ref.get),
  Effect.map((state) => Option.getOrUndefined(state.active)),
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
