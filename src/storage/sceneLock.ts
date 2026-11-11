export async function acquireSceneLock(
  sceneId: string,
): Promise<{ held: boolean; release(): void }> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return { held: true, release() {} }
  return new Promise((resolve, reject) => {
    locks
      .request('light-studio:scene:' + sceneId, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve({ held: false, release() {} })
          return undefined
        }
        return new Promise<void>((done) => {
          resolve({ held: true, release: () => done() })
        })
      })
      .catch(reject)
  })
}
