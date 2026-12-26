import { execFileSync } from "node:child_process"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"

interface Ipv4 {
  readonly method: string
  readonly address: ReadonlyArray<string>
  readonly gateway: string | null
  readonly nameservers: ReadonlyArray<string>
}

interface Update {
  readonly ipv4: Ipv4
  readonly reactivated: boolean
}

const env = (name: string) => {
  const value = process.env[name]
  if (value === undefined) {
    throw new Error(`${name} is not set`)
  }
  return value
}

const token = env("SUPERVISOR_TOKEN")
const interfaceName = env("INTERFACE")
const address = env("ADDRESS")
const mqtt = { host: env("MQTT_HOST"), port: 1883, ssl: false, username: "addons", password: "simulation" }

const profile = (gateway: string, nameservers: ReadonlyArray<string>): Ipv4 => ({
  method: "static",
  address: [address],
  gateway,
  nameservers,
})

let ipv4 = profile(env("GATEWAY"), env("NAMESERVERS").split(","))
let updates: ReadonlyArray<Update> = []
let refusal: string | null = null
let silent = false

const route = (gateway: string | null) => {
  if (gateway !== null) {
    execFileSync("ip", ["route", "replace", "default", "via", gateway, "dev", interfaceName])
  }
}

const defaultRoute = () => {
  const listed = JSON.parse(execFileSync("ip", ["-j", "route", "show", "default"]).toString()) as ReadonlyArray<{
    readonly gateway?: string
  }>
  return listed[0]?.gateway ?? null
}

const sameIpv4 = (left: Ipv4, right: Ipv4) => JSON.stringify(left) === JSON.stringify(right)

const body = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Array<Buffer> = []
  for await (const chunk of request) {
    chunks.push(chunk as Buffer)
  }
  const text = Buffer.concat(chunks).toString()
  return text === "" ? {} : JSON.parse(text)
}

const reply = (response: ServerResponse, status: number, payload: unknown) => {
  response.writeHead(status, { "content-type": "application/json" })
  response.end(JSON.stringify(payload))
}

const isIpv4 = (value: unknown): value is Ipv4 => {
  const candidate = value as Partial<Ipv4> | null
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    candidate.method === "static" &&
    Array.isArray(candidate.address) &&
    typeof candidate.gateway === "string" &&
    Array.isArray(candidate.nameservers)
  )
}

const supervisor = async (request: IncomingMessage, response: ServerResponse) => {
  if (request.headers.authorization !== `Bearer ${token}`) {
    return reply(response, 401, { result: "error", message: "Unauthorized" })
  }
  if (silent) {
    return
  }
  const path = request.url ?? ""
  if (request.method === "GET" && path === "/services/mqtt") {
    return reply(response, 200, { result: "ok", data: mqtt })
  }
  if (request.method === "GET" && path === `/network/interface/${interfaceName}/info`) {
    return reply(response, 200, { result: "ok", data: { interface: interfaceName, ipv4 } })
  }
  if (request.method === "POST" && path === `/network/interface/${interfaceName}/update`) {
    const requested = ((await body(request)) as { readonly ipv4?: unknown }).ipv4
    if (refusal !== null) {
      return reply(response, 400, { result: "error", message: refusal })
    }
    if (!isIpv4(requested)) {
      return reply(response, 400, { result: "error", message: "invalid ipv4 setting" })
    }
    updates = [...updates, { ipv4: requested, reactivated: sameIpv4(requested, ipv4) }]
    ipv4 = requested
    route(ipv4.gateway)
    return reply(response, 200, { result: "ok", data: {} })
  }
  return reply(response, 404, { result: "error", message: `no route for ${request.method} ${path}` })
}

const control = async (request: IncomingMessage, response: ServerResponse) => {
  const path = request.url ?? ""
  if (request.method === "GET" && path === "/state") {
    return reply(response, 200, { ipv4, updates, route: defaultRoute() })
  }
  if (request.method !== "POST") {
    return reply(response, 404, {})
  }
  const command = (await body(request)) as Record<string, unknown>
  const requested = () => profile(String(command.gateway), command.nameservers as ReadonlyArray<string>)
  if (path === "/reset") {
    ipv4 = requested()
    updates = []
    refusal = null
    silent = false
    route(ipv4.gateway)
    return reply(response, 200, {})
  }
  if (path === "/gateway") {
    ipv4 = requested()
    route(ipv4.gateway)
    return reply(response, 200, {})
  }
  if (path === "/refusal") {
    refusal = typeof command.message === "string" ? command.message : null
    return reply(response, 200, {})
  }
  if (path === "/silent") {
    silent = command.silent === true
    return reply(response, 200, {})
  }
  return reply(response, 404, {})
}

const serve = (handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>) =>
  createServer((request, response) => {
    handler(request, response).catch((error: unknown) => reply(response, 500, { message: String(error) }))
  })

route(ipv4.gateway)
serve(supervisor).listen(80, "127.0.0.1")
serve(control).listen(8080, "0.0.0.0")
