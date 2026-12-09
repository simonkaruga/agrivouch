import pool from './pool.js';

async function seedNew() {
  const client = await pool.connect();
  try {
    const lessons = [
      { title_en: 'Which chemicals are banned for EU?', title_sw: 'Kemikali zipi zimepigwa marufuku EU?', content_en: 'Chlorpyrifos, dimethoate, omethoate and methamidophos are banned in the EU. Never use them on crops destined for Europe.', content_sw: 'Chlorpyrifos, dimethoate, omethoate na methamidophos zimepigwa marufuku EU.', category: 'mrl_compliance', channel: 'sms' },
      { title_en: 'Pre-harvest interval (PHI)', title_sw: 'Muda wa kusubiri kabla ya mavuno', content_en: 'After spraying, wait the required number of days before harvesting. Check the label or ask your field officer.', content_sw: 'Baada ya kunyunyizia, subiri idadi inayohitajika ya siku kabla ya kuvuna.', category: 'spray_safety', channel: 'whatsapp' },
      { title_en: 'How to keep spray records', title_sw: 'Jinsi ya kuweka rekodi za kunyunyizia', content_en: 'Record every spray: date, product name, rate, and reason. Your field officer can help you log it in the app.', content_sw: 'Rekodi kila kunyunyizia: tarehe, jina la bidhaa, kiwango, na sababu.', category: 'record_keeping', channel: 'app' },
      { title_en: 'Avocado dry matter check', title_sw: 'Ukaguzi wa dry matter ya avocado', content_en: 'Avocados must have 20-24% dry matter before export. Immature fruit will be rejected at the airport.', content_sw: 'Avocado lazima iwe na dry matter ya 20-24% kabla ya kusafirishwa.', category: 'harvest_quality', channel: 'sms' },
      { title_en: 'EUDR: What coffee farmers need to know', title_sw: 'EUDR: Wakulima wa kahawa wanahitaji kujua nini', content_en: 'EU deforestation rules require your plot location to be recorded. Plots under 4ha need one GPS point. Plots over 4ha need a boundary map.', content_sw: 'Sheria za EU za ukataji miti zinahitaji eneo la shamba lako lirekodiwe.', category: 'eudr', channel: 'whatsapp' },
      { title_en: 'Food safety: clean water for spraying', title_sw: 'Usalama wa chakula: maji safi ya kunyunyizia', content_en: 'Always use clean water for mixing pesticides. Test your water source every season.', content_sw: 'Daima tumia maji safi kuchanganya dawa za wadudu.', category: 'food_safety', channel: 'app' },
    ];
    for (const l of lessons) {
      await client.query(
        `INSERT INTO training_lessons (title_en, title_sw, content_en, content_sw, category, channel)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [l.title_en, l.title_sw, l.content_en, l.content_sw, l.category, l.channel]
      );
    }
    console.log('✅ Training lessons seeded');

    const ggapItems = [
      { id: 'AF1', section: 'All Farm Base', requirement: 'Farm risk assessment completed', level: 'major_must' },
      { id: 'AF2', section: 'All Farm Base', requirement: 'Site history and management records available', level: 'major_must' },
      { id: 'AF3', section: 'All Farm Base', requirement: 'Workers trained on food safety and hygiene', level: 'major_must' },
      { id: 'CB1', section: 'Crop Base', requirement: 'Spray records complete with product, rate, date and PHI', level: 'major_must' },
      { id: 'CB2', section: 'Crop Base', requirement: 'Only registered and approved products used', level: 'major_must' },
      { id: 'CB3', section: 'Crop Base', requirement: 'Pre-harvest intervals observed', level: 'major_must' },
      { id: 'CB4', section: 'Crop Base', requirement: 'Residue testing plan in place', level: 'minor_must' },
      { id: 'FV1', section: 'Fruit & Veg', requirement: 'Harvest hygiene procedures documented', level: 'major_must' },
      { id: 'FV2', section: 'Fruit & Veg', requirement: 'Water used for post-harvest tested', level: 'major_must' },
      { id: 'WK1', section: 'Workers Health', requirement: 'Worker health and safety policy in place', level: 'major_must' },
      { id: 'WK2', section: 'Workers Health', requirement: 'PPE provided and used correctly', level: 'major_must' },
      { id: 'WK3', section: 'Workers Health', requirement: 'Grievance mechanism available to workers', level: 'minor_must' },
    ];
    await client.query(
      `INSERT INTO audit_checklists (name, standard, crop, version, items)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      ['GlobalG.A.P. IFA v6 — Fruit & Vegetables', 'globalgap_ifa_v6', 'french_beans', '6.0', JSON.stringify(ggapItems)]
    );
    await client.query(
      `INSERT INTO audit_checklists (name, standard, crop, version, items)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      ['GlobalG.A.P. PFA v6 — Entry Level', 'globalgap_pfa_v6', null, '6.0', JSON.stringify(ggapItems.slice(0, 6))]
    );
    console.log('✅ Checklists seeded');
  } catch (err) {
    console.error('Seed failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seedNew();
