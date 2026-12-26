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

const probeAddresses = (profile: Profile) => profile.probes.map((probe) => probe.address)

const disjointProbes = Schema.makeFilter<Profiles>(({ primary, backup }) => {
  const reserved = [primary, backup].flatMap((profile) => [profile.gateway, ...profile.nameservers])
  const backupProbes = probeAddresses(backup)
  const shared = probeAddresses(primary).filter((address) => backupProbes.includes(address))
  const reservedProbes = [...probeAddresses(primary), ...backupProbes].filter((address) => reserved.includes(address))
  const disjoint = shared.length === 0 && reservedProbes.length === 0
  return disjoint || "probe targets must differ between links and from every gateway and nameserver"
})

export class Options extends Schema.Class<Options>("Options")(
  Schema.Struct({
    interface: Schema.NonEmptyString,
    address: Schema.NonEmptyArray(Ipv4Interface),
    primary: Profile,
    backup: Profile,
  }).check(disjointProbes),
) {}
