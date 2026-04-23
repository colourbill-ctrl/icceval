import { useState } from 'react'
import { roundTripProfile, MAX_GRAN } from '../lib/evaluator.js'
import styles from './RoundTripCard.module.css'

const INTENTS = [
  { value: 0, label: 'Perceptual' },
  { value: 1, label: 'Relative Colorimetric' },
  { value: 2, label: 'Saturation' },
  { value: 3, label: 'Absolute Colorimetric' },
]

export default function RoundTripCard({ bytes }) {
  const [intent, setIntent]   = useState(1)
  const [gran,   setGran]     = useState(0)      // 0 = library default
  const [useMpe, setUseMpe]   = useState(false)
  const [busy,   setBusy]     = useState(false)
  const [result, setResult]   = useState(null)
  const [error,  setError]    = useState(null)

  async function handleEvaluate() {
    setBusy(true); setError(null)
    try {
      const r = await roundTripProfile(bytes, { intent, gran, useMpe })
      setResult(r)
    } catch (e) {
      setError(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles.card}>
      <header className={styles.cardHeader}>
        <span className={styles.cardTitle}>Round Trip Analysis</span>
        <span className={styles.cardSub}>
          ΔE statistics for device→Lab→device→Lab and PRMG interoperability
        </span>
      </header>

      <div className={styles.controls}>
        <label className={styles.control}>
          <span>Rendering intent</span>
          <select
            value={intent}
            onChange={(e) => setIntent(Number(e.target.value))}
            disabled={busy}
          >
            {INTENTS.map((i) => (
              <option key={i.value} value={i.value}>{i.label}</option>
            ))}
          </select>
        </label>

        <label className={styles.control}>
          <span>Granularity</span>
          <input
            type="number"
            min="0"
            max={MAX_GRAN}
            step="1"
            value={gran}
            onChange={(e) => setGran(Math.max(0, Math.min(MAX_GRAN, Number(e.target.value) || 0)))}
            disabled={busy}
          />
          <span className={styles.hint}>0 = library default (17), max {MAX_GRAN}</span>
        </label>

        <label className={`${styles.control} ${styles.controlInline}`}>
          <input
            type="checkbox"
            checked={useMpe}
            onChange={(e) => setUseMpe(e.target.checked)}
            disabled={busy}
          />
          <span>Use MPE tags</span>
        </label>

        <button
          type="button"
          className={`btn-primary ${styles.runBtn}`}
          onClick={handleEvaluate}
          disabled={busy}
        >
          {busy ? 'Evaluating…' : 'Evaluate'}
        </button>
      </div>

      {error && (
        <div className={styles.error}>
          <strong>Error:</strong> {error}
        </div>
      )}

      {result && <Results data={result} />}
    </section>
  )
}

function Results({ data }) {
  return (
    <div className={styles.results}>
      <dl className={styles.summary}>
        <dt>Rendering intent</dt><dd>{data.params.intent}</dd>
        <dt>Granularity</dt><dd>{data.params.gran || 'default'}</dd>
        <dt>MPE tags</dt><dd>{data.params.useMpe ? 'yes' : 'no'}</dd>
        <dt>Specified gamut</dt><dd>{data.gamut}</dd>
      </dl>

      <div className={styles.rtGrid}>
        <RoundTripTable title="Round Trip 1" data={data.roundTrip1} note="device→Lab vs device→Lab→device→Lab" />
        <RoundTripTable title="Round Trip 2" data={data.roundTrip2} note="RT1 Lab vs RT2 Lab (stability)" />
      </div>

      {data.prmg.total > 0 && <PrmgTable prmg={data.prmg} />}
    </div>
  )
}

function RoundTripTable({ title, data, note }) {
  return (
    <div className={styles.rtTable}>
      <h3>{title}</h3>
      <p className={styles.rtNote}>{note}</p>
      <table>
        <tbody>
          <tr><th>Min ΔE</th>  <td>{data.minDE.toFixed(2)}</td></tr>
          <tr><th>Mean ΔE</th> <td>{data.meanDE.toFixed(2)}</td></tr>
          <tr><th>Max ΔE</th>  <td>{data.maxDE.toFixed(2)}</td></tr>
          <tr>
            <th>Max Lab</th>
            <td className={styles.lab}>
              L={data.maxLab[0].toFixed(2)},
              {' '}a={data.maxLab[1].toFixed(2)},
              {' '}b={data.maxLab[2].toFixed(2)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function PrmgTable({ prmg }) {
  const buckets = [
    { key: 'de1',  label: 'ΔE ≤ 1.0' },
    { key: 'de2',  label: 'ΔE ≤ 2.0' },
    { key: 'de3',  label: 'ΔE ≤ 3.0' },
    { key: 'de5',  label: 'ΔE ≤ 5.0' },
    { key: 'de10', label: 'ΔE ≤ 10.0' },
  ]

  return (
    <div className={styles.prmg}>
      <h3>PRMG Interoperability — Round Trip Results</h3>
      <table>
        <thead>
          <tr><th>Bucket</th><th>Count</th><th>Percentage</th><th /></tr>
        </thead>
        <tbody>
          {buckets.map((b) => {
            const count = prmg[b.key]
            const pct = prmg.total ? (count / prmg.total) * 100 : 0
            return (
              <tr key={b.key}>
                <th>{b.label}</th>
                <td className={styles.num}>{count.toLocaleString()}</td>
                <td className={styles.num}>{pct.toFixed(1)}%</td>
                <td className={styles.barCell}>
                  <div className={styles.bar} style={{ width: `${pct}%` }} />
                </td>
              </tr>
            )
          })}
          <tr className={styles.total}>
            <th>Total</th>
            <td className={styles.num}>{prmg.total.toLocaleString()}</td>
            <td /><td />
          </tr>
        </tbody>
      </table>
    </div>
  )
}
