import { Effect, Layer, Match, Option, Ref, Schema, Stream } from "effect"
import { Broker } from "../broker/Broker.ts"
import { Mode } from "../domain/Mode.ts"
import type { Problem } from "../domain/Problem.ts"
import type { Status } from "../domain/Status.ts"
import { ModeSetting } from "../mode/ModeSetting.ts"
import { StatusPublisher } from "../status/StatusPublisher.ts"

const node = "gateway_failover"

export const availabilityTopic = `${node}/availability`
const stateTopic = `${node}/state`
const modeTopic = `${node}/mode`
const modeCommandTopic = `${node}/mode/set`
const discoveryTopic = `homeassistant/device/${node}/config`

const modes: ReadonlyArray<Mode> = ["automatic", "force-primary", "force-backup", "observe"]

const linkSensor = (link: "primary" | "backup", name: string) => ({
  platform: "binary_sensor",
  unique_id: `${node}_${link}_link`,
  name,
  device_class: "connectivity",
  state_topic: stateTopic,
  value_template: `{{ 'ON' if value_json.${link}_up else 'OFF' }}`,
})

const discovery = JSON.stringify({
  device: { identifiers: [node], name: "Gateway Failover" },
  origin: { name: "Gateway Failover add-on" },
  availability_topic: availabilityTopic,
  components: {
    active_link: {
      platform: "sensor",
      unique_id: `${node}_active_link`,
      name: "Active link",
      device_class: "enum",
      options: ["primary", "backup", "unknown"],
      state_topic: stateTopic,
      value_template: "{{ value_json.active }}",
    },
    primary_link: linkSensor("primary", "Primary link"),
    backup_link: linkSensor("backup", "Backup link"),
    problem: {
      platform: "sensor",
      unique_id: `${node}_problem`,
      name: "Problem",
      device_class: "enum",
      options: ["none", "switch_failure", "unexpected_gateway"],
      state_topic: stateTopic,
      value_template: "{{ value_json.problem }}",
      json_attributes_topic: stateTopic,
      json_attributes_template: "{{ {'link': value_json.problem_link, 'message': value_json.problem_message} | tojson }}",
    },
    mode: {
      platform: "select",
      unique_id: `${node}_mode`,
      name: "Mode",
      entity_category: "config",
      options: modes,
      state_topic: modeTopic,
      command_topic: modeCommandTopic,
    },
  },
})

const describeProblem = Match.type<Problem>().pipe(
  Match.tagsExhaustive({
    SwitchFailure: (failure) => ({
      problem: "switch_failure",
      problem_link: failure.link,
      problem_message: failure.message,
    }),
    UnexpectedGateway: () => ({ problem: "unexpected_gateway", problem_link: null, problem_message: null }),
  }),
)

const noProblem = { problem: "none", problem_link: null, problem_message: null }

const statePayload = (status: Status) =>
  JSON.stringify({
    active: Option.getOrElse(status.active, () => "unknown"),
    primary_up: status.primaryUp,
    backup_up: status.backupUp,
    ...Option.match(status.problem, { onNone: () => noProblem, onSome: describeProblem }),
  })

const decodeMode = Schema.decodeUnknownOption(Mode)

export const layer = Layer.effect(
  StatusPublisher,
  Effect.gen(function* () {
    const broker = yield* Broker
    const modeSetting = yield* ModeSetting
    const lastStatus = yield* Ref.make(Option.none<Status>())

    const retained = (topic: string, payload: string) => broker.publish({ topic, payload, retain: true })

    const publishMode = modeSetting.current.pipe(Effect.flatMap((mode) => retained(modeTopic, mode)))

    const publishState = (status: Status) => retained(stateTopic, statePayload(status))

    const announce = Effect.gen(function* () {
      yield* retained(discoveryTopic, discovery)
      yield* retained(availabilityTopic, "online")
      yield* publishMode
      const status = yield* Ref.get(lastStatus)
      if (Option.isSome(status)) {
        yield* publishState(status.value)
      }
    })

    const command = (payload: string) =>
      Option.match(decodeMode(payload), {
        onNone: () => Effect.logWarning("Ignoring unknown mode", payload),
        onSome: (mode) => modeSetting.change(mode).pipe(Effect.andThen(publishMode)),
      })

    yield* broker.connections.pipe(Stream.runForEach(() => announce), Effect.forkScoped)
    yield* broker.subscribe(modeCommandTopic).pipe(Stream.runForEach(command), Effect.forkScoped)
    yield* Effect.addFinalizer(() => retained(availabilityTopic, "offline"))

    const publish = (status: Status) =>
      Ref.set(lastStatus, Option.some(status)).pipe(Effect.andThen(publishState(status)))

    return StatusPublisher.of({ publish })
  }),
)
