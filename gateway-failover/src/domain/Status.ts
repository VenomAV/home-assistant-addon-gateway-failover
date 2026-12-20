import type { Option } from "effect"
import type { Link } from "./Link.ts"

export interface Status {
  readonly active: Option.Option<Link>
  readonly primaryUp: boolean
  readonly backupUp: boolean
}
