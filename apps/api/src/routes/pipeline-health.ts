import { getPipelineHealthRoute } from '@pesticide/api-contract';
import type { Database } from '@pesticide/db';
import type { AuthVariables } from '../middleware/auth';
import { createRouter } from '../router';
import { getPipelineHealth } from '../services/pipeline-health';

export const pipelineHealthRoutes = (db: Database) =>
  createRouter<{ Variables: AuthVariables }>().openapi(getPipelineHealthRoute, async (c) => {
    return c.json(await getPipelineHealth(db), 200);
  });
