/** Adds the one page the games server makes on the fly, so games/dist can be hosted as a static site (render.yaml). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/config';
import { GAMES_DIST, vaultPage } from '../src/gamesServer';

writeFileSync(join(GAMES_DIST, 'vault.html'), vaultPage(config.webOrigin));
console.log(`Games site ready for ${config.webOrigin}`);
