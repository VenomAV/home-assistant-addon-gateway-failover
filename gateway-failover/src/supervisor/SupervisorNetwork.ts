import { Array, Effect, flow, Layer, Option, type Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { Link } from "../domain/Link.ts"
import { HostNetwork, HostNetworkUnreadable, SwitchFailed } from "../network/HostNetwork.ts"
import type { Options, Profile } from "../options/Options.ts"

const Ipv4Setting = Schema.Struct({
  method: Schema.String,
  address: Schema.Array(Schema.String),
  gateway: Schema.NullOr(Schema.String),
  nameservers: Schema.Array(Schema.String),
})
type Ipv4Setting = typeof Ipv4Setting.Type

const InterfaceInfo = Schema.Struct({
  data: Schema.Struct({ ipv4: Schema.NullOr(Ipv4Setting) }),
})

const Refusal = Schema.Struct({ message: Schema.String })

const decodeInterfaceInfo = HttpClientResponse.schemaBodyJson(InterfaceInfo)
const decodeRefusal = HttpClientResponse.schemaBodyJson(Refusal)

const sameMembers = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  new Set(left).size === new Set(right).size && left.every((item) => right.includes(item))

const applies =
  (address: ReadonlyArray<string>, setting: Ipv4Setting) =>
  ([, profile]: readonly [Link, Profile]) =>
    setting.method === "static" &&
    sameMembers(setting.address, address) &&
    setting.gateway === profile.gateway &&
    sameMembers(setting.nameservers, profile.nameservers)

const refusalMessage = (response: HttpClientResponse.HttpClientResponse) =>
  decodeRefusal(response).pipe(
    Effect.map((refusal) => refusal.message),
    Effect.orElseSucceed(() => `supervisor answered ${response.status}`),
  )

export const layer = (options: Options, token: Redacted.Redacted<string>) =>
  Layer.effect(
    HostNetwork,
    Effect.gen(function* () {
      const httpClient = yield* HttpClient.HttpClient
      const client = httpClient.pipe(
        HttpClient.mapRequest(
          flow(
            HttpClientRequest.prependUrl(`http://supervisor/network/interface/${options.interface}`),
            HttpClientRequest.bearerToken(token),
            HttpClientRequest.acceptJson,
          ),
        ),
      )
      const profiles: ReadonlyArray<readonly [Link, Profile]> = [
        ["primary", options.primary],
        ["backup", options.backup],
      ]

      const activeLink = client.get("/info").pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(decodeInterfaceInfo),
        Effect.map((info) =>
          Option.fromNullishOr(info.data.ipv4).pipe(
            Option.flatMap((setting) => Array.findFirst(profiles, applies(options.address, setting))),
            Option.map(([link]) => link),
          ),
        ),
        Effect.timeout("10 seconds"),
        Effect.mapError((error) => new HostNetworkUnreadable({ message: error.message })),
      )

      const use = Effect.fn("use")(
        function* (link: Link) {
          const profile = options[link]
          const request = HttpClientRequest.post("/update").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              ipv4: {
                method: "static",
                address: options.address,
                gateway: profile.gateway,
                nameservers: profile.nameservers,
              },
            }),
          )
          const response = yield* client.execute(request)
          if (response.status >= 300) {
            const message = yield* refusalMessage(response)
            return yield* new SwitchFailed({ link, message })
          }
        },
        (effect, link) =>
          effect.pipe(
            Effect.timeout("1 minute"),
            Effect.mapError((error) =>
              error instanceof SwitchFailed ? error : new SwitchFailed({ link, message: error.message }),
            ),
          ),
      )

      return HostNetwork.of({ activeLink, use })
    }),
  )
