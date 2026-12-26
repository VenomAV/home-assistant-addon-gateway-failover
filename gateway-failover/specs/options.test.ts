import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import { Options } from "../src/options/Options.ts"

const decodeOptions = Schema.decodeUnknownExit(Options)

const valid = {
  interface: "enp0s18",
  address: ["192.168.178.3/24"],
  primary: {
    gateway: "192.168.178.1",
    nameservers: ["192.168.178.1"],
    probes: [
      { address: "1.0.0.1", port: 443 },
      { address: "8.8.8.8", port: 443 },
    ],
  },
  backup: {
    gateway: "192.168.178.16",
    nameservers: ["1.1.1.1", "9.9.9.9"],
    probes: [
      { address: "149.112.112.112", port: 443 },
      { address: "8.8.4.4", port: 443 },
    ],
  },
}

describe("options", () => {
  it.effect("accepts two complete profiles", () =>
    Effect.sync(() => {
      assert.isTrue(Exit.isSuccess(decodeOptions(valid)))
    }),
  )

  it.effect("rejects a probe target shared by both links", () =>
    Effect.sync(() => {
      const shared = { ...valid, backup: { ...valid.backup, probes: [{ address: "8.8.8.8", port: 443 }] } }
      assert.isTrue(Exit.isFailure(decodeOptions(shared)))
    }),
  )

  it.effect("rejects a probe target that is also a nameserver", () =>
    Effect.sync(() => {
      const dns = { ...valid, primary: { ...valid.primary, probes: [{ address: "1.1.1.1", port: 443 }] } }
      assert.isTrue(Exit.isFailure(decodeOptions(dns)))
    }),
  )

  it.effect("rejects a malformed gateway", () =>
    Effect.sync(() => {
      const malformed = { ...valid, primary: { ...valid.primary, gateway: "192.168.178" } }
      assert.isTrue(Exit.isFailure(decodeOptions(malformed)))
    }),
  )
})
