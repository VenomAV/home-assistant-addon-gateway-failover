import { Schema } from "effect"

export const Link = Schema.Literals(["primary", "backup"])
export type Link = typeof Link.Type
