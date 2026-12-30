/*
 * Build the NeoX Code Studio app icon from build/icon.svg.
 *
 * Outputs:
 *   build/icon.png      512px master (README / GitHub / store)
 *   build/icon-256.png  256px portable PNG
 *   build/icon.ico      multi-resolution Windows icon (16-256px)
 */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const pngToIcoModule = require('png-to-ico');

const pngToIco = pngToIcoModule.default || pngToIcoModule;
const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const SVG_PATH = path.join(BUILD, 'icon.svg');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

async function main() {
  const svg = fs.readFileSync(SVG_PATH);
  if (!svg.toString('utf8').includes('<svg')) {
    throw new Error('build/icon.svg is not a valid SVG document');
  }

  await sharp(svg).resize(512, 512).png({ compressionLevel: 9 }).toFile(path.join(BUILD, 'icon.png'));
  await sharp(svg).resize(256, 256).png({ compressionLevel: 9 }).toFile(path.join(BUILD, 'icon-256.png'));

  const pngs = [];
  for (const size of ICO_SIZES) {
    pngs.push(await sharp(svg).resize(size, size).png({ compressionLevel: 9 }).toBuffer());
  }
  fs.writeFileSync(path.join(BUILD, 'icon.ico'), await pngToIco(pngs));

  console.log(`icon.svg -> icon.png (512px), icon-256.png (256px), icon.ico (${ICO_SIZES.join(', ')}px)`);
  for (const name of ['icon.svg', 'icon.png', 'icon-256.png', 'icon.ico']) {
    const file = path.join(BUILD, name);
    console.log(`  ${name}: ${fs.statSync(file).size} bytes`);
  }
}

main().catch((err) => {
  console.error('icon build failed:', err);
  process.exit(1);
});
