/**
 * Roster expansion batches — same row format as scripts/roster.mjs, one file per theme.
 * Check a batch for duplicates and bad fields with `node scripts/check-roster.mjs <file>`.
 */
import b01 from './01-tailoring-cloth.mjs';
import b02 from './02-footwear.mjs';
import b03 from './03-outdoor-sport-work.mjs';
import b04 from './04-streetwear-fashion.mjs';
import b05 from './05-europe-outerwear-knit-underwear.mjs';
import b06 from './06-american.mjs';
import b07 from './07-accessories.mjs';
import b08 from './08-world.mjs';
import b09 from './09-japan.mjs';
import b10 from './10-designers-vintage-stores.mjs';
import b11 from './11-niche-boots-sport-basics.mjs';
import b12 from './12-korea-china-japan-americas-accessories.mjs';
import b13 from './13-final.mjs';
import b14 from './14-marketplace.mjs';
import b15 from './15-unscored-list.mjs';

export const MORE = [...b01, ...b02, ...b03, ...b04, ...b05, ...b06, ...b07, ...b08, ...b09, ...b10, ...b11, ...b12, ...b13, ...b14, ...b15];
