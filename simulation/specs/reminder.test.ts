import { afterEach, describe, expect, it } from "vitest"
import { clockTime, messages } from "./support/core.ts"
import { eventually, seconds, Simulation, throughout } from "./support/simulation.ts"

let simulation: Simulation

afterEach(async () => {
  await simulation.stop()
})

describe("daily reminder", () => {
  it("reminds while on the backup link", async () => {
    simulation = await Simulation.start({
      mode: "force-backup",
      active: "backup",
      reactions: { reminder_time: clockTime(seconds(20)) },
    })

    await eventually(() => expect(simulation.core.notifications).toEqual([messages.reminder]), seconds(40))
  })

  it("stays quiet on the primary link", async () => {
    simulation = await Simulation.start({ mode: "automatic", reactions: { reminder_time: clockTime(seconds(20)) } })

    await throughout(seconds(30), () => expect(simulation.core.notifications).toEqual([]))
  })
})
