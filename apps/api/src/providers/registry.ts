import { config } from '../config';
import { DevFixtureAdapter } from './devFixture';
import type { ProviderAdapter } from './types';

/**
 * Adapters the platform knows about. Real providers are added here only after a signed agreement and owner
 * approval (charter §11). The development fixture is never registered in production.
 */
export function registeredAdapters(): ProviderAdapter[] {
  return config.isProd ? [] : [new DevFixtureAdapter()];
}
export const adapterById = (id: string) => registeredAdapters().find((a) => a.id === id);
