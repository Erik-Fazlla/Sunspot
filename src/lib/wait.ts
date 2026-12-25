/** Let the screen draw and react between two pieces of work. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Work longer than this in one go is felt as a stutter on a phone. */
const WORK_MS = 10

/** Call between small pieces of work; it hands the screen back when enough time has passed. */
export function pacer(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < WORK_MS) return
    await breathe()
    since = performance.now()
  }
}

/** A connection that hangs must not hold up what comes after it. */
const LIMIT_MS = 20_000

export function withinLimit<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The map took too long')), LIMIT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
