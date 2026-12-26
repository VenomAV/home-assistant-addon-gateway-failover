import type { TestProject } from "vitest/node"
import { compose } from "./compose.ts"
import { Core } from "./core.ts"

declare module "vitest" {
  export interface ProvidedContext {
    token: string
  }
}

export const setup = async (project: TestProject) => {
  await compose("--profile", "addon", "build")
  await compose("up", "--detach", "--wait", "--force-recreate", "--remove-orphans")
  project.provide("token", await Core.prepare())
}

export const teardown = async () => {
  await compose("--profile", "addon", "down", "--volumes", "--remove-orphans")
}
