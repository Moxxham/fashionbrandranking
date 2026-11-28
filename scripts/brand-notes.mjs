/**
 * Brand notes the extension needs beside the score — catalogue name → note (audit F7, F8).
 *
 * LICENSED     the name is licensed to different makers by region or decade, so what is sold under it
 *              varies more than one score can say. The badge tooltip says so.
 * ERA          a well-documented change in where or how the brand made things, so second-hand pieces
 *              from either side of it can differ from today's score. `until` = the last year of the
 *              earlier period. Shown in the tooltip; the score itself is not changed.
 * COUNTERFEIT  brands widely counterfeited on resale sites. On Vinted, a listing far below the brand's
 *              typical price is flagged "unusually cheap" instead of being scored up for its price.
 *
 * Editorial notes: add only what is well documented. `--strict` fails on a name with no brand.
 */
export const LICENSED = [
  'Pierre Cardin',
  'Lonsdale',
  'Slazenger',
  'Kangol',
  'Ben Sherman',
  'Lee Cooper',
  'Umbro',
  'Champion',
  'Nautica',
  'Ellesse',
  'Everlast',
  'Karrimor',
  'Fila',
];

export const ERA = {
  "Levi's": { until: 2003, note: 'US-made Levi’s, from before the last US factories closed in 2003–04, are made differently from later, offshore production.' },
  'Dr. Martens': { until: 2003, note: 'Made in England until 2003; most production has been in Asia since, apart from the Made in England line.' },
  Clarks: { until: 2005, note: 'Clarks closed its last UK shoe factories by 2005; older UK-made pairs differ from later production.' },
  Burberry: { until: 2007, note: 'Burberry closed its Treorchy, Wales factory in 2007; older pieces may differ in make from later ones.' },
};

export const COUNTERFEIT = [
  'Stone Island',
  'Moncler',
  'Canada Goose',
  'C.P. Company',
  'Polo Ralph Lauren',
  'Lacoste',
  'Burberry',
  'Gucci',
  'Louis Vuitton',
  'Prada',
  'Balenciaga',
  'Dior',
  'Saint Laurent',
  'Givenchy',
  'Fendi',
  'Versace',
  'Dolce & Gabbana',
  'Hermès',
  'Off-White',
  'Supreme',
  'Palace',
  'Corteiz',
  'Trapstar',
  'A Bathing Ape',
  'Chrome Hearts',
  'Amiri',
  'Gallery Dept.',
  'Hellstar',
  'Fear of God',
  'Fear of God Essentials',
  'Represent',
  'Nike',
  'Jordan',
  'Adidas',
  'The North Face',
  "Arc'teryx",
  'Ray-Ban',
  'Oakley',
  'UGG',
];
