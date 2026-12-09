import pool from './pool.js';
import bcrypt from 'bcryptjs';

async function seed() {
  const client = await pool.connect();
  try {
    // Org
    const orgRes = await client.query(`
      INSERT INTO organisations (name, type) VALUES ('Agrivouch Demo Exporter', 'exporter')
      ON CONFLICT DO NOTHING RETURNING id
    `);
    const orgId = orgRes.rows[0]?.id;
    if (!orgId) { console.log('Org already seeded'); await pool.end(); return; }

    // Admin user
    const hash = await bcrypt.hash('Admin1234!', 10);
    await client.query(`
      INSERT INTO users (org_id, name, email, password_hash, role)
      VALUES ($1, 'Simon Admin', 'admin@agrivouch.com', $2, 'admin')
    `, [orgId, hash]);

    // Field officer
    const foHash = await bcrypt.hash('Field1234!', 10);
    await client.query(`
      INSERT INTO users (org_id, name, email, phone, password_hash, role)
      VALUES ($1, 'Jane Field Officer', 'jane@agrivouch.com', '+254700000001', $2, 'field_officer')
    `, [orgId, foHash]);

    // French beans → EU rule pack
    const rules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned from 2020', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned from 2019', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'omethoate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'methamidophos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'acephate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.1, phi_days: 7 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.02, phi_days: 3 },
        { active_ingredient: 'spinosad', eu_mrl_mg_kg: 0.5, phi_days: 3 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.5, phi_days: 14 },
        { active_ingredient: 'cypermethrin', eu_mrl_mg_kg: 0.5, phi_days: 7 },
        { active_ingredient: 'deltamethrin', eu_mrl_mg_kg: 0.05, phi_days: 7 },
        { active_ingredient: 'thiamethoxam', eu_mrl_mg_kg: 0.5, phi_days: 14 },
        { active_ingredient: 'azoxystrobin', eu_mrl_mg_kg: 3.0, phi_days: 3 },
        { active_ingredient: 'mancozeb', eu_mrl_mg_kg: 0.05, phi_days: 14 }
      ],
      min_phi_days_before_harvest: 3,
      destination_notes: 'EU Regulation (EC) No 396/2005. MRLs effective Jan 2025.'
    };

    // Add France overlay to french beans EU pack
    rules.country_overlays = {
      FR: {
        suspended_substances: [
          { active_ingredient: 'carbendazim', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'benomyl', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'glufosinate', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'thiophanate-methyl', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'mancozeb', reason: 'France import suspension Jan 2026' }
        ]
      }
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('french_beans', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(rules)]);

    // Snow peas → EU rule pack
    const snowRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.1, phi_days: 7 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.02, phi_days: 3 },
        { active_ingredient: 'spinosad', eu_mrl_mg_kg: 0.5, phi_days: 3 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.5, phi_days: 14 }
      ],
      min_phi_days_before_harvest: 3,
      destination_notes: 'EU Regulation (EC) No 396/2005.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('snow_peas', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(snowRules)]);

    // Avocado → EU rule pack
    const avocadoRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned from 2020', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned from 2019', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.01, phi_days: 7 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.05, phi_days: 21 },
        { active_ingredient: 'azoxystrobin', eu_mrl_mg_kg: 0.1, phi_days: 7 }
      ],
      maturity: {
        dry_matter_min_pct: 20,
        dry_matter_max_pct: 24,
        note: 'Dry matter requirement varies by variety. Hass minimum 21%. Check airport inspection requirements.'
      },
      destination_notes: 'EU Regulation (EC) No 396/2005. Avocado maturity check required at packhouse intake.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('avocado', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(avocadoRules)]);

    // Coffee → EU rule pack (EUDR applicable)
    const coffeeRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'endosulfan', reason: 'EU banned', eu_mrl_mg_kg: 0.005 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'cypermethrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.05, phi_days: 21 }
      ],
      eudr_applicable: true,
      eudr_deadline_large: '2026-12-30',
      eudr_deadline_small: '2027-06-30',
      destination_notes: 'EUDR applies. Plot geolocation required: single point (<4ha) or polygon (>=4ha) with 6 decimal digit precision. Forest cover check against 31 Dec 2020 cut-off required.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('coffee', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(coffeeRules)]);

    // Demo farmer + farm + plot
    const farmerRes = await client.query(`
      INSERT INTO farmers (org_id, name, phone, language, location_name)
      VALUES ($1, 'John Kamau', '+254711000001', 'sw', 'Kirinyaga')
      RETURNING id
    `, [orgId]);
    const farmerId = farmerRes.rows[0].id;

    const farmRes = await client.query(`
      INSERT INTO farms (farmer_id, org_id, name, village, county)
      VALUES ($1, $2, 'Kamau Farm', 'Kerugoya', 'Kirinyaga')
      RETURNING id
    `, [farmerId, orgId]);
    const farmId = farmRes.rows[0].id;

    await client.query(`
      INSERT INTO plots (farm_id, name, area_ha, land_evidence, trust_level,
        centroid_lat, centroid_lng)
      VALUES ($1, 'Plot A', 0.5, 'chiefs_letter', 3, -0.4833, 37.2833)
    `, [farmId]);

    // Training lessons
    const lessons = [
      { title_en: 'Which chemicals are banned for EU?', title_sw: 'Kemikali zipi zimepigwa marufuku EU?', content_en: 'Chlorpyrifos, dimethoate, omethoate and methamidophos are banned in the EU. Never use them on crops destined for Europe.', content_sw: 'Chlorpyrifos, dimethoate, omethoate na methamidophos zimepigwa marufuku EU. Usizitumie kwenye mazao yanayokwenda Ulaya.', category: 'mrl_compliance', channel: 'sms' },
      { title_en: 'Pre-harvest interval (PHI)', title_sw: 'Muda wa kusubiri kabla ya mavuno', content_en: 'After spraying, you must wait the required number of days before harvesting. Check the label or ask your field officer.', content_sw: 'Baada ya kunyunyizia, lazima usubiri idadi inayohitajika ya siku kabla ya kuvuna. Angalia lebo au uliza afisa wako wa shamba.', category: 'spray_safety', channel: 'whatsapp' },
      { title_en: 'How to keep spray records', title_sw: 'Jinsi ya kuweka rekodi za kunyunyizia', content_en: 'Record every spray: date, product name, rate, and reason. Your field officer can help you log it in the app.', content_sw: 'Rekodi kila kunyunyizia: tarehe, jina la bidhaa, kiwango, na sababu. Afisa wako wa shamba anaweza kukusaidia kuiingiza kwenye programu.', category: 'record_keeping', channel: 'app' },
      { title_en: 'Avocado dry matter check', title_sw: 'Ukaguzi wa dry matter ya avocado', content_en: 'Avocados must have 20-24% dry matter before export. Immature fruit will be rejected at the airport.', content_sw: 'Avocado lazima iwe na dry matter ya 20-24% kabla ya kusafirishwa. Matunda yasiyokomaa yatakataliwa uwanja wa ndege.', category: 'harvest_quality', channel: 'sms' },
      { title_en: 'EUDR: What coffee farmers need to know', title_sw: 'EUDR: Wakulima wa kahawa wanahitaji kujua nini', content_en: 'EU deforestation rules require your plot location to be recorded. Plots under 4ha need one GPS point. Plots over 4ha need a boundary map.', content_sw: 'Sheria za EU za ukataji miti zinahitaji eneo la shamba lako lirekodiwe. Mashamba chini ya hekta 4 yanahitaji nukta moja ya GPS.', category: 'eudr', channel: 'whatsapp' },
      { title_en: 'Food safety: clean water for spraying', title_sw: 'Usalama wa chakula: maji safi ya kunyunyizia', content_en: 'Always use clean water for mixing pesticides. Contaminated water can cause residue failures. Test your water source every season.', content_sw: 'Daima tumia maji safi kuchanganya dawa za wadudu. Maji yaliyochafuliwa yanaweza kusababisha kushindwa kwa mabaki.', category: 'food_safety', channel: 'app' }
    ];
    for (const l of lessons) {
      await client.query(
        `INSERT INTO training_lessons (title_en, title_sw, content_en, content_sw, category, channel)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [l.title_en, l.title_sw, l.content_en, l.content_sw, l.category, l.channel]
      );
    }

    // GlobalG.A.P. IFA v6 checklist (key items)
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
      { id: 'FV3', section: 'Fruit & Veg', requirement: 'Packhouse hygiene records maintained', level: 'minor_must' },
      { id: 'WK1', section: 'Workers Health', requirement: 'Worker health and safety policy in place', level: 'major_must' },
      { id: 'WK2', section: 'Workers Health', requirement: 'PPE provided and used correctly', level: 'major_must' },
      { id: 'WK3', section: 'Workers Health', requirement: 'Grievance mechanism available to workers', level: 'minor_must' }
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

    console.log('✅ Seed complete');
    console.log('   Admin: admin@agrivouch.com / Admin1234!');
    console.log('   Field officer: jane@agrivouch.com / Field1234!');
  } catch (err) {
    console.error('Seed failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
