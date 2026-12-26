import { compose } from "./compose.ts"

export const setup = async () => {
  await compose("--profile", "addon", "build")
  await compose("up", "--detach", "--wait", "--force-recreate", "--remove-orphans")
}

export const teardown = async () => {
  await compose("--profile", "addon", "down", "--volumes", "--remove-orphans")
}
