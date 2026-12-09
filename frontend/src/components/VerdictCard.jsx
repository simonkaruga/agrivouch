import { useLang } from '../lib/lang'

const TITLE = {
  en: { green: '✓ Safe to spray', amber: '⚠ Check before spraying', red: '✕ Do not spray' },
  sw: { green: '✓ Salama kunyunyizia', amber: '⚠ Kagua kabla ya kunyunyizia', red: '✕ Usinyunyizie' },
}
const T = {
  en: { unverified: 'Unverified rules', earliest: 'Earliest safe harvest', source: 'Source', from: 'from', pack: 'Rule pack' },
  sw: { unverified: 'Kanuni hazijathibitishwa', earliest: 'Tarehe salama ya kuvuna', source: 'Chanzo', from: 'tangu', pack: 'Kanuni' },
}

/** Shows a guardrail SprayVerdict: colour, reasons with their sources, and the earliest safe harvest. */
export default function VerdictCard({ verdict }) {
  const [lang, setLang] = useLang()
  if (!verdict) return null
  const t = T[lang]
  const reasons = verdict.reasons.filter((r) => r.severity !== 'info')
  return (
    <div role="status" className={`verdict verdict-${verdict.verdict}`}>
      <div className="verdict-head">
        <span className="verdict-title">{TITLE[lang][verdict.verdict]}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {verdict.verified === false && <span className="badge-unverified" title="A compliance specialist has not yet verified this rule pack">{t.unverified}</span>}
          <span className="lang-toggle">
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
            <button type="button" aria-pressed={lang === 'sw'} onClick={() => setLang('sw')}>Kiswahili</button>
          </span>
        </span>
      </div>
      {reasons.length > 0 && (
        <ul>
          {reasons.map((r, i) => (
            <li key={i}>
              {lang === 'sw' ? r.message_sw : r.message_en}
              <span className="src">{t.source}: {r.source}{r.effective_from ? ` · ${t.from} ${r.effective_from}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {verdict.earliestSafeHarvest && (
        <div style={{ marginTop: 8, fontSize: 14 }}>{t.earliest}: <strong>{verdict.earliestSafeHarvest}</strong></div>
      )}
      {verdict.rulePackVersion && <div style={{ marginTop: 4, fontSize: 12, color: 'var(--gray-600)' }}>{t.pack} {verdict.rulePackVersion}</div>}
    </div>
  )
}
