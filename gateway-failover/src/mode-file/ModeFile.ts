import { Effect, FileSystem, Layer, Ref, Schema } from "effect"
import { Mode } from "../domain/Mode.ts"
import { ModeSetting } from "../mode/ModeSetting.ts"

const SavedMode = Schema.fromJsonString(Mode)
const decodeSavedMode = Schema.decodeEffect(SavedMode)
const encodeSavedMode = Schema.encodeSync(SavedMode)

const defaultMode: Mode = "observe"

export const layer = (path: string) =>
  Layer.effect(
    ModeSetting,
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const saved = yield* fileSystem.readFileString(path).pipe(
        Effect.flatMap(decodeSavedMode),
        Effect.orElseSucceed(() => defaultMode),
      )
      const mode = yield* Ref.make(saved)

      const change = Effect.fn("change")(
        function* (next: Mode) {
          yield* Ref.set(mode, next)
          yield* fileSystem.writeFileString(path, encodeSavedMode(next))
        },
        (effect) => effect.pipe(Effect.catch((error) => Effect.logWarning("Mode not saved", error.message))),
      )

      return ModeSetting.of({ current: Ref.get(mode), change })
    }),
  )
