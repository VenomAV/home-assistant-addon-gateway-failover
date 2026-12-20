import { Schema } from "effect"
import { Link } from "./Link.ts"

export class SwitchFailure extends Schema.TaggedClass<SwitchFailure>()("SwitchFailure", {
  link: Link,
  message: Schema.String,
}) {}

export class UnexpectedGateway extends Schema.TaggedClass<UnexpectedGateway>()("UnexpectedGateway", {}) {}

export const Problem = Schema.Union([SwitchFailure, UnexpectedGateway]).annotate({ identifier: "Problem" })
export type Problem = typeof Problem.Type
