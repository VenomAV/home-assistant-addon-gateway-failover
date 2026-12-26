import { assert, describe, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Ref } from "effect"
import type { Mode } from "../src/domain/Mode.ts"
import { ModeSetting } from "../src/mode/ModeSetting.ts"
import * as ModeFile from "../src/mode-file/ModeFile.ts"

const path = "/data/mode.json"

const files = (initial: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const contents = yield* Ref.make<Readonly<Record<string, string>>>(initial)
    const missing = FileSystem.makeNoop({})
    const fileSystem = FileSystem.makeNoop({
      readFileString: (file) =>
        Ref.get(contents).pipe(
          Effect.flatMap((all) => (file in all ? Effect.succeed(all[file] ?? "") : missing.readFileString(file))),
        ),
      writeFileString: (file, data) => Ref.update(contents, (all) => ({ ...all, [file]: data })),
    })
    return Layer.provide(ModeFile.layer(path), Layer.succeed(FileSystem.FileSystem, fileSystem))
  })

const currentMode = ModeSetting.pipe(Effect.flatMap((setting) => setting.current))

const changeMode = (mode: Mode) => ModeSetting.pipe(Effect.flatMap((setting) => setting.change(mode)))

describe("mode file", () => {
  it.effect("starts in observe mode when no mode was saved", () =>
    Effect.gen(function* () {
      const modeFile = yield* files({})

      const mode = yield* currentMode.pipe(Effect.provide(modeFile))

      assert.strictEqual(mode, "observe")
    }),
  )

  it.effect("starts in the saved mode", () =>
    Effect.gen(function* () {
      const modeFile = yield* files({ [path]: '"automatic"' })

      const mode = yield* currentMode.pipe(Effect.provide(modeFile))

      assert.strictEqual(mode, "automatic")
    }),
  )

  it.effect("starts in observe mode when the saved mode is unreadable", () =>
    Effect.gen(function* () {
      const modeFile = yield* files({ [path]: '"sideways"' })

      const mode = yield* currentMode.pipe(Effect.provide(modeFile))

      assert.strictEqual(mode, "observe")
    }),
  )

  it.effect("keeps a changed mode across restarts", () =>
    Effect.gen(function* () {
      const modeFile = yield* files({})

      const changed = yield* changeMode("force-backup").pipe(Effect.andThen(currentMode), Effect.provide(modeFile))
      const afterRestart = yield* currentMode.pipe(Effect.provide(modeFile))

      assert.deepStrictEqual([changed, afterRestart], ["force-backup", "force-backup"])
    }),
  )
})
