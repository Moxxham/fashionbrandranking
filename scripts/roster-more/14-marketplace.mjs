// Batch 14 — high-volume marketplace labels with no entry (audit F10, November 2026; labels that only lacked an
// alias, such as George, Burton, BoohooMAN and SikSilk, are in scripts/aliases.mjs instead),
// and sub-lines split from their parent so a badge no longer gives them the parent's score (audit F7).
// Editorial scores aligned with their nearest existing peers (Boohoo Man, George at Asda); no sources recorded
// yet, so confidence is 0.7 and they appear in the review queue.
export default [
  // Fast fashion and supermarket clothing: the bulk of UK resale listings
  ['Shein', 'CN', 'Nanjing', 2008, 'contemporary', 'mainstream', [34, 34, 50, 32, 72, 46, 40, 30], 'Ultra-fast-fashion basics and trend pieces', 'Online ultra-fast-fashion retailer selling very low-priced, short-lived trend clothing.', 0.7],
  ['TU', 'GB', 'London', null, 'essentials', 'mainstream', [44, 44, 44, 44, 80, 56, 54, 56], 'Supermarket basics', 'Sainsbury’s own clothing label of low-priced everyday basics.', 0.7],
  ['Boohoo', 'GB', 'Manchester', 2006, 'contemporary', 'mainstream', [38, 36, 56, 36, 74, 54, 48, 40], 'Fast-fashion trend pieces', 'Manchester online fast-fashion retailer with very short product cycles.', 0.7],
  ['Brandy Melville', 'IT', null, null, 'essentials', 'mainstream', [46, 46, 58, 44, 62, 58, 50, 38], 'One-size basics and logo sweatshirts', 'Italian-founded label of one-size casual basics, popular on resale sites.', 0.7],
  // Sub-lines with their own quality and price, split from the parent brand
  ['Fear of God Essentials', 'US', 'Los Angeles', null, 'streetwear', 'accessible', [64, 62, 64, 62, 56, 66, 62, 46], 'Oversized logo hoodies and sweatpants', 'Fear of God’s lower-priced diffusion line of logo basics, far below the main line in make.', 0.7],
  ['HUGO', 'DE', 'Metzingen', null, 'contemporary', 'accessible', [62, 62, 64, 60, 58, 62, 62, 58], 'Logo tees and trend-led tailoring', 'Hugo Boss’s younger, trend-led line, priced and made below BOSS.', 0.7],
  ['Lauren Ralph Lauren', 'US', 'New York', 1996, 'trad', 'accessible', [64, 62, 58, 64, 64, 62, 62, 52], 'Department-store tailoring and shirts', 'Ralph Lauren’s lower-priced line, sold mainly through department stores.', 0.7],
];
