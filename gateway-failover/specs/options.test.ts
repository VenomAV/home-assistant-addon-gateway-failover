import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import { Options } from "../src/options/Options.ts"
import { rawOptions as valid } from "./support/options.ts"

const decodeOptions = Schema.decodeUnknownExit(Options)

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

  it.effect("accepts the same probe address on several ports of one link", () =>
    Effect.sync(() => {
      const ports = {
        ...valid,
        primary: {
          ...valid.primary,
          probes: [
            { address: "1.0.0.1", port: 443 },
            { address: "1.0.0.1", port: 80 },
          ],
        },
      }
      assert.isTrue(Exit.isSuccess(decodeOptions(ports)))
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
