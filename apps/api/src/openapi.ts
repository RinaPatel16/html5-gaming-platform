/**
 * OpenAPI 3.1 description of /api/v1. Kept next to the routes; the contract test checks
 * that every documented path responds (not 404 "Unknown API route").
 */
const err = { $ref: '#/components/schemas/Error' };
const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ok = (description: string, schema: object = { type: 'object' }) => ({ 200: { description, ...json(schema) } });
const slug = { name: 'slug', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-z0-9-]{2,60}$' } };

export const openApiSpec = {
  openapi: '3.1.0',
  info: { title: 'H5 Platform API', version: '0.1.0', description: 'Public, player, game-session and admin endpoints. Cookie auth (h5_session) for the web portal with the X-H5-Client: web header on writes; Bearer tokens for other clients.' },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { cookie: { type: 'apiKey', in: 'cookie', name: 'h5_session' }, bearer: { type: 'http', scheme: 'bearer' } },
    schemas: {
      Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } }, required: ['code', 'message'] } } },
      GameCard: { type: 'object', properties: { slug: { type: 'string' }, title: { type: 'string' }, thumbnailUrl: { type: 'string' }, categories: { type: 'array', items: { type: 'string' } }, sessionMinutes: { type: 'integer' }, orientation: { type: 'string' }, badges: { type: 'array', items: { type: 'string' } }, plays7d: { type: 'integer' }, verification: { enum: ['replay', 'plausibility', 'none'] } } },
    },
    responses: { Error: { description: 'Error', ...json(err) } },
  },
  paths: {
    '/auth/guest': { post: { summary: 'Create a guest profile (no personal data)', responses: { 201: { description: 'Guest session' } } } },
    '/auth/register': { post: { summary: 'Register; upgrades the current guest in place', responses: { 201: { description: 'Player session' }, 409: { $ref: '#/components/responses/Error' } } } },
    '/auth/login': { post: { summary: 'Log in; optional guest progress merge', responses: { ...ok('Player session'), 401: { $ref: '#/components/responses/Error' } } } },
    '/auth/logout': { post: { summary: 'Revoke current session', responses: { 204: { description: 'Logged out' } } } },
    '/challenges': { post: { summary: 'Create a Challenge Link from your own confirmed run (idempotent)', responses: { 201: { description: 'Created' }, 200: { description: 'Existing link' } } } },
    '/challenges/{code}': { get: { summary: 'Challenge details and board', responses: ok('Challenge') } },
    '/auth/password/forgot': { post: { summary: 'Email a single-use reset link (always 202, no account disclosure)', responses: { 202: { description: 'Accepted' } } } },
    '/auth/password/reset': { post: { summary: 'Set a new password with a reset token; signs out all sessions', responses: { 204: { description: 'Password changed' }, 400: { description: 'Invalid or expired token' } } } },
    '/auth/password/change': { post: { summary: 'Change password while signed in; signs out other sessions', responses: { 204: { description: 'Password changed' } } } },
    '/auth/logout-all': { post: { summary: 'Revoke all sessions', responses: ok('Count revoked') } },
    '/auth/sessions': { get: { summary: 'List active sessions (linked devices)', responses: ok('Sessions') } },
    '/auth/me': { get: { summary: 'Current user', responses: ok('User') } },
    '/games': { get: { summary: 'List/filter/search games', parameters: ['q', 'category', 'letter', 'mood', 'maxMinutes', 'device', 'orientation', 'input', 'accessibility', 'difficulty', 'capability', 'source', 'releasedAfter', 'releasedBefore', 'sort', 'limit', 'offset'].map((name) => ({ name, in: 'query', schema: { type: 'string' } })), responses: ok('Paged games', { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/GameCard' } }, total: { type: 'integer' } } }) } },
    '/games/{slug}': { get: { summary: 'Game detail', parameters: [slug], responses: ok('Game') } },
    '/games/{slug}/reports': { post: { summary: 'Report a game issue', parameters: [slug], responses: { 201: { description: 'Created' } } } },
    '/search/suggest': { get: { summary: 'Autocomplete (typo tolerant)', parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }], responses: ok('Suggestions') } },
    '/categories': { get: { summary: 'Categories with game counts', responses: ok('Categories') } },
    '/categories/{slug}': { get: { summary: 'Category', parameters: [slug], responses: ok('Category') } },
    '/directory': { get: { summary: 'A–Z letters with counts', responses: ok('Letters') } },
    '/home': { get: { summary: 'Configured homepage sections', responses: ok('Sections') } },
    '/daily': { get: { summary: 'Daily challenges for a date', responses: ok('Daily') } },
    '/game-sessions': { post: { summary: 'Start a play session (server-chosen seed)', responses: { 201: { description: 'Session' } } } },
    '/game-sessions/{id}/finish': { post: { summary: 'Submit result; server verifies before ranking/rewarding', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: ok('Verdict') } },
    '/leaderboards/{slug}': { get: { summary: 'Leaderboard (daily/weekly/all)', parameters: [slug], responses: ok('Leaderboard') } },
    '/me/profile': { get: { summary: 'Profile, XP, level, achievements, stats', responses: ok('Profile') } },
    '/me/favourites': { get: { summary: 'Favourites', responses: ok('Games') } },
    '/me/favourites/{slug}': { put: { summary: 'Add favourite', parameters: [slug], responses: { 204: { description: 'Added' } } }, delete: { summary: 'Remove favourite', parameters: [slug], responses: { 204: { description: 'Removed' } } } },
    '/me/recent': { get: { summary: 'Recently played', responses: ok('Games') } },
    '/me/history': { get: { summary: 'Play history', responses: ok('Sessions') } },
    '/me/saves/{slug}': { get: { summary: 'Cloud save', parameters: [slug], responses: ok('Save') }, put: { summary: 'Write save (optimistic concurrency)', parameters: [slug], responses: { ...ok('Version'), 409: { description: 'Conflict' } } } },
    '/me/reset': { post: { summary: 'Reset guest progress', responses: { 204: { description: 'Reset' } } } },
    '/me/export': { get: { summary: 'Export my data', responses: ok('Export') } },
    '/me': { delete: { summary: 'Delete account (password required)', responses: { 204: { description: 'Deleted' } } } },
    '/flags': { get: { summary: 'Public feature flags', responses: ok('Flags') } },
    '/admin/overview': { get: { summary: 'Admin KPIs (real counts)', responses: ok('Overview') } },
    '/admin/games': { get: { summary: 'Admin game list', responses: ok('Games') } },
    '/admin/games/{slug}': { patch: { summary: 'Change status/featured (audited)', parameters: [slug], responses: ok('Game') } },
    '/admin/reports': { get: { summary: 'Reports queue', responses: ok('Reports') } },
    '/admin/reports/{id}': { patch: { summary: 'Triage report (audited)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: ok('Report') } },
    '/admin/flags': { get: { summary: 'Feature flags', responses: ok('Flags') } },
    '/admin/flags/{key}': { patch: { summary: 'Toggle flag (admin, audited)', parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }], responses: ok('Flag') } },
    '/admin/outbox': { get: { summary: 'Email outbox (admin)', responses: ok('Emails') } },
    '/admin/audit': { get: { summary: 'Audit log (admin)', responses: ok('Entries') } },
  },
} as const;
