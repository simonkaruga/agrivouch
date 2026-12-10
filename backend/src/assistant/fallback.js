// Deterministic advisory used when no language model is configured (Round 5 adds the Claude API).
// Answers only general guidance; never a product-specific limit.
export function answer(text, lang = 'en') {
  const sw = lang === 'sw';
  const t = String(text ?? '').toLowerCase();
  if (t.includes('spray') || t.includes('dawa')) {
    return sw ? 'Hakikisha unatumia dawa zilizoidhinishwa na PCPB tu. Angalia PHI kabla ya kuvuna.'
      : 'Only use PCPB-registered pesticides. Always observe the Pre-Harvest Interval (PHI) before harvesting.';
  }
  if (t.includes('mrl') || t.includes('residue') || t.includes('mabaki')) {
    return sw ? 'MRL ni kiwango cha juu cha mabaki ya dawa kinachokubalika. Fuata maelekezo ya dawa.'
      : 'MRL is the Maximum Residue Level allowed. Follow label rates and PHI to stay compliant.';
  }
  if (t.includes('eudr') || t.includes('deforestation') || t.includes('misitu')) {
    return sw ? 'EUDR inahitaji ushahidi kwamba mashamba yako hayako kwenye ardhi iliyokatwa misitu baada ya Desemba 2020. Hakikisha mipaka ya shamba imesajiliwa.'
      : 'EUDR requires proof that your farm plots are not on deforested land after Dec 2020. Ensure your plot boundaries are registered.';
  }
  return sw ? 'Asante kwa swali lako. Tafadhali wasiliana na afisa wako wa shamba kwa ushauri zaidi.'
    : 'Thank you for your question. Please consult your field officer for detailed advice.';
}
