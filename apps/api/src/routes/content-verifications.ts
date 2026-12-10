import {
  createContentVerificationRoute,
  getContentVerificationSummaryRoute,
  listContentVerificationsRoute,
} from '@pesticide/api-contract';
import type { Database } from '@pesticide/db';
import type { AuthPrincipal, AuthVariables } from '../middleware/auth';
import { createRouter } from '../router';
import {
  createContentVerification,
  getContentVerificationSummary,
  listContentVerifications,
} from '../services/content-verifications';

function reviewerName(principal: AuthPrincipal | undefined): string {
  switch (principal?.type) {
    case 'firebase':
      return principal.email ?? `firebase:${principal.uid}`;
    case 'api_key':
      return `api_key#${principal.keyIndex}`;
    default:
      return 'dev';
  }
}

export const contentVerificationRoutes = (db: Database) =>
  createRouter<{ Variables: AuthVariables }>()
    .openapi(getContentVerificationSummaryRoute, async (c) => c.json(await getContentVerificationSummary(db), 200))
    .openapi(listContentVerificationsRoute, async (c) => {
      return c.json(await listContentVerifications(db, c.req.valid('query')), 200);
    })
    .openapi(createContentVerificationRoute, async (c) => {
      const body = c.req.valid('json');
      const created = await createContentVerification(db, { ...body, checkedBy: reviewerName(c.get('principal')) });
      if (!created.ok) return c.json({ error: created.error }, 404);
      return c.json(created.record, 200);
    });
