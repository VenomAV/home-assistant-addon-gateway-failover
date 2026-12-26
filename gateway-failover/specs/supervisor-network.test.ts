import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option, Predicate, Redacted, Ref } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { HostNetwork } from "../src/network/HostNetwork.ts"
import * as SupervisorNetwork from "../src/supervisor/SupervisorNetwork.ts"
import { options } from "./support/options.ts"

interface Sent {
  readonly method: string
  readonly url: string
  readonly authorization: string | undefined
  readonly body: unknown
}

interface Reply {
  readonly status: number
  readonly body: unknown
}

const interfaceInfo = (ipv4: object): Reply => ({ status: 200, body: { result: "ok", data: { interface: "enp0s18", ipv4 } } })

const primaryIpv4 = {
  method: "static",
  address: ["192.168.178.3/24"],
  gateway: "192.168.178.1",
  nameservers: ["192.168.178.1"],
  ready: true,
}

const backupIpv4 = { ...primaryIpv4, gateway: "192.168.178.16", nameservers: ["9.9.9.9", "1.1.1.1"] }

const ok: Reply = { status: 200, body: { result: "ok", data: {} } }

const supervisor = (replies: { readonly info?: Reply; readonly update?: Reply }) =>
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<Sent>>([])
    const record = (request: HttpClientRequest.HttpClientRequest, url: URL) =>
      Ref.update(sent, (all) => [
        ...all,
        {
          method: request.method,
          url: url.toString(),
          authorization: request.headers["authorization"],
          body: Predicate.isTagged(request.body, "Uint8Array")
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : undefined,
        },
      ])
    const answer = (request: HttpClientRequest.HttpClientRequest, url: URL) => {
      const reply = (url.pathname.endsWith("/info") ? replies.info : replies.update) ?? ok
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } }),
      )
    }
    const client = HttpClient.make((request, url) => record(request, url).pipe(Effect.as(answer(request, url))))
    const network = Layer.provide(
      SupervisorNetwork.layer(options, Redacted.make("supervisor-token")),
      Layer.succeed(HttpClient.HttpClient, client),
    )
    return { sent: Ref.get(sent), network }
  })

describe("supervisor network", () => {
  it.effect("recognises the primary profile as the active link", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ info: interfaceInfo(primaryIpv4) })

      const active = yield* HostNetwork.pipe(Effect.flatMap((host) => host.activeLink), Effect.provide(network))

      assert.deepStrictEqual(active, Option.some("primary"))
    }),
  )

  it.effect("recognises the backup profile whatever the nameserver order", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ info: interfaceInfo(backupIpv4) })

      const active = yield* HostNetwork.pipe(Effect.flatMap((host) => host.activeLink), Effect.provide(network))

      assert.deepStrictEqual(active, Option.some("backup"))
    }),
  )

  it.effect("recognises no link when the settings match neither profile", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ info: interfaceInfo({ ...primaryIpv4, nameservers: ["192.168.178.4"] }) })

      const active = yield* HostNetwork.pipe(Effect.flatMap((host) => host.activeLink), Effect.provide(network))

      assert.deepStrictEqual(active, Option.none())
    }),
  )

  it.effect("recognises no link when the interface is not static", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ info: interfaceInfo({ ...primaryIpv4, method: "auto" }) })

      const active = yield* HostNetwork.pipe(Effect.flatMap((host) => host.activeLink), Effect.provide(network))

      assert.deepStrictEqual(active, Option.none())
    }),
  )

  it.effect("fails as unreadable when the supervisor does not answer", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ info: { status: 502, body: "Bad Gateway" } })

      const error = yield* HostNetwork.pipe(
        Effect.flatMap((host) => host.activeLink),
        Effect.provide(network),
        Effect.flip,
      )

      assert.strictEqual(error._tag, "HostNetworkUnreadable")
    }),
  )

  it.effect("applies the whole backup profile with the supervisor token", () =>
    Effect.gen(function* () {
      const { network, sent } = yield* supervisor({})

      yield* HostNetwork.pipe(Effect.flatMap((host) => host.use("backup")), Effect.provide(network))

      const requests = yield* sent
      const expected: ReadonlyArray<Sent> = [
        {
          method: "POST",
          url: "http://supervisor/network/interface/enp0s18/update",
          authorization: "Bearer supervisor-token",
          body: {
            ipv4: {
              method: "static",
              address: ["192.168.178.3/24"],
              gateway: "192.168.178.16",
              nameservers: ["1.1.1.1", "9.9.9.9"],
            },
          },
        },
      ]
      assert.deepStrictEqual(requests, expected)
    }),
  )

  it.effect("fails the switch with the supervisor's message", () =>
    Effect.gen(function* () {
      const { network } = yield* supervisor({ update: { status: 400, body: { result: "error", message: "Invalid gateway" } } })

      const error = yield* HostNetwork.pipe(
        Effect.flatMap((host) => host.use("primary")),
        Effect.provide(network),
        Effect.flip,
      )

      assert.deepStrictEqual({ tag: error._tag, link: error.link, message: error.message }, {
        tag: "SwitchFailed",
        link: "primary",
        message: "Invalid gateway",
      })
    }),
  )
})
