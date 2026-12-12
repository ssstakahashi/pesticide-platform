import {
  createApiClientRoute,
  issueApiClientKeyRoute,
  listApiClientsRoute,
  revokeApiClientKeyRoute,
  updateApiClientRoute,
} from '@pesticide/api-contract';
import type { Database } from '@pesticide/db';
import { principalName, type AuthVariables } from '../middleware/auth';
import { createRouter } from '../router';
import {
  ApiClientSlugConflictError,
  createApiClient,
  issueApiClientKey,
  listApiClients,
  revokeApiClientKey,
  updateApiClient,
} from '../services/api-clients';

const clientNotFound = { error: '連携アプリが見つかりません' };
const keyNotFound = { error: 'APIキーが見つかりません' };

export const apiClientAdminRoutes = (db: Database) =>
  createRouter<{ Variables: AuthVariables }>()
    .openapi(listApiClientsRoute, async (c) => {
      return c.json({ items: await listApiClients(db) }, 200);
    })
    .openapi(createApiClientRoute, async (c) => {
      try {
        return c.json(await createApiClient(db, c.req.valid('json'), principalName(c.get('principal'))), 200);
      } catch (error) {
        if (error instanceof ApiClientSlugConflictError) return c.json({ error: error.message }, 400);
        throw error;
      }
    })
    .openapi(updateApiClientRoute, async (c) => {
      const client = await updateApiClient(db, c.req.valid('param').id, c.req.valid('json'));
      if (!client) return c.json(clientNotFound, 404);
      return c.json(client, 200);
    })
    .openapi(issueApiClientKeyRoute, async (c) => {
      const issued = await issueApiClientKey(db, c.req.valid('param').id, c.req.valid('json'));
      if (!issued) return c.json(clientNotFound, 404);
      return c.json(issued, 200);
    })
    .openapi(revokeApiClientKeyRoute, async (c) => {
      const { id, keyId } = c.req.valid('param');
      const revoked = await revokeApiClientKey(db, id, keyId);
      if (!revoked) return c.json(keyNotFound, 404);
      return c.json(revoked, 200);
    });
