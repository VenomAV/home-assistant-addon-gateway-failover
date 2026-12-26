import { Context, type Effect, type Stream } from "effect"

export interface Message {
  readonly topic: string
  readonly payload: string
  readonly retain: boolean
}

export class Broker extends Context.Service<
  Broker,
  {
    readonly publish: (message: Message) => Effect.Effect<void>
    readonly connections: Stream.Stream<void>
    readonly subscribe: (topic: string) => Stream.Stream<string>
  }
>()("gateway-failover/broker/Broker") {}
