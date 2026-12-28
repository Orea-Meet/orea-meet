import type express from 'express';
import { db } from '../db.js';

export interface CommunityRoutesDeps {
  getAuthenticatedUser: (req: express.Request) => Promise<any>;
  ideasCreateLimiter: express.RequestHandler;
}

export function registerCommunityRoutes(app: express.Express, deps: CommunityRoutesDeps) {
  const { getAuthenticatedUser, ideasCreateLimiter } = deps;

  app.get('/api/ideas', async (_req, res) => {
    try {
      const ideas = await db.getIdeas();
      res.json(ideas);
    } catch (err) {
      console.error('[API] GET /api/ideas error:', err);
      res.status(500).json({ error: 'Failed to load ideas' });
    }
  });

  app.post('/api/ideas', ideasCreateLimiter, async (req, res) => {
    try {
      const authUser = await getAuthenticatedUser(req);
      const { title, description, category } = req.body || {};
      if (!title || typeof title !== 'string' || title.trim().length < 3) {
        return res.status(400).json({ error: 'Please enter a short title (at least 3 characters).' });
      }
      const created = await db.createIdea({
        title: title.trim(),
        description: typeof description === 'string' ? description : '',
        category: typeof category === 'string' ? category : 'Feature',
        authorId: authUser?.id || null,
        authorName: authUser?.name || 'Community Member'
      });
      res.status(201).json(created);
    } catch (err) {
      console.error('[API] POST /api/ideas error:', err);
      res.status(500).json({ error: 'Failed to submit idea' });
    }
  });

  app.get('/api/changelog', async (_req, res) => {
    try {
      const entries = await db.getChangelogEntries();
      res.json(entries);
    } catch (err) {
      console.error('[API] GET /api/changelog error:', err);
      res.status(500).json({ error: 'Failed to load changelog' });
    }
  });
}
