import { publishedPort } from "./compose.ts"

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const until = async (check: () => Promise<boolean>, timeout: number) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) {
      return
    }
    await pause(500)
  }
  throw new Error(`Home Assistant not ready within ${timeout} ms`)
}

export const automation = "automation.gateway_failover"

export const messages = {
  backup: "Home Assistant moved to the backup link because the primary link has no Internet access.",
  primary: "Home Assistant is back on the primary link.",
  backupUnavailable: "The backup link has no Internet access, so failover is not available.",
  switchFailure: (link: string, message: string) => `Gateway Failover could not switch to the ${link} link: ${message}`,
  unresponsive: "The Gateway Failover add-on is not responding.",
  reminder: "Home Assistant is still on the backup link.",
}
const automationId = "gateway_failover"
const notificationEvent = "gateway_failover_test_notification"
const reactionEvent = "gateway_failover_test_reaction"

const fire = (event: string, data: Record<string, string>) => [{ event, event_data: data }]

export const instanceInputs = (overrides: Record<string, unknown> = {}) => ({
  notify: fire(notificationEvent, { message: "{{ message }}" }),
  on_backup: fire(reactionEvent, { link: "backup" }),
  on_primary: fire(reactionEvent, { link: "primary" }),
  backup_unavailable_delay: { hours: 0, minutes: 0, seconds: 5 },
  unresponsive_delay: { hours: 0, minutes: 0, seconds: 10 },
  reminder_time: clockTime(-3_600_000),
  ...overrides,
})

export const clockTime = (offset: number) => new Date(Date.now() + offset).toISOString().slice(11, 19)

interface Socket {
  readonly send: (command: Record<string, unknown>) => Promise<unknown>
  readonly close: () => void
}

const openSocket = async (base: string, token: string, onEvent: (event: Event) => void): Promise<Socket> => {
  const socket = new WebSocket(`${base.replace("http", "ws")}/api/websocket`)
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let nextId = 1
  await new Promise<void>((resolve, reject) => {
    socket.onerror = () => reject(new Error("websocket error"))
    socket.onmessage = (message) => {
      const data = JSON.parse(String(message.data)) as {
        type: string
        id?: number
        success?: boolean
        result?: unknown
        error?: unknown
        event?: Event
      }
      if (data.type === "auth_required") {
        socket.send(JSON.stringify({ type: "auth", access_token: token }))
      } else if (data.type === "auth_ok") {
        resolve()
      } else if (data.type === "auth_invalid") {
        reject(new Error("invalid token"))
      } else if (data.type === "event" && data.event !== undefined) {
        onEvent(data.event)
      } else if (data.type === "result" && data.id !== undefined) {
        const request = pending.get(data.id)
        pending.delete(data.id)
        if (data.success === true) {
          request?.resolve(data.result)
        } else {
          request?.reject(new Error(JSON.stringify(data.error)))
        }
      }
    }
  })
  return {
    send: (command) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, ...command }))
      }),
    close: () => socket.close(),
  }
}

interface Event {
  readonly event_type: string
  readonly data: Record<string, string | undefined>
}

export interface EntityState {
  readonly state: string
  readonly attributes: Record<string, unknown>
}

const baseUrl = () => publishedPort("homeassistant", 8123)

const onboard = async (base: string) => {
  const clientId = `${base}/`
  await until(async () => (await fetch(`${base}/api/onboarding`)).ok, 300_000)
  const user = await fetch(`${base}/api/onboarding/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: clientId, name: "Simulation", username: "simulation", password: "simulation", language: "en" }),
  })
  if (!user.ok) {
    throw new Error(`onboarding answered ${user.status}: ${await user.text()}`)
  }
  const { auth_code } = (await user.json()) as { auth_code: string }
  const exchange = await fetch(`${base}/auth/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code: auth_code, client_id: clientId }),
  })
  const { access_token } = (await exchange.json()) as { access_token: string }
  const socket = await openSocket(base, access_token, () => undefined)
  const token = (await socket.send({ type: "auth/long_lived_access_token", client_name: "simulation", lifespan: 1 })) as string
  socket.close()
  return token
}

export class Core {
  private readonly base: string
  private readonly token: string
  private readonly socket: Socket
  private readonly events: Array<Event>

  private constructor(base: string, token: string, socket: Socket, events: Array<Event>) {
    this.base = base
    this.token = token
    this.socket = socket
    this.events = events
  }

  static async prepare() {
    const token = await onboard(await baseUrl())
    const core = await Core.connect(token)
    await until(async () => ((await core.request("GET", "/api/config")) as { state: string }).state === "RUNNING", 300_000)
    await core.addMqtt()
    core.close()
    return token
  }

  static async connect(token: string) {
    const base = await baseUrl()
    const events: Array<Event> = []
    const socket = await openSocket(base, token, (event) => events.push(event))
    await socket.send({ type: "subscribe_events", event_type: notificationEvent })
    await socket.send({ type: "subscribe_events", event_type: reactionEvent })
    return new Core(base, token, socket, events)
  }

  get notifications() {
    return this.events.filter((event) => event.event_type === notificationEvent).map((event) => event.data.message)
  }

  get reactions() {
    return this.events.filter((event) => event.event_type === reactionEvent).map((event) => event.data.link)
  }

  async configure(overrides: Record<string, unknown> = {}) {
    await this.request("POST", `/api/config/automation/config/${automationId}`, {
      id: automationId,
      alias: "Gateway failover",
      use_blueprint: { path: "venom/gateway_failover.yaml", input: instanceInputs(overrides) },
    })
    await until(async () => (await this.state(automation)).state === "on", 30_000)
    this.events.length = 0
  }

  async state(entity: string) {
    return (await this.request("GET", `/api/states/${entity}`)) as EntityState
  }

  close() {
    this.socket.close()
  }

  private async addMqtt() {
    const entries = (await this.request("GET", "/api/config/config_entries/entry?domain=mqtt")) as ReadonlyArray<unknown>
    if (entries.length > 0) {
      return
    }
    let step = (await this.request("POST", "/api/config/config_entries/flow", { handler: "mqtt" })) as {
      flow_id: string
      type: string
      step_id?: string
    }
    if (step.type === "menu") {
      step = (await this.request("POST", `/api/config/config_entries/flow/${step.flow_id}`, { next_step_id: "broker" })) as typeof step
    }
    const created = (await this.request("POST", `/api/config/config_entries/flow/${step.flow_id}`, {
      broker: "172.31.178.5",
      port: 1883,
      other_settings: { set_client_cert: false, set_ca_cert: "off" },
    })) as { type: string }
    if (created.type !== "create_entry") {
      throw new Error(`MQTT setup ended with ${JSON.stringify(created)}`)
    }
  }

  private async request(method: string, path: string, body?: unknown) {
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`)
    }
    return (await response.json()) as unknown
  }
}
