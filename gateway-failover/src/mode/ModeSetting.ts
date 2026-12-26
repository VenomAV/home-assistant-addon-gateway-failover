import { Context, type Effect } from "effect"
import type { Mode } from "../domain/Mode.ts"

export class ModeSetting extends Context.Service<
  ModeSetting,
  {
    readonly current: Effect.Effect<Mode>
    readonly change: (mode: Mode) => Effect.Effect<void>
  }
>()("gateway-failover/mode/ModeSetting") {}
