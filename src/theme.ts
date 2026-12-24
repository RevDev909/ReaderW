/**
 * Material 3 palettes — values copied from LNReader Android
 * src/theme/md3/*.ts (MIT), ids 100-109 in Android list order.
 * See understanding/platform/theme.md.
 */
export interface Md3Theme {
  isDark: boolean;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  background: string;
  onBackground: string;
  surface: string;
  onSurface: string;
  surfaceVariant: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  error: string;
}

export interface Palette {
  id: number;
  name: string;
  light: Md3Theme;
  dark: Md3Theme;
}

export const PALETTES: Palette[] = [
  {
    "id": 100,
    "name": "Default",
    "light": {
      "isDark": false,
      "primary": "rgb(0, 87, 206)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(218, 226, 255)",
      "onPrimaryContainer": "rgb(0, 25, 70)",
      "secondaryContainer": "rgb(220, 226, 249)",
      "onSecondaryContainer": "rgb(21, 27, 44)",
      "background": "rgb(254, 251, 255)",
      "onBackground": "rgb(27, 27, 31)",
      "surface": "rgb(254, 251, 255)",
      "onSurface": "rgb(27, 27, 31)",
      "surfaceVariant": "rgb(225, 226, 236)",
      "onSurfaceVariant": "rgb(68, 70, 79)",
      "outline": "rgb(117, 119, 128)",
      "outlineVariant": "rgb(197, 198, 208)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(177, 197, 255)",
      "onPrimary": "rgb(0, 44, 112)",
      "primaryContainer": "rgb(0, 65, 158)",
      "onPrimaryContainer": "rgb(218, 226, 255)",
      "secondaryContainer": "rgb(64, 70, 89)",
      "onSecondaryContainer": "rgb(220, 226, 249)",
      "background": "rgb(27, 27, 31)",
      "onBackground": "rgb(228, 226, 230)",
      "surface": "rgb(27, 27, 31)",
      "onSurface": "rgb(228, 226, 230)",
      "surfaceVariant": "rgb(68, 70, 79)",
      "onSurfaceVariant": "rgb(197, 198, 208)",
      "outline": "rgb(143, 144, 153)",
      "outlineVariant": "rgb(68, 70, 79)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 101,
    "name": "Daybreak Bloom / Midnight Dusk",
    "light": {
      "isDark": false,
      "primary": "rgb(240, 36, 117)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(255, 217, 225)",
      "onPrimaryContainer": "rgb(63, 0, 23)",
      "secondaryContainer": "rgb(255, 217, 225)",
      "onSecondaryContainer": "rgb(63, 0, 23)",
      "background": "rgb(255, 251, 255)",
      "onBackground": "rgb(28, 27, 31)",
      "surface": "rgb(254, 251, 255)",
      "onSurface": "rgb(28, 27, 31)",
      "surfaceVariant": "rgb(243, 221, 224)",
      "onSurfaceVariant": "rgb(82, 67, 70)",
      "outline": "rgb(132, 115, 117)",
      "outlineVariant": "rgb(214, 194, 196)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(240, 36, 117)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(189, 28, 92)",
      "onPrimaryContainer": "rgb(255, 255, 255)",
      "secondaryContainer": "rgb(240, 36, 117)",
      "onSecondaryContainer": "rgb(255, 255, 255)",
      "background": "rgb(22, 21, 29)",
      "onBackground": "rgb(229, 225, 229)",
      "surface": "rgb(22, 21, 29)",
      "onSurface": "rgb(229, 225, 229)",
      "surfaceVariant": "rgb(82, 67, 70)",
      "onSurfaceVariant": "rgb(214, 193, 196)",
      "outline": "rgb(158, 140, 143)",
      "outlineVariant": "rgb(82, 67, 70)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 102,
    "name": "Teal / Turquoise",
    "light": {
      "isDark": false,
      "primary": "rgb(0, 106, 106)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(111, 247, 246)",
      "onPrimaryContainer": "rgb(0, 32, 32)",
      "secondaryContainer": "rgb(204, 232, 231)",
      "onSecondaryContainer": "rgb(5, 31, 31)",
      "background": "rgb(250, 253, 252)",
      "onBackground": "rgb(25, 28, 28)",
      "surface": "rgb(250, 253, 252)",
      "onSurface": "rgb(25, 28, 28)",
      "surfaceVariant": "rgb(218, 229, 228)",
      "onSurfaceVariant": "rgb(63, 73, 72)",
      "outline": "rgb(111, 121, 121)",
      "outlineVariant": "rgb(190, 201, 200)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(76, 218, 218)",
      "onPrimary": "rgb(0, 55, 55)",
      "primaryContainer": "rgb(0, 79, 79)",
      "onPrimaryContainer": "rgb(111, 247, 246)",
      "secondaryContainer": "rgb(50, 75, 75)",
      "onSecondaryContainer": "rgb(204, 232, 231)",
      "background": "rgb(25, 28, 28)",
      "onBackground": "rgb(224, 227, 226)",
      "surface": "rgb(25, 28, 28)",
      "onSurface": "rgb(224, 227, 226)",
      "surfaceVariant": "rgb(63, 73, 72)",
      "onSurfaceVariant": "rgb(190, 201, 200)",
      "outline": "rgb(136, 147, 146)",
      "outlineVariant": "rgb(63, 73, 72)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 103,
    "name": "Yotsuba",
    "light": {
      "isDark": false,
      "primary": "rgb(174, 50, 0)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(255, 219, 208)",
      "onPrimaryContainer": "rgb(58, 11, 0)",
      "secondaryContainer": "rgb(255, 219, 208)",
      "onSecondaryContainer": "rgb(44, 22, 14)",
      "background": "rgb(255, 251, 255)",
      "onBackground": "rgb(32, 26, 24)",
      "surface": "rgb(255, 251, 255)",
      "onSurface": "rgb(32, 26, 24)",
      "surfaceVariant": "rgb(245, 222, 215)",
      "onSurfaceVariant": "rgb(83, 67, 63)",
      "outline": "rgb(133, 115, 110)",
      "outlineVariant": "rgb(216, 194, 188)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(255, 181, 158)",
      "onPrimary": "rgb(94, 23, 0)",
      "primaryContainer": "rgb(133, 36, 0)",
      "onPrimaryContainer": "rgb(255, 219, 208)",
      "secondaryContainer": "rgb(93, 64, 55)",
      "onSecondaryContainer": "rgb(255, 219, 208)",
      "background": "rgb(32, 26, 24)",
      "onBackground": "rgb(237, 224, 220)",
      "surface": "rgb(32, 26, 24)",
      "onSurface": "rgb(237, 224, 220)",
      "surfaceVariant": "rgb(83, 67, 63)",
      "onSurfaceVariant": "rgb(216, 194, 188)",
      "outline": "rgb(160, 140, 135)",
      "outlineVariant": "rgb(83, 67, 63)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 104,
    "name": "Lavender",
    "light": {
      "isDark": false,
      "primary": "rgb(121, 68, 173)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(240, 219, 255)",
      "onPrimaryContainer": "rgb(44, 0, 81)",
      "secondaryContainer": "rgb(237, 221, 246)",
      "onSecondaryContainer": "rgb(33, 24, 41)",
      "background": "#EDE2FF",
      "onBackground": "#111129",
      "surface": "#EDE2FF",
      "onSurface": "#111129",
      "surfaceVariant": "rgb(233, 223, 235)",
      "onSurfaceVariant": "rgb(74, 69, 78)",
      "outline": "rgb(124, 117, 126)",
      "outlineVariant": "rgb(204, 196, 206)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(221, 184, 255)",
      "onPrimary": "rgb(72, 8, 123)",
      "primaryContainer": "rgb(96, 42, 147)",
      "onPrimaryContainer": "rgb(240, 219, 255)",
      "secondaryContainer": "rgb(77, 67, 86)",
      "onSecondaryContainer": "rgb(237, 221, 246)",
      "background": "#111129",
      "onBackground": "rgb(231, 225, 229)",
      "surface": "#111129",
      "onSurface": "rgb(231, 225, 229)",
      "surfaceVariant": "rgb(74, 69, 78)",
      "onSurfaceVariant": "rgb(204, 196, 206)",
      "outline": "rgb(150, 142, 152)",
      "outlineVariant": "rgb(74, 69, 78)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 105,
    "name": "Strawberry Daiquiri",
    "light": {
      "isDark": false,
      "primary": "rgb(182, 30, 64)",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(255, 218, 219)",
      "onPrimaryContainer": "rgb(64, 0, 14)",
      "secondaryContainer": "rgb(255, 218, 219)",
      "onSecondaryContainer": "rgb(44, 21, 23)",
      "background": "rgb(255, 251, 255)",
      "onBackground": "rgb(32, 26, 26)",
      "surface": "rgb(255, 251, 255)",
      "onSurface": "rgb(32, 26, 26)",
      "surfaceVariant": "rgb(244, 221, 222)",
      "onSurfaceVariant": "rgb(82, 67, 68)",
      "outline": "rgb(133, 115, 115)",
      "outlineVariant": "rgb(215, 193, 194)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(255, 178, 184)",
      "onPrimary": "rgb(103, 0, 29)",
      "primaryContainer": "rgb(145, 0, 44)",
      "onPrimaryContainer": "rgb(255, 218, 219)",
      "secondaryContainer": "rgb(92, 63, 65)",
      "onSecondaryContainer": "rgb(255, 218, 219)",
      "background": "rgb(32, 26, 26)",
      "onBackground": "rgb(236, 224, 223)",
      "surface": "rgb(32, 26, 26)",
      "onSurface": "rgb(236, 224, 223)",
      "surfaceVariant": "rgb(82, 67, 68)",
      "onSurfaceVariant": "rgb(215, 193, 194)",
      "outline": "rgb(159, 140, 141)",
      "outlineVariant": "rgb(82, 67, 68)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 106,
    "name": "Tako",
    "light": {
      "isDark": false,
      "primary": "#66577E",
      "onPrimary": "rgb(255, 255, 255)",
      "primaryContainer": "rgb(236, 220, 255)",
      "onPrimaryContainer": "rgb(39, 0, 87)",
      "secondaryContainer": "rgb(234, 222, 247)",
      "onSecondaryContainer": "rgb(31, 24, 42)",
      "background": "#F7F5FF",
      "onBackground": "#21212E",
      "surface": "#F7F5FF",
      "onSurface": "#21212E",
      "surfaceVariant": "rgb(232, 224, 235)",
      "onSurfaceVariant": "rgb(73, 69, 78)",
      "outline": "rgb(122, 117, 127)",
      "outlineVariant": "rgb(203, 196, 207)",
      "error": "rgb(186, 26, 26)"
    },
    "dark": {
      "isDark": true,
      "primary": "#F3B375",
      "onPrimary": "rgb(61, 28, 111)",
      "primaryContainer": "rgb(85, 53, 135)",
      "onPrimaryContainer": "rgb(236, 220, 255)",
      "secondaryContainer": "rgb(75, 67, 87)",
      "onSecondaryContainer": "rgb(234, 222, 247)",
      "background": "#21212E",
      "onBackground": "rgb(230, 225, 230)",
      "surface": "#21212E",
      "onSurface": "rgb(230, 225, 230)",
      "surfaceVariant": "rgb(73, 69, 78)",
      "onSurfaceVariant": "rgb(203, 196, 207)",
      "outline": "rgb(149, 142, 153)",
      "outlineVariant": "rgb(73, 69, 78)",
      "error": "rgb(255, 180, 171)"
    }
  },
  {
    "id": 107,
    "name": "Catppuccin",
    "light": {
      "isDark": false,
      "primary": "rgb(136, 57, 239)",
      "onPrimary": "rgb(220, 224, 232)",
      "primaryContainer": "rgb(136, 57, 239)",
      "onPrimaryContainer": "rgb(220, 224, 232)",
      "secondaryContainer": "rgb(205, 208, 218)",
      "onSecondaryContainer": "rgb(136, 57, 239)",
      "background": "rgb(230, 233, 239)",
      "onBackground": "rgb(76, 79, 105)",
      "surface": "rgb(230, 233, 239)",
      "onSurface": "rgb(76, 79, 105)",
      "surfaceVariant": "rgb(239, 241, 245)",
      "onSurfaceVariant": "rgb(76, 79, 105)",
      "outline": "rgba(174, 165, 187, 1)",
      "outlineVariant": "rgb(172, 176, 190)",
      "error": "rgb(210, 15, 57)"
    },
    "dark": {
      "isDark": true,
      "primary": "rgb(203, 166, 247)",
      "onPrimary": "rgb(17, 17, 27)",
      "primaryContainer": "rgb(203, 166, 247)",
      "onPrimaryContainer": "rgb(17, 17, 27)",
      "secondaryContainer": "rgb(49, 50, 68)",
      "onSecondaryContainer": "rgb(203, 166, 247)",
      "background": "rgb(24, 24, 37)",
      "onBackground": "rgb(205, 214, 244)",
      "surface": "rgb(24, 24, 37)",
      "onSurface": "rgb(205, 214, 244)",
      "surfaceVariant": "rgb(30, 30, 46)",
      "onSurfaceVariant": "rgb(205, 214, 244)",
      "outline": "rgba(146, 137, 157, 1)",
      "outlineVariant": "rgb(88, 91, 112)",
      "error": "rgb(243, 139, 168)"
    }
  },
  {
    "id": 108,
    "name": "Yin & Yang",
    "light": {
      "isDark": false,
      "primary": "#000000",
      "onPrimary": "#FFFFFF",
      "primaryContainer": "#000000",
      "onPrimaryContainer": "#FFFFFF",
      "secondaryContainer": "#DDDDDD",
      "onSecondaryContainer": "#0C0C0C",
      "background": "#FDFDFD",
      "onBackground": "#222222",
      "surface": "#FDFDFD",
      "onSurface": "#222222",
      "surfaceVariant": "#E8E8E8",
      "onSurfaceVariant": "#515151",
      "outline": "#838383",
      "outlineVariant": "#CFCFCF",
      "error": "#BA1A1A"
    },
    "dark": {
      "isDark": true,
      "primary": "#FFFFFF",
      "onPrimary": "#5A5A5A",
      "primaryContainer": "#FFFFFF",
      "onPrimaryContainer": "#000000",
      "secondaryContainer": "#717171",
      "onSecondaryContainer": "#E4E4E4",
      "background": "#1E1E1E",
      "onBackground": "#E6E6E6",
      "surface": "#1E1E1E",
      "onSurface": "#E6E6E6",
      "surfaceVariant": "#313131",
      "onSurfaceVariant": "#D1D1D1",
      "outline": "#999999",
      "outlineVariant": "#2A2A2A",
      "error": "#FFB4AB"
    }
  },
  {
    "id": 109,
    "name": "E-paper",
    "light": {
      "isDark": false,
      "primary": "#000000",
      "onPrimary": "#FFFFFF",
      "primaryContainer": "#E0E0E0",
      "onPrimaryContainer": "#000000",
      "secondaryContainer": "#E8E8E8",
      "onSecondaryContainer": "#111111",
      "background": "#FFFFFF",
      "onBackground": "#000000",
      "surface": "#FFFFFF",
      "onSurface": "#000000",
      "surfaceVariant": "#F0F0F0",
      "onSurfaceVariant": "#303030",
      "outline": "#606060",
      "outlineVariant": "#B0B0B0",
      "error": "#303030"
    },
    "dark": {
      "isDark": true,
      "primary": "#FFFFFF",
      "onPrimary": "#000000",
      "primaryContainer": "#404040",
      "onPrimaryContainer": "#FFFFFF",
      "secondaryContainer": "#303030",
      "onSecondaryContainer": "#FFFFFF",
      "background": "#000000",
      "onBackground": "#FFFFFF",
      "surface": "#000000",
      "onSurface": "#FFFFFF",
      "surfaceVariant": "#202020",
      "onSurfaceVariant": "#D0D0D0",
      "outline": "#A0A0A0",
      "outlineVariant": "#505050",
      "error": "#D0D0D0"
    }
  }
];

export const defaultLight = PALETTES[0].light;
export const defaultDark = PALETTES[0].dark;

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mix(rgb: [number, number, number], target: number, amount: number): string {
  const [r, g, b] = rgb.map(c => Math.round(c + (target - c) * amount));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Custom accent seed -> MD3-ish palette (Android CUSTOM_ACCENT_COLOR). */
export function themeFromAccent(seed: string, dark: boolean): Md3Theme | null {
  const rgb = hexToRgb(seed);
  if (!rgb) return null;
  if (dark) {
    return {
      isDark: true,
      primary: mix(rgb, 255, 0.55),
      onPrimary: mix(rgb, 0, 0.75),
      primaryContainer: mix(rgb, 0, 0.45),
      onPrimaryContainer: mix(rgb, 255, 0.85),
      secondaryContainer: mix(rgb, 0, 0.65),
      onSecondaryContainer: mix(rgb, 255, 0.8),
      background: 'rgb(20, 18, 24)',
      onBackground: 'rgb(230, 225, 235)',
      surface: 'rgb(20, 18, 24)',
      onSurface: 'rgb(230, 225, 235)',
      surfaceVariant: 'rgb(73, 69, 79)',
      onSurfaceVariant: 'rgb(202, 196, 208)',
      outline: 'rgb(147, 143, 153)',
      outlineVariant: 'rgb(73, 69, 79)',
      error: 'rgb(255, 180, 171)',
    };
  }
  return {
    isDark: false,
    primary: mix(rgb, 0, 0.1),
    onPrimary: 'rgb(255, 255, 255)',
    primaryContainer: mix(rgb, 255, 0.82),
    onPrimaryContainer: mix(rgb, 0, 0.7),
    secondaryContainer: mix(rgb, 255, 0.75),
    onSecondaryContainer: mix(rgb, 0, 0.65),
    background: 'rgb(254, 251, 255)',
    onBackground: 'rgb(29, 27, 32)',
    surface: 'rgb(254, 251, 255)',
    onSurface: 'rgb(29, 27, 32)',
    surfaceVariant: 'rgb(231, 224, 236)',
    onSurfaceVariant: 'rgb(73, 69, 79)',
    outline: 'rgb(121, 116, 126)',
    outlineVariant: 'rgb(202, 196, 208)',
    error: 'rgb(186, 26, 26)',
  };
}

/**
 * Unslop color pass: every theme keeps its name and accent, but the
 * surfaces quiet down to a tinted neutral ramp so the chrome stops
 * competing with the covers (the moment). Text roles are desaturated
 * and contrast-checked; the accent is nudged only until it is legible.
 */
type Rgb = [number, number, number];

function parseColor(color: string): Rgb | null {
  const hex = hexToRgb(color);
  if (hex) return hex;
  const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(color);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

const toCss = ([r, g, b]: Rgb) =>
  `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

function luminance([r, g, b]: Rgb): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Desaturate toward the color's own grey, keeping `keep` of the hue. */
function quiet(color: string, keep: number): Rgb {
  const rgb = parseColor(color) ?? [128, 128, 128];
  const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return rgb.map(c => grey + (c - grey) * keep) as Rgb;
}

/** Move a color toward black/white until it reaches the contrast. */
function ensureContrast(color: Rgb, against: Rgb, target: number): Rgb {
  let out = color;
  const toward = luminance(against) > 0.35 ? 0 : 255;
  for (let i = 0; i < 24 && contrast(out, against) < target; i++) {
    out = out.map(c => c + (toward - c) * 0.12) as Rgb;
  }
  return out;
}

export function quietTheme(theme: Md3Theme): Md3Theme {
  const dark = theme.isDark;
  // Surfaces: mostly neutral, a whisper of the theme's tint. Dark
  // surfaces also settle into a narrow lightness band so depth comes
  // from steps, not from one theme being much brighter than another.
  const settle = (color: string, keep: number, lift: number): Rgb => {
    let rgb = quiet(color, keep);
    const target = dark ? 26 + lift : 250 - lift;
    const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    const shift = (target - grey) * 0.55;
    rgb = rgb.map(c => Math.max(0, Math.min(255, c + shift))) as Rgb;
    return rgb;
  };
  const background = settle(theme.background, 0.3, 0);
  const surface = settle(theme.surface, 0.3, 6);
  const surfaceVariant = settle(theme.surfaceVariant, 0.35, dark ? 22 : 18);
  const onSurface = ensureContrast(quiet(theme.onSurface, 0.35), background, 7);
  const onSurfaceVariant = ensureContrast(
    quiet(theme.onSurfaceVariant, 0.4),
    surface,
    4.5,
  );
  const primary = ensureContrast(parseColor(theme.primary) ?? [0, 87, 206], background, 3.2);
  const onPrimary =
    contrast([255, 255, 255], primary) >= contrast([10, 10, 10], primary)
      ? ([255, 255, 255] as Rgb)
      : ([10, 10, 10] as Rgb);
  return {
    ...theme,
    primary: toCss(primary),
    onPrimary: toCss(onPrimary),
    primaryContainer: toCss(quiet(theme.primaryContainer, 0.55)),
    onPrimaryContainer: toCss(
      ensureContrast(quiet(theme.onPrimaryContainer, 0.5), quiet(theme.primaryContainer, 0.55), 4.5),
    ),
    secondaryContainer: toCss(quiet(theme.secondaryContainer, 0.45)),
    onSecondaryContainer: toCss(quiet(theme.onSecondaryContainer, 0.4)),
    background: toCss(background),
    onBackground: toCss(onSurface),
    surface: toCss(surface),
    onSurface: toCss(onSurface),
    surfaceVariant: toCss(surfaceVariant),
    onSurfaceVariant: toCss(onSurfaceVariant),
    outline: toCss(quiet(theme.outline, 0.35)),
    outlineVariant: toCss(quiet(theme.outlineVariant, 0.3)),
  };
}

export function applyTheme(rawTheme: Md3Theme, amoled = false): void {
  const theme = quietTheme(rawTheme);
  const root = document.documentElement;
  const vars: Record<string, string> = {
    '--primary': theme.primary,
    '--on-primary': theme.onPrimary,
    '--primary-container': theme.primaryContainer,
    '--on-primary-container': theme.onPrimaryContainer,
    '--secondary-container': theme.secondaryContainer,
    '--on-secondary-container': theme.onSecondaryContainer,
    '--background': amoled && theme.isDark ? '#000000' : theme.background,
    '--on-background': theme.onBackground,
    '--surface': amoled && theme.isDark ? '#000000' : theme.surface,
    '--on-surface': theme.onSurface,
    '--surface-variant': theme.surfaceVariant,
    '--on-surface-variant': theme.onSurfaceVariant,
    '--outline': theme.outline,
    '--outline-variant': theme.outlineVariant,
    '--error': theme.error,
  };
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  root.dataset.theme = theme.isDark ? 'dark' : 'light';
}

/** Unique extra palettes (Windows additions beyond Android's 10). */
function makeTheme(
  primaryHex: string,
  backgroundHex: string,
  surfaceHex: string,
  onSurfaceHex: string,
  dark: boolean,
): Md3Theme {
  const primary = hexToRgb(primaryHex)!;
  const bg = hexToRgb(backgroundHex)!;
  const on = hexToRgb(onSurfaceHex)!;
  return {
    isDark: dark,
    primary: primaryHex,
    onPrimary: dark ? mix(primary, 0, 0.72) : 'rgb(255, 255, 255)',
    primaryContainer: mix(primary, dark ? 0 : 255, dark ? 0.55 : 0.8),
    onPrimaryContainer: mix(primary, dark ? 255 : 0, dark ? 0.82 : 0.68),
    secondaryContainer: mix(bg, dark ? 255 : 0, 0.16),
    onSecondaryContainer: onSurfaceHex,
    background: backgroundHex,
    onBackground: onSurfaceHex,
    surface: surfaceHex,
    onSurface: onSurfaceHex,
    surfaceVariant: mix(bg, dark ? 255 : 0, 0.14),
    onSurfaceVariant: mix(on, dark ? 0 : 255, 0.32),
    outline: mix(on, dark ? 0 : 255, 0.45),
    outlineVariant: mix(bg, dark ? 255 : 0, 0.2),
    error: dark ? 'rgb(255, 180, 171)' : 'rgb(186, 26, 26)',
  };
}

const UNIQUE_THEMES: [string, string, string, string, string, string, string][] = [
  // name, darkPrimary, darkBg, darkSurface, darkOn, lightPrimary, lightBg
  ['Dracula', '#bd93f9', '#282a36', '#2f3242', '#f8f8f2', '#7c4dff', '#f6f2ff'],
  ['Nord', '#88c0d0', '#2e3440', '#3b4252', '#eceff4', '#5e81ac', '#eceff4'],
  ['Gruvbox', '#fabd2f', '#282828', '#3c3836', '#ebdbb2', '#b57614', '#fbf1c7'],
  ['Tokyo Night', '#7aa2f7', '#1a1b26', '#24283b', '#c0caf5', '#34548a', '#e1e2e7'],
  ['Rosé Pine', '#ebbcba', '#191724', '#1f1d2e', '#e0def4', '#b4637a', '#faf4ed'],
  ['Solarized', '#2aa198', '#002b36', '#073642', '#93a1a1', '#268bd2', '#fdf6e3'],
  ['Monokai', '#a6e22e', '#272822', '#3e3d32', '#f8f8f2', '#5f8700', '#f5f5f0'],
  ['One Dark', '#61afef', '#282c34', '#31363f', '#abb2bf', '#4078f2', '#fafafa'],
  ['Everforest', '#a7c080', '#2d353b', '#343f44', '#d3c6aa', '#5c7a3a', '#fdf6e3'],
  ['Kanagawa', '#7e9cd8', '#1f1f28', '#2a2a37', '#dcd7ba', '#4d699b', '#f2ecbc'],
  ['Synthwave', '#ff7edb', '#262335', '#2f2a44', '#f4eaff', '#c2188b', '#fdf0fa'],
  ['Ocean Depths', '#4fd1c5', '#0b1d26', '#12303e', '#d7f3f0', '#0e7c86', '#e6f7f7'],
  ['Ember', '#ff8a5c', '#211512', '#2e1e19', '#ffe8dd', '#c1440e', '#fff3ec'],
  ['Forest', '#7fb069', '#14201a', '#1c2b21', '#e2f0e4', '#386641', '#f0f7ee'],
];

PALETTES.push(
  ...UNIQUE_THEMES.map(([name, dp, dbg, dsurf, don, lp, lbg], i) => ({
    id: 200 + i,
    name,
    dark: makeTheme(dp, dbg, dsurf, don, true),
    light: makeTheme(
      lp,
      lbg,
      '#ffffff',
      '#1c1b1f',
      false,
    ),
  })),
);

/** User-created custom theme (Settings → Appearance → theme builder). */
export interface CustomTheme {
  id: number;
  name: string;
  isDark: boolean;
  colors: {
    primary: string;
    background: string;
    surface: string;
    onSurface: string;
    secondaryContainer: string;
    error: string;
  };
}

export function themeFromCustom(custom: CustomTheme): Md3Theme {
  const base = makeTheme(
    custom.colors.primary,
    custom.colors.background,
    custom.colors.surface,
    custom.colors.onSurface,
    custom.isDark,
  );
  return {
    ...base,
    secondaryContainer: custom.colors.secondaryContainer,
    error: custom.colors.error,
  };
}
