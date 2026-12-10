import { Link } from 'react-router-dom'
import { useField } from './context'

// Filled in by the field workflows task.
export default function Scouting() {
  const { t } = useField()
  return <div className="field-card"><p>{t.comingSoon}</p><Link className="field-btn" to="/field">{t.back}</Link></div>
}
