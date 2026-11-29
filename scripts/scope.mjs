/**
 * Scope (methodology v1.2): clothing only. Footwear and accessories are out of scope: footwear-only and
 * accessories-only brands were removed on 29 November 2026. These brands were classed footwear or accessories but
 * sell substantial clothing, so they stay, moved to a clothing discipline and rated on their clothing alone.
 *
 * neutralBuild: their build scores (material, construction, longevity, consistency) were made on their shoes or
 * accessories, so until their clothing's build is assessed from recorded evidence the generator publishes the
 * neutral build score instead (METHODOLOGY 2.2). Sock makers keep theirs: socks are clothing.
 */
export const MOVED = {
  'Hermès': {
    from: 'accessories',
    to: 'designer',
    neutralBuild: true
  },
  'Bottega Veneta': {
    from: 'accessories',
    to: 'designer',
    neutralBuild: true
  },
  'New Balance': {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Berluti: {
    from: 'footwear',
    to: 'designer',
    neutralBuild: true
  },
  Bresciani: {
    from: 'accessories',
    to: 'essentials',
    neutralBuild: false
  },
  Pantherella: {
    from: 'accessories',
    to: 'essentials',
    neutralBuild: false
  },
  'Corgi Socks': {
    from: 'accessories',
    to: 'essentials',
    neutralBuild: false
  },
  'Louis Vuitton': {
    from: 'accessories',
    to: 'designer',
    neutralBuild: true
  },
  Timberland: {
    from: 'footwear',
    to: 'heritage',
    neutralBuild: true
  },
  Nike: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Adidas: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Asics: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Puma: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Reebok: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Vans: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Converse: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Diadora: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Salomon: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  On: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  'Axel Arigato': {
    from: 'footwear',
    to: 'contemporary',
    neutralBuild: true
  },
  'Topo Designs': {
    from: 'accessories',
    to: 'technical',
    neutralBuild: true
  },
  Ariat: {
    from: 'footwear',
    to: 'country',
    neutralBuild: true
  },
  Ferragamo: {
    from: 'footwear',
    to: 'designer',
    neutralBuild: true
  },
  'Filling Pieces': {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  'Onitsuka Tiger': {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Tilley: {
    from: 'accessories',
    to: 'technical',
    neutralBuild: true
  },
  'Happy Socks': {
    from: 'accessories',
    to: 'essentials',
    neutralBuild: false
  },
  'DC Shoes': {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Coach: {
    from: 'accessories',
    to: 'contemporary',
    neutralBuild: true
  },
  FootJoy: {
    from: 'footwear',
    to: 'trad',
    neutralBuild: true
  },
  'Ebbets Field Flannels': {
    from: 'accessories',
    to: 'heritage',
    neutralBuild: true
  },
  'Simon Carter': {
    from: 'accessories',
    to: 'shirting',
    neutralBuild: true
  },
  Kelme: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Eytys: {
    from: 'footwear',
    to: 'contemporary',
    neutralBuild: true
  },
  And1: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  Jordan: {
    from: 'footwear',
    to: 'streetwear',
    neutralBuild: true
  },
  '361 Degrees': {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Xtep: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Erke: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Qiaodan: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  'Porsche Design': {
    from: 'accessories',
    to: 'contemporary',
    neutralBuild: true
  },
  Kavu: {
    from: 'accessories',
    to: 'technical',
    neutralBuild: true
  },
  Olympikus: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  },
  Topper: {
    from: 'footwear',
    to: 'technical',
    neutralBuild: true
  }
};

/**
 * Clothing brands whose best-known pieces (their signatures) were shoes, bags or other accessories, so their build
 * scores may have been judged on those. Until their clothing's build is assessed from evidence, the generator
 * publishes the neutral build score for them, as for MOVED brands.
 */
export const REVIEW_ON_CLOTHING = [
  'Le Chameau',
  'Prada',
  'Maison Margiela',
  'Dior',
  'Gucci',
  'Dubarry',
  'Valentino',
  'Yamatomichi',
  'Joshua Ellis',
  'Aigle',
  'Balenciaga',
  'Stormy Kromer',
  'Ciele Athletics',
  'Mihara Yasuhiro',
  'G/Fore',
  'Apolis',
  'Telfar',
  'Kiprun',
  'Held',
  'Patrick',
  'Kenneth Cole'
];

/** Brands removed in the second pass (29 November 2026) because they don't make clothing: backpacks, blankets, scarves. */
export const REMOVED_NON_CLOTHING = [
  'Faribault Woolen Mill',
  'Gregory',
  'Deuter',
  'McNutt of Donegal',
  'John Hanly',
  'Foxford Woollen Mills'
];
