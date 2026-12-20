# Gateway Failover add-on

Home Assistant add-on that moves the host's default gateway and DNS to a backup router when the primary uplink loses Internet access, and moves them back when it recovers. The repository also holds the automation blueprint that reacts to the add-on's state.

## Layout

- `gateway-failover/`: the add-on. It is the Docker build context, so everything the image needs lives here.
  - `src/`: application code.
  - `specs/`: tests, run with vitest.

## Commands

Run from `gateway-failover/`:

- `pnpm test`: tests.
- `pnpm typecheck`: TypeScript.
- `pnpm lint`: oxlint with `@doubleloop-io/oxlint-plugin-effect`. Warnings fail the run.

All three must pass before a commit.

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
