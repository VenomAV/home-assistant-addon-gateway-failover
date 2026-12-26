import { Context, type Effect, type Option, Schema } from "effect"
import { Link } from "../domain/Link.ts"

export class SwitchFailed extends Schema.TaggedError<SwitchFailed>()("SwitchFailed", {
  link: Link,
  message: Schema.String,
}) {}

export class HostNetworkUnreadable extends Schema.TaggedError<HostNetworkUnreadable>()("HostNetworkUnreadable", {
  message: Schema.String,
}) {}

export class HostNetwork extends Context.Service<
  HostNetwork,
  {
    readonly activeLink: Effect.Effect<Option.Option<Link>, HostNetworkUnreadable>
    readonly use: (link: Link) => Effect.Effect<void, SwitchFailed>
  }
>()("gateway-failover/network/HostNetwork") {}
