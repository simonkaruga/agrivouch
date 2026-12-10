import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import pool from './db/pool.js';
import { errorHandler } from './middleware/errorHandler.js';

import authRoutes from './modules/m1_identity/auth.routes.js';
import passportRoutes from './modules/m18_portals/passport.routes.js';
import ussdRoutes from './modules/m18_portals/ussd.routes.js';
import whatsappRoutes from './modules/m18_portals/whatsapp.routes.js';
import photoRoutes from './modules/m2_farm_ops/photos.routes.js';
import farmerRoutes from './modules/m1_identity/farmers.routes.js';
import farmRoutes from './modules/m1_identity/farms.routes.js';
import farmOpsRoutes from './modules/m2_farm_ops/farmOps.routes.js';
import complianceRoutes from './modules/m3_compliance/compliance.routes.js';
import certificationRoutes from './modules/m4_certification/certification.routes.js';
import qualityRoutes from './modules/m5_quality/quality.routes.js';
import traceabilityRoutes from './modules/m6_traceability/traceability.routes.js';
import exportDocsRoutes from './modules/m7_export_docs/exportDocs.routes.js';
import adminRoutes from './modules/m13_admin/admin.routes.js';
import rejectionRoutes from './modules/m14_rejection/rejection.routes.js';
import foodSafetyRoutes from './modules/m15_food_safety/foodSafety.routes.js';
import workersRoutes from './modules/m16_workers/workers.routes.js';
import trainingRoutes from './modules/m17_training/training.routes.js';
import portalsRoutes from './modules/m18_portals/portals.routes.js';
import logisticsRoutes from './modules/m8_logistics/logistics.routes.js';
import marketRoutes from './modules/m9_market/market.routes.js';
import financeRoutes from './modules/m10_finance/finance.routes.js';
import analyticsRoutes from './modules/m11_analytics/analytics.routes.js';
import aiRoutes from './modules/m12_ai/ai.routes.js';
import shockRadarRoutes from './modules/m19_shock_radar/shockRadar.routes.js';
import weatherRoutes from './modules/m20_weather/weather.routes.js';
import esgRoutes from './modules/m24_esg/esg.routes.js';
import agrovetRoutes from './modules/m22_agrovet/agrovet.routes.js';
import productionRoutes from './modules/m23_production/production.routes.js';
import openApiRoutes from './modules/m25_open_api/openApi.routes.js';
import antiFraudRoutes from './modules/m21_antiFraud/antiFraud.routes.js';
import ledgerRoutes from './modules/m21_antiFraud/ledger.routes.js';
import packhouseRoutes from './modules/m6_traceability/packhouse.routes.js';


export function createApp() {
  const app = express();

  app.use(pinoHttp({ enabled: process.env.NODE_ENV !== 'test' }));
  app.set('trust proxy', 1);
  app.use(helmet());
  const origins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173').split(',').map(s => s.trim());
  app.use(cors({ origin: origins, credentials: true }));
  const limitAuth = process.env.NODE_ENV !== 'test' || process.env.RATE_LIMIT_TEST === '1';
  if (limitAuth) {
    app.use(['/api/auth/login', '/api/auth/pin-login', '/api/auth/register'], rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
      message: { error: 'Too many attempts, try again in a minute' } }));
  }
  // Signed webhooks need the raw body, so they are mounted before the JSON parser.
  app.use('/api/channels/whatsapp', whatsappRoutes);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' }));

  app.get('/health', (_, res) => res.json({ status: 'ok', service: 'agrivouch-api', version: '1.0.0' }));
  app.get('/ready', async (_, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable', db: 'down' });
    }
  });

  // Routes
  app.use('/api/public', passportRoutes); // no authentication: public lot passports
  app.use('/api/channels/ussd', ussdRoutes); // no authentication: verified by callback key
  app.use('/api/auth', authRoutes);
  app.use('/api/farmers', farmerRoutes);
  app.use('/api/farms', farmRoutes);
  app.use('/api/farm-ops', farmOpsRoutes);
  app.use('/api/photos', photoRoutes);
  app.use('/api/compliance', complianceRoutes);
  app.use('/api/certification', certificationRoutes);
  app.use('/api/quality', qualityRoutes);
  app.use('/api/traceability', traceabilityRoutes);
  app.use('/api/export-docs', exportDocsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/rejection', rejectionRoutes);
  app.use('/api/food-safety', foodSafetyRoutes);
  app.use('/api/workers', workersRoutes);
  app.use('/api/training', trainingRoutes);
  app.use('/api/portals', portalsRoutes);
  app.use('/api/logistics', logisticsRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/finance', financeRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/shock-radar', shockRadarRoutes);
  app.use('/api/weather', weatherRoutes);
  app.use('/api/esg', esgRoutes);
  app.use('/api/agrovet', agrovetRoutes);
  app.use('/api/production', productionRoutes);
  app.use('/api/open', openApiRoutes);
  app.use('/api/anti-fraud', antiFraudRoutes);
  app.use('/api/packhouse', packhouseRoutes);
  app.use('/api/ledger', ledgerRoutes);

  app.use((req, res) => res.status(404).json({ error: `Route ${req.method} ${req.path} not found` }));
  app.use(errorHandler);
  return app;
}
