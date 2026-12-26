import { Schema } from "effect"

const octet = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)"
const dotted = `${octet}(\\.${octet}){3}`

const Ipv4 = Schema.String.check(Schema.isPattern(new RegExp(`^${dotted}$`)))
const Ipv4Interface = Schema.String.check(Schema.isPattern(new RegExp(`^${dotted}/(3[0-2]|[12]?\\d)$`)))

export class ProbeTarget extends Schema.Class<ProbeTarget>("ProbeTarget")({
  address: Ipv4,
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
}) {}

export class Profile extends Schema.Class<Profile>("Profile")({
  gateway: Ipv4,
  nameservers: Schema.NonEmptyArray(Ipv4),
  probes: Schema.NonEmptyArray(ProbeTarget),
}) {}

interface Profiles {
  readonly primary: Profile
  readonly backup: Profile
}

const disjointProbes = Schema.makeFilter<Profiles>(({ primary, backup }) => {
  const probes = [primary, backup].flatMap((profile) => profile.probes.map((probe) => probe.address))
  const routed = new Set([primary, backup].flatMap((profile) => [profile.gateway, ...profile.nameservers]))
  const disjoint = new Set(probes).size === probes.length && probes.every((address) => !routed.has(address))
  return disjoint || "probe targets must differ from each other and from every gateway and nameserver"
})

export class Options extends Schema.Class<Options>("Options")(
  Schema.Struct({
    interface: Schema.NonEmptyString,
    address: Schema.NonEmptyArray(Ipv4Interface),
    primary: Profile,
    backup: Profile,
  }).check(disjointProbes),
) {}
