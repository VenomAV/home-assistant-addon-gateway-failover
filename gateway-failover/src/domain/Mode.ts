import { Schema } from "effect"

export const Mode = Schema.Literals(["automatic", "force-primary", "force-backup", "observe"])
export type Mode = typeof Mode.Type
