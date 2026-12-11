import type { FloorId } from '../../shared/domain.ts';

export type ThemeId =
  | 'floor-1'
  | 'floor-2'
  | 'floor-3'
  | 'floor-4'
  | 'floor-5';

export type WashBlendMode = 'multiply' | 'source-over';

export interface ThemePalette {
  readonly id: ThemeId;
  readonly name: string;
  readonly subtitle: string;
  readonly swatch: readonly [string, string, string];
  readonly bg: string;
  readonly bgWarm: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly ink: string;
  readonly inkSoft: string;
  readonly inkMuted: string;
  readonly ochre: string;
  readonly tangerine: string;
  readonly gold: string;
  readonly taupe: string;
  readonly wing: string;
  readonly belly: string;
  readonly cobalt: string;
  readonly plum: string;
  readonly verdigris: string;
  readonly vermilion: string;
  readonly blockFill: string;
  readonly washBlend: WashBlendMode;
  readonly isDark: boolean;
}

export const FLOOR_THEMES: Readonly<Record<FloorId, ThemePalette>> = {
  1: {
    id: 'floor-1',
    name: 'Basement',
    subtitle: 'Overcast Slate',
    swatch: ['#E4EAF4', '#6B7EA8', '#98A8C9'],
    bg: '#E4EAF4',
    bgWarm: '#D8E0EE',
    surface: '#F4F7FC',
    surfaceAlt: '#D2DCEB',
    ink: '#1E273B',
    inkSoft: '#34415C',
    inkMuted: '#637191',
    ochre: '#E6C26E',
    tangerine: '#DE9086',
    gold: '#F2D27A',
    taupe: '#93A2BE',
    wing: '#CED8EB',
    belly: '#FFFFFF',
    cobalt: '#6B7EA8',
    plum: '#9385C7',
    verdigris: '#63AE9A',
    vermilion: '#DC7A86',
    blockFill: '#CBD6EA',
    washBlend: 'multiply',
    isDark: false,
  },
  2: {
    id: 'floor-2',
    name: 'Lobby',
    subtitle: 'Mint Morning',
    swatch: ['#E9F6F1', '#47B58F', '#86D4B8'],
    bg: '#E9F6F1',
    bgWarm: '#DCF0E8',
    surface: '#F7FCFA',
    surfaceAlt: '#D2EBE1',
    ink: '#1D302B',
    inkSoft: '#324E46',
    inkMuted: '#5D8075',
    ochre: '#EFCB6D',
    tangerine: '#EC9787',
    gold: '#F5D97E',
    taupe: '#95B7AC',
    wing: '#CDE9DF',
    belly: '#FFFFFF',
    cobalt: '#47B58F',
    plum: '#8F8BD9',
    verdigris: '#47B58F',
    vermilion: '#E57F88',
    blockFill: '#CCEADB',
    washBlend: 'multiply',
    isDark: false,
  },
  3: {
    id: 'floor-3',
    name: 'Trading Floor',
    subtitle: 'Glacier Blue',
    swatch: ['#ECF3FC', '#4C7CF0', '#62C8A5'],
    bg: '#ECF3FC',
    bgWarm: '#E1ECFA',
    surface: '#F8FBFF',
    surfaceAlt: '#DCE8F7',
    ink: '#1F2B46',
    inkSoft: '#354566',
    inkMuted: '#63759B',
    ochre: '#F3CF72',
    tangerine: '#F29A8B',
    gold: '#F5D87F',
    taupe: '#9FB3D6',
    wing: '#D8E6F7',
    belly: '#FFFFFF',
    cobalt: '#4C7CF0',
    plum: '#A98EF0',
    verdigris: '#62C8A5',
    vermilion: '#EE7E89',
    blockFill: '#D4E4FC',
    washBlend: 'multiply',
    isDark: false,
  },
  4: {
    id: 'floor-4',
    name: 'Sky Deck',
    subtitle: 'Peach Sunset',
    swatch: ['#FDF0EC', '#E88677', '#F5C47C'],
    bg: '#FDF0EC',
    bgWarm: '#F8E3DC',
    surface: '#FFF9F7',
    surfaceAlt: '#F3D9D1',
    ink: '#352427',
    inkSoft: '#573B3E',
    inkMuted: '#8C6B6E',
    ochre: '#F2C56D',
    tangerine: '#E88677',
    gold: '#F7D37E',
    taupe: '#C8A3A0',
    wing: '#F2D6CE',
    belly: '#FFFFFF',
    cobalt: '#E88677',
    plum: '#B484C9',
    verdigris: '#5FB89C',
    vermilion: '#E26D7B',
    blockFill: '#F7D9D0',
    washBlend: 'multiply',
    isDark: false,
  },
  5: {
    id: 'floor-5',
    name: 'Penthouse',
    subtitle: 'Sunlit Cream-Gold',
    swatch: ['#FBF5E4', '#D49A2A', '#F4D47A'],
    bg: '#FBF5E4',
    bgWarm: '#F5E9CC',
    surface: '#FFFCF4',
    surfaceAlt: '#EFE1BE',
    ink: '#302719',
    inkSoft: '#514229',
    inkMuted: '#857352',
    ochre: '#E6B449',
    tangerine: '#EA967A',
    gold: '#F5D26B',
    taupe: '#C4B18B',
    wing: '#EFE1BD',
    belly: '#FFFFFF',
    cobalt: '#D49A2A',
    plum: '#A985D4',
    verdigris: '#5BB696',
    vermilion: '#E27A7D',
    blockFill: '#F5E4B8',
    washBlend: 'multiply',
    isDark: false,
  },
} as const;

export function getFloorTheme(floorId: FloorId): ThemePalette {
  return FLOOR_THEMES[floorId];
}

function parseHexRgb(
  hex: string,
): { readonly r: number; readonly g: number; readonly b: number } | null {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length === 3) {
    const r = Number.parseInt(`${clean[0]}${clean[0]}`, 16);
    const g = Number.parseInt(`${clean[1]}${clean[1]}`, 16);
    const b = Number.parseInt(`${clean[2]}${clean[2]}`, 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  return null;
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number | null {
  const rgb = parseHexRgb(hex);
  if (rgb === null) {
    return null;
  }
  return (
    0.2126 * srgbToLinear(rgb.r) +
    0.7152 * srgbToLinear(rgb.g) +
    0.0722 * srgbToLinear(rgb.b)
  );
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function contrastInkFor(bgHex: string, theme: ThemePalette): string {
  const bgLum = relativeLuminance(bgHex);
  const darkInk = theme.isDark ? theme.bg : theme.ink;
  const lightInk = theme.isDark ? theme.ink : theme.surface;
  if (bgLum === null) {
    return darkInk;
  }
  const darkLum = relativeLuminance(darkInk) ?? 0.02;
  const lightLum = relativeLuminance(lightInk) ?? 0.96;
  return contrastRatio(bgLum, darkLum) >= contrastRatio(bgLum, lightLum)
    ? darkInk
    : lightInk;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const rgb = parseHexRgb(hex);
  if (rgb !== null) {
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${clamped})`;
  }
  return hex;
}

export function applyThemeCssVars(
  theme: ThemePalette,
  target?: HTMLElement,
): void {
  const element =
    target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (element === null) {
    return;
  }
  element.dataset['theme'] = theme.id;
}
