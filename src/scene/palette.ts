/** Paint and material colours. Green, red and amber stay out of here: they only ever mean table state. */
export const C = {
  blue: '#1f47a6',
  blueDeep: '#142f73',
  blueNight: '#0d1f4d',
  blueTint: '#dfe7fa',
  /** Wall paint. Brighter than the token, so that it reads as the token once it is lit. */
  paint: '#2c5cd2',
  paintDeep: '#1b3e98',
  white: '#f7f6f2',
  cream: '#ece5d8',
  cap: '#f1f0ec',
  slab: '#d8d6d0',
  oak: '#b98a5a',
  oakDark: '#94683f',
  oakPale: '#cfa577',
  steel: '#23262d',
  metal: '#b9bdc4',
  brass: '#c79a55',
  pavement: '#b9bac0',
  kerb: '#d5d5d3',
  sage: '#66735f',
  sageDark: '#4d5a4b',
  soil: '#3c312a',
  pot: '#e4e0d8',
  lamp: '#ffd9a0',
} as const;

export const STATE = { free: '#2fbf71', seated: '#ee4b4b', dirty: '#f5b52e' } as const;

export const SKIN = ['#f0c8a8', '#e3ae88', '#c98d64', '#a56b45', '#7a4a30', '#583422'] as const;
export const HAIR = ['#1d1917', '#2f221c', '#4b3324', '#6a4329', '#7f5a34', '#241d1b', '#3d2a20', '#7b7875'] as const;
export const TOPS = ['#e8dfcf', '#58779f', '#393d49', '#d3b1ad', '#a097bd', '#b2946f', '#f2f1ec', '#27407e', '#8fa9c9', '#77707a', '#c9cfd8', '#5a4a44'] as const;
export const BOTTOMS = ['#2b2e38', '#24345c', '#8d8271', '#4c5f80', '#4a3b33', '#5b5e66'] as const;
