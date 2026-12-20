import { Context, type Effect, type Option } from "effect"
import type { Link } from "../domain/Link.ts"

export class HostNetwork extends Context.Service<
  HostNetwork,
  {
    readonly activeLink: Effect.Effect<Option.Option<Link>>
    readonly use: (link: Link) => Effect.Effect<void>
  }
>()("gateway-failover/network/HostNetwork") {}
