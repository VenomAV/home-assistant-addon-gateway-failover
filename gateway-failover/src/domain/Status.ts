import type { Option } from "effect"
import type { Link } from "./Link.ts"
import type { Problem } from "./Problem.ts"

export interface Status {
  readonly active: Option.Option<Link>
  readonly primaryUp: boolean
  readonly backupUp: boolean
  readonly problem: Option.Option<Problem>
}
