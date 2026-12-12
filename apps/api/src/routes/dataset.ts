import { getFamicDatasetRoute } from '@pesticide/api-contract';
import type { Database } from '@pesticide/db';
import { createRouter } from '../router';
import { getLatestFamicDataset } from '../services/dataset';

export const datasetRoutes = (db: Database) =>
  createRouter().openapi(getFamicDatasetRoute, async (c) => c.json(await getLatestFamicDataset(db), 200));
