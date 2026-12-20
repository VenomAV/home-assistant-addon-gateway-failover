import { Context, type Effect } from "effect"
import type { Status } from "../domain/Status.ts"

export class StatusPublisher extends Context.Service<
  StatusPublisher,
  {
    readonly publish: (status: Status) => Effect.Effect<void>
  }
>()("gateway-failover/status/StatusPublisher") {}
