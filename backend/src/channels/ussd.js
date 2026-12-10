// USSD menu state machine. Pure: all data comes through the `data` loaders the route provides.
// Africa's Talking sends the whole session's input as one '*'-joined string each time.
const T = {
  sw: {
    root: 'CON Agrivouch\n1. Rekodi zangu\n2. Mzigo na malipo ya mwisho\n3. Kagua dawa\n4. Idhini\n5. Kiswahili/English',
    noSprays: 'END Hakuna rekodi za dawa bado.',
    sprays: 'Dawa za mwisho:',
    noDelivery: 'END Hakuna mzigo uliopokelewa bado.',
    delivery: (d) => `END Mzigo wa mwisho ${d.day}: kg ${d.kg}. Risiti ${d.code}. Malipo: ${d.payment}.`,
    askProduct: 'CON Andika jina la dawa (kiungo hai):',
    noCycle: 'END Huna msimu wa zao uliosajiliwa. Muulize afisa wako wa shamba.',
    verdict: { green: 'SAWA', amber: 'TAHADHARI', red: 'HATARI' },
    consents: (scopes) => `CON Idhini zako: ${scopes.length ? scopes.join(', ') : 'hakuna'}\n1. Acha kuonyesha jina langu hadharani`,
    revoked: 'END Jina lako halitaonyeshwa hadharani tena.',
    invalid: 'END Chaguo si sahihi.',
  },
  en: {
    root: 'CON Agrivouch\n1. My records\n2. Last delivery & payment\n3. Check a product\n4. Consent\n5. Kiswahili/English',
    noSprays: 'END No spray records yet.',
    sprays: 'Last sprays:',
    noDelivery: 'END No delivery received yet.',
    delivery: (d) => `END Last delivery ${d.day}: ${d.kg} kg. Receipt ${d.code}. Payment: ${d.payment}.`,
    askProduct: 'CON Enter the product name (active ingredient):',
    noCycle: 'END You have no registered crop cycle. Ask your field officer.',
    verdict: { green: 'SAFE', amber: 'CAUTION', red: 'DANGER' },
    consents: (scopes) => `CON Your consents: ${scopes.length ? scopes.join(', ') : 'none'}\n1. Stop sharing my name publicly`,
    revoked: 'END Your name will no longer be shown publicly.',
    invalid: 'END Invalid choice.',
  },
};
export const NOT_REGISTERED = 'END Namba haijasajiliwa. Muulize afisa wako wa shamba.\nNumber not registered. Ask your field officer.';
const MAX = 182; // a USSD screen holds about 182 characters

const fit = (s) => (s.length <= MAX ? s : `${s.slice(0, MAX - 1)}…`);

/**
 * @param {{text:string, farmers:{id,org_id,org_name,language}[], data:object}} input
 * @returns {Promise<{reply:string, farmer:object|null}>}
 */
export async function menu({ text, farmers, data }) {
  let seg = text ? String(text).split('*') : [];
  if (!farmers.length) return { reply: NOT_REGISTERED, farmer: null };
  let farmer = farmers[0];
  if (farmers.length > 1) {
    if (!seg.length) {
      return { reply: fit(`CON Chagua mnunuzi / Choose exporter:\n${farmers.map((f, i) => `${i + 1}. ${f.org_name}`).join('\n')}`), farmer: null };
    }
    farmer = farmers[Number(seg[0]) - 1];
    if (!farmer) return { reply: T.sw.invalid, farmer: null };
    seg = seg.slice(1);
  }
  // A language switch earlier in the session is already stored; replaying it must not toggle again.
  while (seg[0] === '5' && seg.length > 1) seg = seg.slice(1);
  let t = T[farmer.language === 'en' ? 'en' : 'sw'];
  const [choice, arg] = seg;

  if (choice === undefined || choice === '') return { reply: t.root, farmer };
  if (choice === '1') {
    const rows = await data.sprays(farmer);
    if (!rows.length) return { reply: t.noSprays, farmer };
    const lines = rows.map((r) => `${r.day} ${r.ai}${r.verdict ? ` ${t.verdict[r.verdict] ?? r.verdict}` : ''}`);
    return { reply: fit(`END ${t.sprays}\n${lines.join('\n')}`), farmer };
  }
  if (choice === '2') {
    const d = await data.lastDelivery(farmer);
    return { reply: d ? fit(t.delivery(d)) : t.noDelivery, farmer };
  }
  if (choice === '3') {
    if (!arg) return { reply: t.askProduct, farmer };
    const v = await data.checkProduct(farmer, seg.slice(1).join('*'));
    if (!v) return { reply: t.noCycle, farmer };
    const lang = farmer.language === 'en' ? 'message_en' : 'message_sw';
    const first = v.reasons.find((r) => r.severity !== 'info');
    return { reply: fit(`END ${t.verdict[v.verdict]}: ${first ? first[lang] ?? first.message_en : ''}`.trim()), farmer };
  }
  if (choice === '4') {
    if (arg === '1') { await data.revokePublic(farmer); return { reply: t.revoked, farmer }; }
    if (arg) return { reply: t.invalid, farmer };
    return { reply: fit(t.consents(await data.consents(farmer))), farmer };
  }
  if (choice === '5') {
    const next = farmer.language === 'en' ? 'sw' : 'en';
    await data.setLanguage(farmer, next);
    t = T[next];
    return { reply: t.root, farmer: { ...farmer, language: next } };
  }
  return { reply: t.invalid, farmer };
}
