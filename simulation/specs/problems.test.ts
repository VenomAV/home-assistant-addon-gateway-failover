import { afterEach, describe, expect, it } from "vitest"
import { messages } from "./support/core.ts"
import { eventually, profiles, seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

const foreignGateway = "172.31.178.99"

describe("problems", () => {
  it("reports a refused switch and retries it", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await simulation.refuseUpdates("interface busy")

    await simulation.selectMode("force-backup")

    await eventually(() =>
      expect(simulation.state).toMatchObject({
        active: "primary",
        problem: "switch_failure",
        problem_link: "backup",
        problem_message: "interface busy",
      }),
    )
    await eventually(() =>
      expect(simulation.core.notifications).toEqual([messages.switchFailure("backup", "interface busy")]),
    )
    await simulation.refuseUpdates(null)
    await simulation.expectRoutedThrough("backup", seconds(10))
    await eventually(() => expect(simulation.state?.problem).toBe("none"), seconds(10))
  })

  it("corrects an unexpected gateway and reports it", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await eventually(() => expect(simulation.state?.active).toBe("primary"))

    await simulation.setGateway(foreignGateway)

    await eventually(() =>
      expect(simulation.states).toContainEqual(expect.objectContaining({ active: "primary", problem: "unexpected_gateway" })),
    )
    await simulation.expectRoutedThrough("primary", seconds(10))
    await eventually(() => expect(simulation.state?.problem).toBe("none"), seconds(10))
  })

  it("only reports an unexpected gateway while observing", async () => {
    simulation = await Simulation.start()

    await simulation.setGateway(foreignGateway)

    await eventually(() => expect(simulation.state).toMatchObject({ active: "unknown", problem: "unexpected_gateway" }))
    await throughout(seconds(15), async () => {
      expect((await simulation.supervisor()).route).toBe(foreignGateway)
    })
  })

  it("holds still while the Supervisor does not answer", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await eventually(() => expect(simulation.state?.active).toBe("primary"))
    await simulation.silenceSupervisor(true)

    await simulation.linkDown("primary")

    await throughout(seconds(25), async () => {
      expect((await simulation.supervisor()).updates).toEqual([])
    })
    await simulation.silenceSupervisor(false)
    await simulation.expectRoutedThrough("backup", seconds(15))
    expect((await simulation.supervisor()).route).toBe(profiles.backup.gateway)
  })
})
