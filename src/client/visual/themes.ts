import type { FloorId } from '../../shared/domain.ts';

export type ThemeId =
  | 'floor-1'
  | 'floor-2'
  | 'floor-3'
  | 'floor-4'
  | 'floor-5';

export type WashBlendMode = 'multiply' | 'source-over';

export interface FloorArchitecturePalette {
  readonly wallTop: string;
  readonly wallBottom: string;
  readonly wainscot: string;
  readonly trim: string;
  readonly wood: string;
  readonly woodDark: string;
  readonly brass: string;
  readonly brassHighlight: string;
  readonly floorLight: string;
  readonly floorDark: string;
  readonly rugPrimary: string;
  readonly rugAccent: string;
  readonly skyTop: string;
  readonly skyBottom: string;
  readonly glowColor: string;
  readonly vignette: string;
}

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
  readonly arch: FloorArchitecturePalette;
}

export const FLOOR_THEMES: Readonly<Record<FloorId, ThemePalette>> = {
  1: {
    id: 'floor-1',
    name: 'Basement',
    subtitle: 'Tea & Boiler Cellar',
    swatch: ['#D3DCEB', '#6B7EA8', '#D9A54C'],
    bg: '#DCE3F0',
    bgWarm: '#CFD8E8',
    surface: '#F4F7FC',
    surfaceAlt: '#C9D3E5',
    ink: '#1E273B',
    inkSoft: '#34415C',
    inkMuted: '#637191',
    ochre: '#E6C26E',
    tangerine: '#DE9086',
    gold: '#F5D276',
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
    arch: {
      wallTop: '#C5CFE3',
      wallBottom: '#B5C2DA',
      wainscot: '#98A8C4',
      trim: '#5E6E8E',
      wood: '#C88D63',
      woodDark: '#8F5B3C',
      brass: '#D8A348',
      brassHighlight: '#FCE7A2',
      floorLight: '#DFE5F0',
      floorDark: '#C2CCE0',
      rugPrimary: '#CE7E6A',
      rugAccent: '#EBC770',
      skyTop: '#7D92B6',
      skyBottom: '#BAC8DF',
      glowColor: '#F8D477',
      vignette: '#26324B',
    },
  },
  2: {
    id: 'floor-2',
    name: 'Lobby',
    subtitle: 'Botanical Conservatory',
    swatch: ['#E9F6F1', '#47B58F', '#D49E6A'],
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
    arch: {
      wallTop: '#E5F4EE',
      wallBottom: '#D3ECE2',
      wainscot: '#BFE2D5',
      trim: '#437365',
      wood: '#D29B67',
      woodDark: '#9A6B40',
      brass: '#E2B649',
      brassHighlight: '#FFF2BA',
      floorLight: '#F6FCF9',
      floorDark: '#CCE7DC',
      rugPrimary: '#E3977D',
      rugAccent: '#F3D278',
      skyTop: '#B5E2EE',
      skyBottom: '#ECFAF4',
      glowColor: '#FCE49A',
      vignette: '#244138',
    },
  },
  3: {
    id: 'floor-3',
    name: 'Trading Floor',
    subtitle: 'Exchange Pit & Ticker Hall',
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
    arch: {
      wallTop: '#E4EEFC',
      wallBottom: '#D2E2F7',
      wainscot: '#BBD0EE',
      trim: '#3D5584',
      wood: '#7E96BD',
      woodDark: '#4A628B',
      brass: '#DFB34C',
      brassHighlight: '#FBE8A4',
      floorLight: '#F4F9FF',
      floorDark: '#D2E2F7',
      rugPrimary: '#4C7CF0',
      rugAccent: '#62C8A5',
      skyTop: '#B4D3FA',
      skyBottom: '#EBF3FD',
      glowColor: '#7BE2BF',
      vignette: '#1F2F52',
    },
  },
  4: {
    id: 'floor-4',
    name: 'Sky Deck',
    subtitle: 'Golden-Hour Terrace',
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
    arch: {
      wallTop: '#F8DCD3',
      wallBottom: '#F2C9BE',
      wainscot: '#DEAC9D',
      trim: '#7D4E46',
      wood: '#C57D5E',
      woodDark: '#8A4F3A',
      brass: '#E2AE4B',
      brassHighlight: '#FFF0B4',
      floorLight: '#F4D9C7',
      floorDark: '#E1B9A2',
      rugPrimary: '#E38273',
      rugAccent: '#F6CB77',
      skyTop: '#DF9194',
      skyBottom: '#FCE4BC',
      glowColor: '#FFD374',
      vignette: '#4A2B2E',
    },
  },
  5: {
    id: 'floor-5',
    name: 'Penthouse',
    subtitle: 'Domed Trophy Observatory',
    swatch: ['#FBF5E4', '#D49A2A', '#C9575B'],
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
    arch: {
      wallTop: '#FAF1D9',
      wallBottom: '#F1E1BC',
      wainscot: '#E6D09E',
      trim: '#B78428',
      wood: '#C99B58',
      woodDark: '#8F6830',
      brass: '#DFAA34',
      brassHighlight: '#FFF5C4',
      floorLight: '#FFFBF0',
      floorDark: '#EDE0BC',
      rugPrimary: '#C8585B',
      rugAccent: '#EBC258',
      skyTop: '#C5E1F5',
      skyBottom: '#FCF0D0',
      glowColor: '#FAD774',
      vignette: '#46361A',
    },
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
