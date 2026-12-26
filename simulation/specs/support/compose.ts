import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const run = promisify(execFile)

export const project = "gateway-failover-simulation"
export const directory = fileURLToPath(new URL("../..", import.meta.url))

export const docker = async (...args: ReadonlyArray<string>) => {
  const { stdout } = await run("docker", args, { cwd: directory, maxBuffer: 16 * 1024 * 1024 })
  return stdout.trim()
}

export const compose = (...args: ReadonlyArray<string>) => docker("compose", ...args)

export const publishedPort = async (service: string, port: number) => {
  const address = await compose("port", service, String(port))
  return `http://${address}`
}
