import { Schema } from "effect"
import { Options } from "../../src/options/Options.ts"

export const rawOptions = {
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

export const options = Schema.decodeUnknownSync(Options)(rawOptions)
