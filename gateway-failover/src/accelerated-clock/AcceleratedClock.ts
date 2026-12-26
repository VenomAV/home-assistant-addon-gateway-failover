import { type Clock, Duration, Effect } from "effect"

const nanosPerMilli = 1_000_000n

export const make = (scale: number): Clock.Clock => {
  const origin = Date.now()
  const millis = () => origin + (Date.now() - origin) * scale
  const nanos = () => BigInt(Math.round(millis())) * nanosPerMilli
  const monotonicOrigin = process.hrtime.bigint()
  const monotonic = () => {
    const elapsed = process.hrtime.bigint() - monotonicOrigin
    return monotonicOrigin + elapsed * BigInt(scale)
  }

  return {
    currentTimeMillisUnsafe: millis,
    currentTimeMillis: Effect.sync(millis),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: monotonic,
    monotonicTimeNanos: Effect.sync(monotonic),
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const handle = setTimeout(() => resume(Effect.void), Duration.toMillis(duration) / scale)
        return Effect.sync(() => clearTimeout(handle))
      }),
  }
}
