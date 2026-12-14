import sharp from 'sharp';
import { normaliseColor } from './manifest';

/**
 * App icons, rendered from the association's logo.
 *
 * Variants are what the manifest and `apple-touch-icon` ask for. A logo is
 * designed for a light page, so it sits on white; without a logo the icon is the
 * brand colour with a calendar glyph (no text, because the server image has no
 * fonts to draw initials with).
 */
export const ICON_VARIANTS = {
  /** `any` purpose: rounded tile on a transparent background. */
  '192': { size: 192, shape: 'rounded', logoShare: 0.68 },
  '512': { size: 512, shape: 'rounded', logoShare: 0.68 },
  /** Android crops to a circle or squircle: keep the mark inside the 80% safe zone. */
  'maskable-512': { size: 512, shape: 'full', logoShare: 0.5 },
  /** iOS rounds the corners itself and turns transparency black, so it is full-bleed. */
  'apple-180': { size: 180, shape: 'full', logoShare: 0.62 },
} as const;

export type IconVariant = keyof typeof ICON_VARIANTS;

export function isIconVariant(value: string): value is IconVariant {
  return Object.prototype.hasOwnProperty.call(ICON_VARIANTS, value);
}

function tileSvg(size: number, shape: 'rounded' | 'full', fill: string, glyph: boolean): Buffer {
  const radius = shape === 'rounded' ? size * 0.22 : 0;
  // A calendar: body, header bar, two binder rings and a 3x2 grid of dots.
  const unit = size / 100;
  const calendar = glyph
    ? `<g fill="#ffffff">
         <rect x="${26 * unit}" y="${32 * unit}" width="${48 * unit}" height="${42 * unit}" rx="${6 * unit}" opacity="0.95"/>
         <rect x="${26 * unit}" y="${32 * unit}" width="${48 * unit}" height="${12 * unit}" rx="${6 * unit}" fill="${fill}" opacity="0.28"/>
         <rect x="${35 * unit}" y="${25 * unit}" width="${5 * unit}" height="${13 * unit}" rx="${2.5 * unit}"/>
         <rect x="${60 * unit}" y="${25 * unit}" width="${5 * unit}" height="${13 * unit}" rx="${2.5 * unit}"/>
       </g>
       <g fill="${fill}">
         ${[0, 1, 2]
           .flatMap((col) =>
             [0, 1].map(
               (row) =>
                 `<circle cx="${(36 + col * 14) * unit}" cy="${(55 + row * 11) * unit}" r="${3.4 * unit}"/>`,
             ),
           )
           .join('')}
       </g>`
    : '';
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
       <rect width="${size}" height="${size}" rx="${radius}" fill="${fill}"/>${calendar}
     </svg>`,
  );
}

export interface RenderIconInput {
  variant: IconVariant;
  primaryColor: string;
  /** Raw bytes of the logo file (PNG, JPEG, WebP, GIF or SVG), when there is one. */
  logo: Buffer | null;
}

export async function renderIcon(input: RenderIconInput): Promise<Buffer> {
  const { size, shape, logoShare } = ICON_VARIANTS[input.variant];
  const brand = normaliseColor(input.primaryColor);

  if (input.logo) {
    try {
      const box = Math.round(size * logoShare);
      const mark = await sharp(input.logo, { density: 300 })
        .resize({ width: box, height: box, fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer();
      return await sharp(tileSvg(size, shape, '#ffffff', false))
        .composite([{ input: mark, gravity: 'centre' }])
        .png()
        .toBuffer();
    } catch {
      // A logo sharp cannot decode must not take the install prompt down with it.
    }
  }
  return sharp(tileSvg(size, shape, brand, true))
    .png()
    .toBuffer();
}
