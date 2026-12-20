import { Context, type Effect } from "effect"
import type { Link } from "../domain/Link.ts"

export class LinkProbe extends Context.Service<
  LinkProbe,
  {
    readonly reaches: (link: Link) => Effect.Effect<boolean>
  }
>()("gateway-failover/probe/LinkProbe") {}
