import { connectAsync, type MqttClient } from "mqtt"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, inject, vi } from "vitest"
import { compose, directory, docker, project, publishedPort } from "./compose.ts"
import { Core } from "./core.ts"

export type Link = "primary" | "backup"
export type Mode = "automatic" | "force-primary" | "force-backup" | "observe"

interface Profile {
  readonly gateway: string
  readonly nameservers: ReadonlyArray<string>
  readonly internetAddress: string
}

export const profiles: Readonly<Record<Link, Profile>> = {
  primary: { gateway: "172.31.178.10", nameservers: ["172.31.178.10"], internetAddress: "172.31.200.210" },
  backup: { gateway: "172.31.178.16", nameservers: ["1.1.1.1", "9.9.9.9"], internetAddress: "172.31.200.216" },
}

const options = {
  interface: "eth0",
  address: ["172.31.178.3/24"],
  primary: {
    gateway: profiles.primary.gateway,
    nameservers: profiles.primary.nameservers,
    probes: [
      { address: "172.31.200.11", port: 443 },
      { address: "172.31.200.12", port: 443 },
    ],
  },
  backup: {
    gateway: profiles.backup.gateway,
    nameservers: profiles.backup.nameservers,
    probes: [
      { address: "172.31.200.21", port: 443 },
      { address: "172.31.200.22", port: 443 },
    ],
  },
}

export interface State {
  readonly active: Link | "unknown"
  readonly primary_up: boolean
  readonly backup_up: boolean
  readonly problem: "none" | "switch_failure" | "unexpected_gateway"
  readonly problem_link: Link | null
  readonly problem_message: string | null
}

interface Update {
  readonly ipv4: { readonly gateway: string; readonly nameservers: ReadonlyArray<string> }
  readonly reactivated: boolean
}

interface SupervisorState {
  readonly ipv4: { readonly gateway: string | null; readonly nameservers: ReadonlyArray<string> }
  readonly updates: ReadonlyArray<Update>
  readonly route: string | null
}

const node = "gateway_failover"
const topics = {
  state: `${node}/state`,
  availability: `${node}/availability`,
  mode: `${node}/mode`,
  modeCommand: `${node}/mode/set`,
  discovery: `homeassistant/device/${node}/config`,
}
const internetNetwork = `${project}_internet`
const dataDirectory = join(directory, ".data")

export const seconds = (count: number) => count * 1000

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

export const eventually = (assertion: () => Promise<void> | void, timeout = seconds(60)) =>
  vi.waitFor(assertion, { timeout, interval: 500 })

export const throughout = async (duration: number, assertion: () => Promise<void> | void) => {
  const end = Date.now() + duration
  while (Date.now() < end) {
    await assertion()
    await pause(1000)
  }
}

export class Simulation {
  readonly states: Array<State> = []
  readonly availability: Array<string> = []
  readonly modes: Array<string> = []

  readonly core: Core

  private readonly mqtt: MqttClient
  private readonly control: string

  private constructor(mqtt: MqttClient, control: string, core: Core) {
    this.mqtt = mqtt
    this.control = control
    this.core = core
  }

  static async start(
    setup: { readonly mode?: Mode; readonly active?: Link; readonly reactions?: Record<string, unknown> } = {},
  ) {
    const control = await publishedPort("host", 8080)
    const broker = (await publishedPort("mosquitto", 1883)).replace("http://", "mqtt://")
    await compose("--profile", "addon", "rm", "--stop", "--force", "addon")
    await Promise.all((["primary", "backup"] as const).map(reconnect))
    await post(control, "/reset", profileOf(setup.active ?? "primary"))
    await prepareData(setup.mode)
    const mqtt = await connectAsync(broker)
    await Promise.all(
      Object.values(topics).map((topic) => mqtt.publishAsync(topic, "", { retain: true })),
    )
    const core = await Core.connect(inject("token"))
    await core.configure(setup.reactions)
    const simulation = new Simulation(mqtt, control, core)
    mqtt.on("message", (topic, payload) => simulation.receive(topic, payload.toString()))
    await mqtt.subscribeAsync([topics.state, topics.availability, topics.mode])
    await simulation.startAddon()
    return simulation
  }

  async stop() {
    await compose("--profile", "addon", "rm", "--stop", "--force", "addon")
    await this.mqtt.endAsync()
    this.core.close()
  }

  async startAddon() {
    const seen = this.availability.length
    await compose("--profile", "addon", "up", "--detach", "--force-recreate", "--no-deps", "addon")
    await this.onlineAfter(seen)
  }

  async restartAddon() {
    const seen = this.availability.length
    await compose("restart", "addon")
    await this.onlineAfter(seen)
  }

  async stopAddon() {
    await compose("stop", "addon")
  }

  async killAddon() {
    await compose("kill", "addon")
  }

  private async onlineAfter(seen: number) {
    await eventually(() => expect(this.availability.slice(seen)).toContain("online"))
    await eventually(() => expect(this.availability.at(-1)).toBe("online"))
  }

  get state() {
    return this.states.at(-1)
  }

  async linkDown(link: Link) {
    await docker("network", "disconnect", internetNetwork, container(link))
  }

  async linkUp(link: Link) {
    await reconnect(link)
  }

  async selectMode(mode: Mode) {
    await this.mqtt.publishAsync(topics.modeCommand, mode)
    await eventually(() => expect(this.modes.at(-1)).toBe(mode))
  }

  async supervisor(): Promise<SupervisorState> {
    const response = await fetch(`${this.control}/state`)
    return (await response.json()) as SupervisorState
  }

  async refuseUpdates(message: string | null) {
    await post(this.control, "/refusal", { message })
  }

  async silenceSupervisor(silent: boolean) {
    await post(this.control, "/silent", { silent })
  }

  async setGateway(gateway: string) {
    await post(this.control, "/gateway", { gateway, nameservers: profiles.primary.nameservers })
  }

  async expectRoutedThrough(link: Link, timeout?: number) {
    const { gateway, nameservers } = profileOf(link)
    await eventually(async () => {
      const supervisor = await this.supervisor()
      expect(supervisor.ipv4).toMatchObject({ gateway, nameservers })
      expect(supervisor.route).toBe(gateway)
      expect(this.state?.active).toBe(link)
    }, timeout)
  }

  private receive(topic: string, payload: string) {
    if (payload === "") {
      return
    }
    if (topic === topics.state) {
      this.states.push(JSON.parse(payload) as State)
    }
    if (topic === topics.availability) {
      this.availability.push(payload)
    }
    if (topic === topics.mode) {
      this.modes.push(payload)
    }
  }
}

const profileOf = (link: Link) => ({ gateway: profiles[link].gateway, nameservers: profiles[link].nameservers })

const container = (link: Link) => `${project}-${link}-1`

const reconnect = async (link: Link) => {
  const connected = await docker("inspect", "--format", "{{json .NetworkSettings.Networks}}", container(link))
  if (!connected.includes(internetNetwork)) {
    await docker("network", "connect", "--ip", profiles[link].internetAddress, internetNetwork, container(link))
  }
}

const post = async (control: string, path: string, body: unknown) => {
  const response = await fetch(`${control}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`supervisor control ${path} answered ${response.status}`)
  }
}

const prepareData = async (mode: Mode | undefined) => {
  await mkdir(dataDirectory, { recursive: true })
  await writeFile(join(dataDirectory, "options.json"), JSON.stringify(options))
  const modeFile = join(dataDirectory, "mode.json")
  await rm(modeFile, { force: true })
  if (mode !== undefined) {
    await writeFile(modeFile, JSON.stringify(mode))
  }
}
