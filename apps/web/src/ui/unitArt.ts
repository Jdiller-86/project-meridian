// Related units share the painted pose sheets. Preserve their identity in both map and portraits.
const aliases: Record<string, { sheet: string; tint: number; filter: string }> = {
  swordsman: { sheet: 'warrior', tint: 0xb8d0eb, filter: 'saturate(.65) hue-rotate(16deg)' },
  rifleman: { sheet: 'musketman', tint: 0xc1d8ab, filter: 'sepia(.42) hue-rotate(42deg)' },
  infantry: {
    sheet: 'musketman',
    tint: 0x9db5c6,
    filter: 'grayscale(.5) sepia(.25) hue-rotate(157deg)',
  },
  artillery: {
    sheet: 'cannon',
    tint: 0xb6c4d9,
    filter: 'grayscale(.65) sepia(.2) hue-rotate(155deg)',
  },
};
export const sheetFor = (id: string) => aliases[id]?.sheet ?? id;
export const unitTint = (id: string) => aliases[id]?.tint ?? 0xffffff;
export const portraitFilter = (id: string) => aliases[id]?.filter ?? '';
export const unitPortrait = (id: string) => '/assets/units/' + sheetFor(id) + '/frames/idle_ne.png';
