/** Let the screen draw and react between two pieces of work. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** A connection that hangs must not hold up what comes after it. */
const LIMIT_MS = 20_000

export function withinLimit<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The map took too long')), LIMIT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
