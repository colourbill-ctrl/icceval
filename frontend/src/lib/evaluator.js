/**
 * Lazy-loaded ICC evaluator WASM wrapper.
 *
 * Same fetch+blob+import pattern as icctools: Vite refuses to analyse
 * imports out of /public, so we fetch the .mjs text, wrap it in a blob
 * URL, and dynamic-import that. The `@vite-ignore` comment keeps Rollup
 * from statically analysing the URL.
 */

const WASM_DIR = '/wasm/'
let modulePromise = null

// Mirror the C++ caps so the user gets a clean error before we pay for
// an ArrayBuffer→Uint8Array→wasm memcpy. Keep in sync with eval-wrapper.cpp.
export const MAX_ICC_BYTES = 16 * 1024 * 1024   // 16 MB
export const MAX_GRAN      = 64

async function loadModule() {
  if (!modulePromise) {
    modulePromise = (async () => {
      const res = await fetch(WASM_DIR + 'icceval.mjs')
      if (!res.ok) throw new Error(`Failed to load evaluator: HTTP ${res.status}`)
      const source = await res.text()
      const blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      try {
        const factory = (await import(/* @vite-ignore */ blobUrl)).default
        return await factory({ locateFile: (path) => WASM_DIR + path })
      } finally {
        URL.revokeObjectURL(blobUrl)
      }
    })()
    modulePromise.catch(() => { modulePromise = null })
  }
  return modulePromise
}

/** Warm the WASM cache ahead of the first user interaction. */
export function preloadEvaluator() {
  loadModule().catch(() => {})
}

// Embind surfaces C++ throws as opaque CppException values; getExceptionMessage
// unwraps to ["type_name", "what()"]. Second element is the readable one.
function toError(mod, e) {
  if (mod.getExceptionMessage) {
    try {
      const msg = mod.getExceptionMessage(e)
      const err = new Error(Array.isArray(msg) ? (msg[1] || msg[0]) : String(msg))
      // getExceptionMessage bumps embind's exception refcount — release
      // it so repeated errors don't leak wasm heap.
      try { mod.decrementExceptionRefcount?.(e) } catch {}
      return err
    } catch {}
  }
  return e instanceof Error ? e : new Error(String(e))
}

/**
 * Run the round-trip evaluation.
 * @param {Uint8Array} bytes   ICC profile bytes
 * @param {object}     params
 * @param {number}     params.intent   0..3 (perceptual/relative/saturation/absolute)
 * @param {number}     params.gran     0 = library default (17)
 * @param {boolean}    params.useMpe
 * @returns {Promise<object>} parsed JSON result
 */
export async function roundTripProfile(bytes, { intent, gran, useMpe }) {
  const mod = await loadModule()
  try {
    const jsonStr = mod.roundTripProfile(bytes, intent, gran, useMpe)
    return JSON.parse(jsonStr)
  } catch (e) {
    throw toError(mod, e)
  }
}
