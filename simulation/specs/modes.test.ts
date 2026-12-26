import { afterEach, describe, expect, it } from "vitest"
import { eventually, seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

describe("forced modes", () => {
  it("follows the selected link whatever the probes say", async () => {
    simulation = await Simulation.start({ mode: "automatic" })

    await simulation.selectMode("force-backup")
    await simulation.expectRoutedThrough("backup", seconds(10))
    expect(simulation.state).toMatchObject({ primary_up: true })

    await simulation.linkDown("primary")
    await simulation.selectMode("force-primary")
    await simulation.expectRoutedThrough("primary", seconds(10))
    await throughout(seconds(20), () => expect(simulation.state?.active).toBe("primary"))
  })

  it("keeps the selected mode across restarts", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await simulation.selectMode("force-backup")

    await simulation.restartAddon()

    await eventually(() => expect(simulation.modes.at(-1)).toBe("force-backup"))
    await simulation.expectRoutedThrough("backup", seconds(10))
  })
})
