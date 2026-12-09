import pool from './pool.js';

async function migrate() {
  const client = await pool.connect();
  try {
    // Try PostGIS, fall back gracefully
    let hasPostGIS = false;
    try {
      await client.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
      await client.query(`CREATE EXTENSION IF NOT EXISTS postgis`);
      hasPostGIS = true;
      console.log('✅ PostGIS enabled');
    } catch {
      await client.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
      console.log('⚠️  PostGIS not available — using lat/lng columns for geometry');
    }

    // ─── M1: Identity, Registry, Consent ──────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS organisations (
        id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        name       TEXT NOT NULL,
        type       TEXT NOT NULL CHECK (type IN ('exporter','cooperative','association','large_farm','agrivouch')),
        country    TEXT NOT NULL DEFAULT 'KE',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id        UUID REFERENCES organisations(id) ON DELETE CASCADE,
        name          TEXT NOT NULL,
        email         TEXT UNIQUE,
        phone         TEXT UNIQUE,
        password_hash TEXT,
        role          TEXT NOT NULL CHECK (role IN ('admin','exporter_manager','compliance_manager','field_officer','packhouse','farmer','auditor','buyer')),
        is_active     BOOLEAN NOT NULL DEFAULT TRUE,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS farmers (
        id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id        UUID REFERENCES organisations(id),
        national_id   TEXT,
        name          TEXT NOT NULL,
        phone         TEXT,
        language      TEXT NOT NULL DEFAULT 'sw',
        location_name TEXT,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS farms (
        id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id  UUID NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
        org_id     UUID REFERENCES organisations(id),
        name       TEXT NOT NULL,
        village    TEXT,
        county     TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    if (hasPostGIS) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS plots (
          id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          farm_id       UUID NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
          name          TEXT NOT NULL,
          area_ha       NUMERIC(8,4),
          boundary      GEOMETRY(POLYGON, 4326),
          centroid      GEOMETRY(POINT, 4326),
          land_evidence TEXT CHECK (land_evidence IN ('title_deed','lease','chiefs_letter','cooperative_endorsement','field_verification')),
          trust_level   INTEGER NOT NULL DEFAULT 1 CHECK (trust_level BETWEEN 1 AND 5),
          created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_plots_boundary ON plots USING GIST(boundary)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_plots_centroid ON plots USING GIST(centroid)`);
    } else {
      await client.query(`
        CREATE TABLE IF NOT EXISTS plots (
          id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          farm_id       UUID NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
          name          TEXT NOT NULL,
          area_ha       NUMERIC(8,4),
          centroid_lat  NUMERIC(10,7),
          centroid_lng  NUMERIC(10,7),
          boundary_geojson JSONB,
          land_evidence TEXT CHECK (land_evidence IN ('title_deed','lease','chiefs_letter','cooperative_endorsement','field_verification')),
          trust_level   INTEGER NOT NULL DEFAULT 1 CHECK (trust_level BETWEEN 1 AND 5),
          created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS consents (
        id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id  UUID NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
        granted_to UUID REFERENCES organisations(id),
        scope      TEXT NOT NULL,
        granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at TIMESTAMPTZ,
        is_active  BOOLEAN NOT NULL DEFAULT TRUE
      )
    `);

    // ─── M2: Farm Operations ───────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS crop_cycles (
        id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        plot_id             UUID NOT NULL REFERENCES plots(id) ON DELETE CASCADE,
        crop                TEXT NOT NULL,
        variety             TEXT,
        destination         TEXT NOT NULL DEFAULT 'EU',
        planted_at          DATE,
        expected_harvest_at DATE,
        status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','harvested','abandoned')),
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS input_products (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        trade_name       TEXT NOT NULL,
        active_ingredient TEXT NOT NULL,
        pcpb_reg_no      TEXT,
        formulation      TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS application_records (
        id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        crop_cycle_id UUID NOT NULL REFERENCES crop_cycles(id) ON DELETE CASCADE,
        input_id      UUID REFERENCES input_products(id),
        applied_by    UUID REFERENCES users(id),
        applied_at    TIMESTAMPTZ NOT NULL,
        rate_per_ha   NUMERIC(10,4),
        unit          TEXT,
        reason        TEXT,
        geo_lat       NUMERIC(10,7),
        geo_lng       NUMERIC(10,7),
        photo_url     TEXT,
        synced_at     TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS harvest_records (
        id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        crop_cycle_id UUID NOT NULL REFERENCES crop_cycles(id) ON DELETE CASCADE,
        harvested_by  UUID REFERENCES users(id),
        harvested_at  TIMESTAMPTZ NOT NULL,
        quantity_kg   NUMERIC(10,2) NOT NULL,
        grade         TEXT,
        geo_lat       NUMERIC(10,7),
        geo_lng       NUMERIC(10,7),
        photo_url     TEXT,
        synced_at     TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M3: Compliance Engine ─────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS rule_packs (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        crop           TEXT NOT NULL,
        destination    TEXT NOT NULL,
        version        TEXT NOT NULL,
        effective_from DATE NOT NULL,
        effective_to   DATE,
        rules          JSONB NOT NULL,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(crop, destination, version)
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS compliance_checks (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        application_id UUID UNIQUE REFERENCES application_records(id) ON DELETE CASCADE,
        rule_pack_id   UUID REFERENCES rule_packs(id),
        status         TEXT NOT NULL CHECK (status IN ('pass','warn','fail')),
        violations     JSONB,
        vouch_score    INTEGER CHECK (vouch_score BETWEEN 0 AND 100),
        checked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS alerts (
        id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id  UUID REFERENCES farmers(id),
        user_id    UUID REFERENCES users(id),
        type       TEXT NOT NULL CHECK (type IN ('banned_chemical','mrl_risk','phi_violation','general')),
        message_en TEXT NOT NULL,
        message_sw TEXT,
        channel    TEXT NOT NULL CHECK (channel IN ('sms','whatsapp','app','email')),
        sent_at    TIMESTAMPTZ,
        status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M6: Traceability ──────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS lots (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID REFERENCES organisations(id),
        lot_code     TEXT NOT NULL UNIQUE,
        crop         TEXT NOT NULL,
        destination  TEXT NOT NULL,
        quantity_kg  NUMERIC(10,2),
        status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','packed','dispatched','delivered','rejected')),
        vouch_score  INTEGER CHECK (vouch_score BETWEEN 0 AND 100),
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS lot_harvests (
        lot_id     UUID NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
        harvest_id UUID NOT NULL REFERENCES harvest_records(id) ON DELETE CASCADE,
        PRIMARY KEY (lot_id, harvest_id)
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS consignments (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id           UUID REFERENCES organisations(id),
        consignment_code TEXT NOT NULL UNIQUE,
        destination      TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing','documents_ready','cleared','in_transit','delivered','rejected')),
        flight_ref       TEXT,
        departure_at     TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS consignment_lots (
        consignment_id UUID NOT NULL REFERENCES consignments(id) ON DELETE CASCADE,
        lot_id         UUID NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
        PRIMARY KEY (consignment_id, lot_id)
      )
    `);

    // ─── M6: Packhouse, Delivery Receipts, EUDR ──────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS packhouse_intake (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        lot_id           UUID NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
        org_id           UUID REFERENCES organisations(id),
        received_by      UUID REFERENCES users(id),
        received_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        gross_weight_kg  NUMERIC(10,2) NOT NULL,
        accepted_kg      NUMERIC(10,2),
        rejected_kg      NUMERIC(10,2),
        rejection_reason TEXT,
        dry_matter_pct   NUMERIC(5,2),
        defect_pct       NUMERIC(5,2),
        grade            TEXT,
        qc_status        TEXT NOT NULL DEFAULT 'pending' CHECK (qc_status IN ('pending','accepted','partially_accepted','rejected')),
        notes            TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS delivery_receipts (
        id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        lot_id          UUID REFERENCES lots(id),
        farmer_id       UUID NOT NULL REFERENCES farmers(id),
        org_id          UUID REFERENCES organisations(id),
        delivered_at    TIMESTAMPTZ NOT NULL,
        quantity_kg     NUMERIC(10,2) NOT NULL,
        grade           TEXT,
        price_per_kg    NUMERIC(10,2),
        total_amount    NUMERIC(12,2),
        payment_due_at  DATE,
        payment_status  TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','paid','partial')),
        receipt_code    TEXT NOT NULL UNIQUE,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS eudr_checks (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        plot_id        UUID NOT NULL REFERENCES plots(id) ON DELETE CASCADE,
        has_boundary   BOOLEAN NOT NULL DEFAULT FALSE,
        area_ha        NUMERIC(8,4),
        needs_polygon  BOOLEAN NOT NULL DEFAULT FALSE,
        polygon_valid  BOOLEAN,
        status         TEXT NOT NULL CHECK (status IN ('pass','warn','fail','not_applicable')),
        notes          TEXT,
        checked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M4: Certification & Audit ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_checklists (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID REFERENCES organisations(id),
        name         TEXT NOT NULL,
        standard     TEXT NOT NULL CHECK (standard IN ('globalgap_ifa_v6','globalgap_pfa_v6','grasp_v2','ks1758','buyer_scheme')),
        crop         TEXT,
        version      TEXT NOT NULL DEFAULT '1.0',
        items        JSONB NOT NULL DEFAULT '[]',
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_assessments (
        id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id          UUID REFERENCES organisations(id),
        checklist_id    UUID REFERENCES audit_checklists(id),
        farm_id         UUID REFERENCES farms(id),
        assessor_id     UUID REFERENCES users(id),
        status          TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','passed','failed','corrective_action')),
        score_pct       NUMERIC(5,2),
        assessed_at     DATE,
        valid_until     DATE,
        responses       JSONB NOT NULL DEFAULT '{}',
        notes           TEXT,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS non_conformances (
        id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id          UUID REFERENCES organisations(id),
        assessment_id   UUID REFERENCES audit_assessments(id),
        farm_id         UUID REFERENCES farms(id),
        checklist_item  TEXT NOT NULL,
        severity        TEXT NOT NULL CHECK (severity IN ('minor','major','critical')),
        description     TEXT NOT NULL,
        corrective_action TEXT,
        due_date        DATE,
        status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','closed','verified')),
        closed_at       TIMESTAMPTZ,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M5: Quality, Lab & Residue ───────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS lab_samples (
        id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id        UUID REFERENCES organisations(id),
        lot_id        UUID REFERENCES lots(id),
        farm_id       UUID REFERENCES farms(id),
        crop          TEXT NOT NULL,
        sample_ref    TEXT NOT NULL UNIQUE,
        sampled_at    DATE NOT NULL,
        lab_name      TEXT,
        status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','submitted','results_received','passed','failed')),
        results       JSONB,
        report_url    TEXT,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M7: Export Documentation ─────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS export_documents (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id           UUID REFERENCES organisations(id),
        consignment_id   UUID REFERENCES consignments(id) ON DELETE CASCADE,
        doc_type         TEXT NOT NULL CHECK (doc_type IN ('phytosanitary','certificate_of_origin','commercial_invoice','packing_list','health_certificate','eudr_declaration','kephis_permit','kentrade_permit','buyer_spec','other')),
        reference_no     TEXT,
        status           TEXT NOT NULL DEFAULT 'required' CHECK (status IN ('required','in_progress','submitted','approved','rejected')),
        issued_by        TEXT,
        issued_at        DATE,
        expires_at       DATE,
        file_url         TEXT,
        notes            TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M14: Rejection Forensics ─────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS incidents (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id           UUID REFERENCES organisations(id),
        consignment_id   UUID REFERENCES consignments(id),
        lot_id           UUID REFERENCES lots(id),
        incident_type    TEXT NOT NULL CHECK (incident_type IN ('rejection','interception','complaint','near_miss')),
        root_cause       TEXT,
        description      TEXT NOT NULL,
        affected_farms   JSONB,
        corrective_actions JSONB,
        status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','corrective_action','closed')),
        reported_at      DATE NOT NULL DEFAULT CURRENT_DATE,
        closed_at        TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M15: Food Safety ─────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS water_records (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id      UUID REFERENCES organisations(id),
        farm_id     UUID REFERENCES farms(id),
        source_type TEXT NOT NULL CHECK (source_type IN ('borehole','river','dam','municipal','rainwater')),
        tested_at   DATE NOT NULL,
        test_result TEXT CHECK (test_result IN ('pass','fail','pending')),
        parameters  JSONB,
        notes       TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS pest_surveillance (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID REFERENCES organisations(id),
        farm_id      UUID REFERENCES farms(id),
        pest_name    TEXT NOT NULL,
        trap_count   INTEGER,
        observed_at  DATE NOT NULL,
        action_taken TEXT,
        alert_raised BOOLEAN NOT NULL DEFAULT FALSE,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M16: Workers & Social Compliance ────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS workers (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID REFERENCES organisations(id),
        farm_id      UUID REFERENCES farms(id),
        name         TEXT NOT NULL,
        role         TEXT,
        contract_type TEXT CHECK (contract_type IN ('permanent','casual','seasonal')),
        start_date   DATE,
        wage_per_day NUMERIC(10,2),
        trained_at   DATE,
        ppe_issued   BOOLEAN NOT NULL DEFAULT FALSE,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M17: Training & Learning ─────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS training_lessons (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        title_en    TEXT NOT NULL,
        title_sw    TEXT,
        content_en  TEXT NOT NULL,
        content_sw  TEXT,
        category    TEXT NOT NULL CHECK (category IN ('spray_safety','mrl_compliance','harvest_quality','food_safety','record_keeping','eudr','general')),
        channel     TEXT NOT NULL CHECK (channel IN ('app','sms','whatsapp','voice')),
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS training_progress (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id   UUID REFERENCES farmers(id) ON DELETE CASCADE,
        lesson_id   UUID REFERENCES training_lessons(id) ON DELETE CASCADE,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        channel     TEXT,
        UNIQUE(farmer_id, lesson_id)
      )
    `);

    // ─── M20: Weather Intelligence ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS weather_alerts (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id         UUID REFERENCES organisations(id),
        county         TEXT NOT NULL,
        alert_type     TEXT NOT NULL CHECK (alert_type IN ('frost','drought','heavy_rain','hail','wind','heat_stress','flood')),
        severity       TEXT NOT NULL CHECK (severity IN ('watch','warning','advisory')),
        title          TEXT NOT NULL,
        description    TEXT,
        valid_from     TIMESTAMPTZ NOT NULL,
        valid_to       TIMESTAMPTZ,
        source         TEXT DEFAULT 'KMD',
        status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS weather_readings (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farm_id     UUID REFERENCES farms(id) ON DELETE CASCADE,
        recorded_at TIMESTAMPTZ NOT NULL,
        temp_c      NUMERIC(5,2),
        humidity_pct NUMERIC(5,2),
        rainfall_mm NUMERIC(7,2),
        wind_kmh    NUMERIC(6,2),
        source      TEXT DEFAULT 'manual',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M22: Sustainability / ESG ────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS esg_reports (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id         UUID REFERENCES organisations(id),
        report_type    TEXT NOT NULL CHECK (report_type IN ('carbon','water','biodiversity','social','full_esg')),
        period_start   DATE NOT NULL,
        period_end     DATE NOT NULL,
        status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','verified','published')),
        data           JSONB NOT NULL DEFAULT '{}',
        verified_by    TEXT,
        published_at   TIMESTAMPTZ,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS carbon_records (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID REFERENCES organisations(id),
        farm_id      UUID REFERENCES farms(id),
        activity     TEXT NOT NULL CHECK (activity IN ('fertiliser','fuel','transport','cold_storage','packaging','other')),
        quantity     NUMERIC(12,4) NOT NULL,
        unit         TEXT NOT NULL,
        co2e_kg      NUMERIC(12,4),
        recorded_at  DATE NOT NULL,
        notes        TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M23: Agrovet ─────────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS agrovet_products (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        supplier_name    TEXT NOT NULL,
        trade_name       TEXT NOT NULL,
        active_ingredient TEXT,
        category         TEXT NOT NULL CHECK (category IN ('pesticide','fertiliser','seed','equipment','other')),
        pcpb_reg_no      TEXT,
        price_kes        NUMERIC(10,2),
        unit             TEXT,
        in_stock         BOOLEAN NOT NULL DEFAULT TRUE,
        county           TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS agrovet_orders (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id      UUID REFERENCES organisations(id),
        farmer_id   UUID REFERENCES farmers(id),
        product_id  UUID NOT NULL REFERENCES agrovet_products(id),
        quantity    NUMERIC(10,2) NOT NULL,
        unit        TEXT,
        total_kes   NUMERIC(12,2),
        status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','dispatched','delivered','cancelled')),
        notes       TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M24: Production Planning ─────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS production_plans (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id         UUID REFERENCES organisations(id),
        farm_id        UUID REFERENCES farms(id),
        crop           TEXT NOT NULL,
        season         TEXT NOT NULL,
        target_area_ha NUMERIC(8,4),
        target_yield_kg NUMERIC(12,2),
        planned_inputs JSONB DEFAULT '[]',
        planting_date  DATE,
        harvest_date   DATE,
        status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','completed','cancelled')),
        notes          TEXT,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS plan_actuals (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        plan_id     UUID NOT NULL REFERENCES production_plans(id) ON DELETE CASCADE,
        actual_area_ha  NUMERIC(8,4),
        actual_yield_kg NUMERIC(12,2),
        variance_pct    NUMERIC(6,2),
        recorded_at     DATE NOT NULL DEFAULT CURRENT_DATE,
        notes           TEXT,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M25: Open APIs ───────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id       UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        key_hash     TEXT NOT NULL UNIQUE,
        key_prefix   TEXT NOT NULL,
        scopes       JSONB NOT NULL DEFAULT '["read"]',
        is_active    BOOLEAN NOT NULL DEFAULT TRUE,
        last_used_at TIMESTAMPTZ,
        expires_at   TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS api_usage_log (
        id         BIGSERIAL PRIMARY KEY,
        key_id     UUID REFERENCES api_keys(id),
        endpoint   TEXT NOT NULL,
        method     TEXT NOT NULL,
        status     INTEGER,
        duration_ms INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M8: Logistics ────────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS shipments (
        id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id           UUID REFERENCES organisations(id),
        consignment_id   UUID REFERENCES consignments(id) ON DELETE CASCADE,
        carrier          TEXT,
        flight_ref       TEXT,
        booking_ref      TEXT,
        origin_port      TEXT NOT NULL DEFAULT 'NBO',
        dest_port        TEXT NOT NULL,
        etd              TIMESTAMPTZ,
        eta              TIMESTAMPTZ,
        actual_departure TIMESTAMPTZ,
        actual_arrival   TIMESTAMPTZ,
        status           TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','confirmed','departed','in_transit','arrived','delivered','delayed','cancelled')),
        delay_reason     TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS cold_chain_readings (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        shipment_id UUID NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
        sensor_id   TEXT NOT NULL,
        temp_c      NUMERIC(5,2) NOT NULL,
        humidity_pct NUMERIC(5,2),
        lat         NUMERIC(10,7),
        lng         NUMERIC(10,7),
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M9: Market & Payments ────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS contracts (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id         UUID REFERENCES organisations(id),
        buyer_name     TEXT NOT NULL,
        buyer_country  TEXT,
        crop           TEXT NOT NULL,
        grade          TEXT,
        price_per_kg   NUMERIC(10,2) NOT NULL,
        currency       TEXT NOT NULL DEFAULT 'USD',
        quantity_kg    NUMERIC(10,2),
        delivery_start DATE,
        delivery_end   DATE,
        status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','fulfilled','cancelled')),
        terms          TEXT,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id         UUID REFERENCES organisations(id),
        farmer_id      UUID REFERENCES farmers(id),
        delivery_id    UUID REFERENCES delivery_receipts(id),
        amount         NUMERIC(12,2) NOT NULL,
        currency       TEXT NOT NULL DEFAULT 'KES',
        method         TEXT NOT NULL CHECK (method IN ('mpesa','bank','cash','other')),
        mpesa_ref      TEXT,
        status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','reversed')),
        paid_at        TIMESTAMPTZ,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS price_indices (
        id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        crop       TEXT NOT NULL,
        market     TEXT NOT NULL,
        price_usd  NUMERIC(10,4) NOT NULL,
        recorded_at DATE NOT NULL,
        source     TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M10: Finance Enablement ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS finance_packages (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id      UUID NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
        org_id         UUID REFERENCES organisations(id),
        package_type   TEXT NOT NULL CHECK (package_type IN ('credit_score','invoice_finance','insurance','input_credit')),
        status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shared','under_review','approved','declined','expired')),
        shared_with    TEXT,
        consent_id     UUID REFERENCES consents(id),
        data_snapshot  JSONB,
        valid_until    DATE,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M11: Analytics ───────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS analytics_snapshots (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id      UUID REFERENCES organisations(id),
        snapshot_type TEXT NOT NULL CHECK (snapshot_type IN ('weekly','monthly','season')),
        period_start DATE NOT NULL,
        period_end   DATE NOT NULL,
        data         JSONB NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M12: AI Layer ────────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS ai_conversations (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id     UUID REFERENCES users(id),
        farmer_id   UUID REFERENCES farmers(id),
        channel     TEXT NOT NULL CHECK (channel IN ('app','whatsapp','sms')),
        messages    JSONB NOT NULL DEFAULT '[]',
        language    TEXT NOT NULL DEFAULT 'en',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS pest_identifications (
        id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        farmer_id    UUID REFERENCES farmers(id),
        farm_id      UUID REFERENCES farms(id),
        photo_url    TEXT NOT NULL,
        pest_name    TEXT,
        confidence   NUMERIC(5,2),
        advice_en    TEXT,
        advice_sw    TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M19: Shock Radar ─────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS shock_events (
        id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        event_type      TEXT NOT NULL CHECK (event_type IN ('rule_change','mrl_update','market_disruption','weather','disease_outbreak','logistics_disruption','other')),
        title           TEXT NOT NULL,
        description     TEXT,
        affected_crops  JSONB,
        affected_markets JSONB,
        severity        TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
        source          TEXT,
        effective_from  DATE,
        effective_to    DATE,
        status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','resolved','monitoring')),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS shock_consignment_flags (
        shock_id       UUID NOT NULL REFERENCES shock_events(id) ON DELETE CASCADE,
        consignment_id UUID NOT NULL REFERENCES consignments(id) ON DELETE CASCADE,
        reason         TEXT,
        flagged_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (shock_id, consignment_id)
      )
    `);

    // ─── M21: Spot Checks ──────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS spot_checks (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        org_id      UUID REFERENCES organisations(id),
        farm_id     UUID REFERENCES farms(id),
        farmer_id   UUID REFERENCES farmers(id),
        checked_by  UUID REFERENCES users(id),
        findings    JSONB NOT NULL DEFAULT '[]',
        passed      BOOLEAN NOT NULL DEFAULT TRUE,
        notes       TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ─── M21: Audit Log ────────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id         BIGSERIAL PRIMARY KEY,
        actor_id   UUID,
        actor_role TEXT,
        action     TEXT NOT NULL,
        entity     TEXT NOT NULL,
        entity_id  UUID,
        payload    JSONB,
        ip_address TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Indexes
    await client.query(`CREATE INDEX IF NOT EXISTS idx_application_records_cycle ON application_records(crop_cycle_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_compliance_checks_app ON compliance_checks(application_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_lots_org ON lots(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity, entity_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_alerts_farmer ON alerts(farmer_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_assessments_org ON audit_assessments(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_non_conformances_org ON non_conformances(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_lab_samples_org ON lab_samples(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_export_documents_consignment ON export_documents(consignment_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_incidents_org ON incidents(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_workers_farm ON workers(farm_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_training_progress_farmer ON training_progress(farmer_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_shipments_consignment ON shipments(consignment_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_cold_chain_shipment ON cold_chain_readings(shipment_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_payments_farmer ON payments(farmer_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_contracts_org ON contracts(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_finance_packages_farmer ON finance_packages(farmer_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_shock_events_status ON shock_events(status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ai_conversations_user ON ai_conversations(user_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_weather_alerts_county ON weather_alerts(county)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_weather_readings_farm ON weather_readings(farm_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_carbon_records_org ON carbon_records(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_esg_reports_org ON esg_reports(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_agrovet_orders_org ON agrovet_orders(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_production_plans_org ON production_plans(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_api_keys_org ON api_keys(org_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_api_usage_key ON api_usage_log(key_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_spot_checks_org ON spot_checks(org_id)`);

    console.log('✅ Migration complete');
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
