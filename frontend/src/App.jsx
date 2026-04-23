import { useCallback, useEffect, useState } from 'react'
import DropZone from './components/DropZone.jsx'
import RoundTripCard from './components/RoundTripCard.jsx'
import { preloadEvaluator, MAX_ICC_BYTES } from './lib/evaluator.js'
import styles from './App.module.css'

/**
 * App state — a single `profile` object (or null):
 *   filename       e.g. "foo.icc"
 *   bytes          Uint8Array of the file
 */

export default function App() {
  const [profile, setProfile] = useState(null)
  const [error,   setError]   = useState(null)

  useEffect(() => { preloadEvaluator() }, [])

  const handleFile = useCallback(async (file) => {
    if (!file) return
    setError(null); setProfile(null)
    if (file.size > MAX_ICC_BYTES) {
      setError(`Profile is ${(file.size / 1024 / 1024).toFixed(1)} MB — limit is ${MAX_ICC_BYTES / 1024 / 1024} MB.`)
      return
    }
    try {
      const buffer = await file.arrayBuffer()
      setProfile({ filename: file.name, bytes: new Uint8Array(buffer) })
    } catch (e) {
      setError(e.message || String(e))
    }
  }, [])

  return (
    <div className={styles.layout}>
      <header className={styles.header}>
        <span className={styles.logo}>International Color Consortium</span>
        <span className={styles.subtitle}>Profile Evaluator</span>
      </header>

      <div className={styles.banner}>
        Drop an ICC profile below, then run evaluations powered by the{' '}
        <a href="https://github.com/InternationalColorConsortium/iccDEV" target="_blank" rel="noreferrer">iccDEV</a>{' '}
        reference implementation. First available evaluation: round-trip ΔE and PRMG analysis.
      </div>

      <main className={styles.main}>
        <DropZone onFile={handleFile} />

        {error && (
          <div className={styles.errorBanner}>
            <strong>Error:</strong> {error}
          </div>
        )}

        {profile && (
          <>
            <section className={styles.profileCard}>
              <span className={styles.profileName}>{profile.filename}</span>
              <span className={styles.profileMeta}>
                {profile.bytes.length.toLocaleString()} bytes
              </span>
            </section>

            <h2 className={styles.sectionTitle}>Evaluations</h2>
            <RoundTripCard bytes={profile.bytes} />
          </>
        )}
      </main>

      <footer className={styles.footer}>
        ICC Profile Evaluator · powered by IccProfLib
      </footer>
    </div>
  )
}
