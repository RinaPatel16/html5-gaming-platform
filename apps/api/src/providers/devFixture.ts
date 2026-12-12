import type { ProviderAdapter, ProviderPage } from './types';

/**
 * Development fixture adapter. It serves a tiny, obviously fake catalogue so the import pipeline can be tested
 * without a provider agreement. Nothing here describes a real game or a real provider.
 */
export class DevFixtureAdapter implements ProviderAdapter {
  readonly id = 'dev-fixture';
  readonly name = 'Development fixture (not a real provider)';
  readonly isFixture = true;
  constructor(private readonly pages: unknown[][] = DEFAULT_PAGES) {}
  async listCatalogue(cursor?: string): Promise<ProviderPage> {
    const i = cursor ? Number(cursor) : 0;
    return { games: this.pages[i] ?? [], nextCursor: i + 1 < this.pages.length ? String(i + 1) : undefined };
  }
  async healthCheck() { return { ok: true, detail: 'fixture' }; }
}

const DEFAULT_PAGES: unknown[][] = [
  [
    { providerGameId: 'fx-1', title: 'Fixture Puzzle One', developer: 'Fixture Studio', launchUrl: 'https://fixture.invalid/games/fx-1/', thumbnailUrl: 'https://fixture.invalid/thumbs/fx-1.png', categories: ['puzzle'], tags: ['fixture'] },
    { providerGameId: 'fx-2', title: 'Fixture Racer', developer: 'Fixture Studio', launchUrl: 'https://fixture.invalid/games/fx-2/', thumbnailUrl: 'https://fixture.invalid/thumbs/fx-2.png', categories: ['racing', 'not-a-category'], orientation: 'landscape' },
  ],
  [
    { providerGameId: 'fx-3', title: 'Broken entry', developer: 'Fixture Studio', launchUrl: 'http://insecure.invalid/', thumbnailUrl: 'https://fixture.invalid/t.png' },
  ],
];
