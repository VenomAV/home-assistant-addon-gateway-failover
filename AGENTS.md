# Gateway Failover add-on

Home Assistant add-on that moves the host's default gateway and DNS to a backup router when the primary uplink loses Internet access, and moves them back when it recovers. The repository also holds the automation blueprint that reacts to the add-on's state.

## Layout

- `gateway-failover/`: the add-on. It is the Docker build context, so everything the image needs lives here.
  - `src/`: application code.
  - `specs/`: tests, run with vitest.
  - `config.yaml`: add-on manifest, with the options schema.
  - `DOCS.md`: the documentation tab shown by Home Assistant.
  - `translations/en.yaml`: names and descriptions of the options in the configuration form. Keep it in step with the schema in `config.yaml`.
- `blueprints/automation/gateway_failover.yaml`: the reactions blueprint.
- `simulation/`: Docker Compose with the real add-on image, two gateways, a fake Internet, a fake Supervisor, Mosquitto and Home Assistant Core running the blueprint, driven by vitest. The add-on runs on a 10x clock (`TIME_SCALE`); Core runs on real time.
- `repository.yaml`: add-on repository manifest.

## Commands

Run from `gateway-failover/`:

- `pnpm test`: tests.
- `pnpm typecheck`: TypeScript.
- `pnpm lint`: oxlint with `@doubleloop-io/oxlint-plugin-effect`. Warnings fail the run.

All three must pass before a commit.

Run from `simulation/`, with Docker running:

- `pnpm test`: all scenarios, about ten minutes. The machine must not sleep meanwhile.
- `pnpm typecheck`: TypeScript.

Run them after changing the add-on's behavior, its image or the blueprint. The Core image version in `docker-compose.yaml` follows the production one.

## Code rules

- A port is a shape-only `Context.Service`. Its adapters live in their own directory and only `src/main.ts` imports them.
- The lint rules define the style. When one fires, read its page in `node_modules/@doubleloop-io/oxlint-plugin-effect/docs/user-guide/rules/` before changing the code or the configuration.
- No comments in code.
- Tests exercise behavior through ports, with `@effect/vitest` and `TestClock`. They never wait on real time.
- README and user-facing texts are in English.

# Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.
