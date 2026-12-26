import { afterEach, describe, expect, it } from "vitest"
import { eventually, profiles, seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

const failOver = async () => {
  simulation = await Simulation.start({ mode: "automatic" })
  await simulation.linkDown("primary")
  await simulation.expectRoutedThrough("backup")
}

describe("add-on lifecycle", () => {
  it("keeps the backup without reapplying it after a restart", async () => {
    await failOver()

    await simulation.restartAddon()

    await eventually(() => expect(simulation.state).toMatchObject({ active: "backup", primary_up: false }))
    await throughout(seconds(15), async () => {
      const { updates } = await simulation.supervisor()
      expect(updates).toHaveLength(1)
    })
  })

  it("leaves the backup in place and goes offline when it crashes", async () => {
    await failOver()

    await simulation.killAddon()

    await eventually(() => expect(simulation.availability.at(-1)).toBe("offline"), seconds(30))
    await throughout(seconds(10), async () => {
      expect((await simulation.supervisor()).route).toBe(profiles.backup.gateway)
    })
  })

  it("goes offline when it stops", async () => {
    simulation = await Simulation.start({ mode: "automatic" })

    await simulation.stopAddon()

    await eventually(() => expect(simulation.availability.at(-1)).toBe("offline"), seconds(5))
  })
})
