// Rasterises public/icons/icon.svg into the PNGs iOS/Android need.
//   npm run icons
import sharp from "sharp";
import { mkdirSync, readFileSync } from "node:fs";

const svg = readFileSync("public/icons/icon.svg");
// Full-bleed square (no rounded corners) for maskable / iOS, which apply their own mask.
const square = Buffer.from(svg.toString().replace('rx="112"', 'rx="0"'));

const out = "public/icons";
mkdirSync(out, { recursive: true });
await sharp(svg).resize(192).png().toFile(`${out}/icon-192.png`);
await sharp(svg).resize(512).png().toFile(`${out}/icon-512.png`);
await sharp(square).resize(512).png().toFile(`${out}/icon-maskable-512.png`);
await sharp(square).resize(180).png().toFile(`${out}/apple-touch-icon.png`);

// Source images for `npx @capacitor/assets generate --android`.
mkdirSync("assets", { recursive: true });
await sharp(square).resize(1024).png().toFile("assets/icon-only.png");
await sharp(square).resize(1024).png().toFile("assets/icon-background.png");
await sharp(svg).resize(1024).png().toFile("assets/icon-foreground.png");
await sharp({ create: { width: 2732, height: 2732, channels: 4, background: "#0d0f14" } })
  .composite([{ input: await sharp(svg).resize(512).png().toBuffer(), gravity: "center" }])
  .png()
  .toFile("assets/splash.png");
console.log("icons written");
