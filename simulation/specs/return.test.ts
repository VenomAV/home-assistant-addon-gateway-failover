import { afterEach, describe, expect, it } from "vitest"
import { seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

const onBackup = () => expect(simulation.state?.active).toBe("backup")

describe("primary recovery", () => {
  it("returns to the primary once it has been stable for a while", async () => {
    simulation = await Simulation.start({ mode: "automatic", active: "backup" })

    await throughout(seconds(20), onBackup)

    await simulation.expectRoutedThrough("primary", seconds(30))
    const { updates } = await simulation.supervisor()
    expect(updates).toHaveLength(1)
    expect(updates[0]?.reactivated).toBe(false)
  })

  it("restarts the wait when the primary drops again", async () => {
    simulation = await Simulation.start({ mode: "automatic", active: "backup" })
    await throughout(seconds(20), onBackup)

    await simulation.linkDown("primary")
    await throughout(seconds(5), onBackup)
    await simulation.linkUp("primary")
    const recovered = Date.now()

    await throughout(seconds(22), onBackup)
    await simulation.expectRoutedThrough("primary", seconds(30))
    expect(Date.now() - recovered).toBeGreaterThanOrEqual(seconds(27))
  })
})
