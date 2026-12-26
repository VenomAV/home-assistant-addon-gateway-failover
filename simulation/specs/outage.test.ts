import { afterEach, describe, expect, it } from "vitest"
import { messages } from "./support/core.ts"
import { eventually, profiles, seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

const noUpdates = async () => {
  expect((await simulation.supervisor()).updates).toEqual([])
}

describe("primary outage", () => {
  it("moves to the backup router when the primary loses Internet access", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await eventually(() => expect(simulation.state).toMatchObject({ active: "primary", primary_up: true, backup_up: true }))

    await simulation.linkDown("primary")

    await simulation.expectRoutedThrough("backup")
    expect(simulation.state).toMatchObject({ primary_up: false, backup_up: true, problem: "none" })
    await eventually(() => expect(simulation.core.notifications).toEqual([messages.backup]), seconds(5))
    expect(simulation.core.reactions).toEqual(["backup"])
  })

  it("only observes by default", async () => {
    simulation = await Simulation.start()
    await simulation.linkDown("primary")

    await eventually(() => expect(simulation.state).toMatchObject({ active: "primary", primary_up: false }))
    await throughout(seconds(20), noUpdates)
    expect((await simulation.supervisor()).route).toBe(profiles.primary.gateway)
  })

  it("rides out short primary outages", async () => {
    simulation = await Simulation.start({ mode: "automatic" })

    for (const _ of [1, 2, 3]) {
      await simulation.linkDown("primary")
      await throughout(seconds(6), noUpdates)
      await simulation.linkUp("primary")
      await throughout(seconds(6), noUpdates)
    }

    expect(simulation.state?.active).toBe("primary")
  })

  it("stays on the primary when the backup is down too", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await simulation.linkDown("backup")
    await simulation.linkDown("primary")

    await eventually(() => expect(simulation.state).toMatchObject({ primary_up: false, backup_up: false }))
    await throughout(seconds(20), noUpdates)
    expect(simulation.state?.active).toBe("primary")
  })

  it("returns to the primary at once when the backup fails too", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await simulation.linkDown("primary")
    await simulation.expectRoutedThrough("backup")

    await simulation.linkDown("backup")

    await simulation.expectRoutedThrough("primary", seconds(10))
    expect(simulation.state).toMatchObject({ primary_up: false, backup_up: false })
  })
})

describe("backup outage", () => {
  it("reports the backup down while the primary works", async () => {
    simulation = await Simulation.start({ mode: "automatic" })
    await eventually(() => expect(simulation.state).toMatchObject({ backup_up: true }))

    await simulation.linkDown("backup")

    await eventually(() => expect(simulation.state).toMatchObject({ active: "primary", primary_up: true, backup_up: false }))
    await noUpdates()
    await eventually(() => expect(simulation.core.notifications).toEqual([messages.backupUnavailable]), seconds(15))
  })
})
