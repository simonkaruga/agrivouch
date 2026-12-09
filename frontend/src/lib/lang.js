import { useState } from 'react'

/** English/Swahili preference, remembered on this device (localStorage 'lang'). */
export function useLang() {
  const [lang, setLangState] = useState(() => (localStorage.getItem('lang') === 'sw' ? 'sw' : 'en'))
  const setLang = (l) => { localStorage.setItem('lang', l); setLangState(l) }
  return [lang, setLang]
}
