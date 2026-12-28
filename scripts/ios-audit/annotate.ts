import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { OverlayBox } from "./checks.ts";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function renderPanel(input: {
  pngPath: string;
  boxes: readonly OverlayBox[];
  bannerText: string;
  bannerBg: string;
  viewport: { readonly width: number; readonly height: number };
  targetWidth: number;
}): Promise<{ buffer: Buffer; height: number }> {
  const source = fs.readFileSync(input.pngPath);
  const meta = await sharp(source).metadata();
  const srcWidth = meta.width ?? input.targetWidth;
  const srcHeight = meta.height ?? input.targetWidth * 2;
  const scaleX = input.viewport.width > 0 ? srcWidth / input.viewport.width : 1;
  const scaleY = input.viewport.height > 0 ? srcHeight / input.viewport.height : 1;
  const scale = input.targetWidth / srcWidth;
  const targetHeight = Math.round(srcHeight * scale);
  const bannerHeight = 40;

  const rectsSvg = input.boxes
    .map((box) => {
      const rx = Math.round(box.x * scaleX * scale);
      const ry = Math.round(box.y * scaleY * scale);
      const rw = Math.max(8, Math.round(box.width * scaleX * scale));
      const rh = Math.max(8, Math.round(box.height * scaleY * scale));
      const tagW = Math.min(
        input.targetWidth - 12,
        Math.max(44, Math.round(box.tag.length * 7 + 14)),
      );
      const tagH = 18;
      const tx = Math.min(input.targetWidth - tagW - 4, Math.max(4, rx));
      const ty =
        ry - tagH - 2 >= 4 ? ry - tagH - 2 : Math.min(targetHeight - tagH - 4, ry + rh + 2);
      return [
        `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="4" fill="rgba(239,68,68,0.16)" stroke="${box.color}" stroke-width="2" />`,
        `<rect x="${tx}" y="${ty}" width="${tagW}" height="${tagH}" rx="4" fill="${box.color}" />`,
        `<text x="${tx + 6}" y="${ty + 13}" font-family="DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="700" fill="#ffffff">${escapeXml(box.tag)}</text>`,
      ].join("");
    })
    .join("\n");

  const overlay = Buffer.from(
    `<svg width="${input.targetWidth}" height="${targetHeight}" xmlns="http://www.w3.org/2000/svg">${rectsSvg}</svg>`,
  );
  const annotated = await sharp(source)
    .resize(input.targetWidth, targetHeight)
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toBuffer();

  const header = Buffer.from(
    `<svg width="${input.targetWidth}" height="${bannerHeight}" xmlns="http://www.w3.org/2000/svg">` +
      `<rect width="${input.targetWidth}" height="${bannerHeight}" fill="${input.bannerBg}" />` +
      `<text x="${input.targetWidth / 2}" y="25" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="700" fill="#ffffff">${escapeXml(input.bannerText)}</text>` +
      `</svg>`,
  );

  const buffer = await sharp({
    create: {
      width: input.targetWidth,
      height: targetHeight + bannerHeight,
      channels: 4,
      background: { r: 16, g: 20, b: 26, alpha: 1 },
    },
  })
    .composite([
      { input: header, top: 0, left: 0 },
      { input: annotated, top: bannerHeight, left: 0 },
    ])
    .png()
    .toBuffer();

  return { buffer, height: targetHeight + bannerHeight };
}

export async function renderAnnotatedImage(input: {
  pngPath: string;
  outPath: string;
  boxes: readonly OverlayBox[];
  passed: boolean;
  title: string;
  viewport: { readonly width: number; readonly height: number };
}): Promise<void> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const bannerBg = input.passed ? "#166534" : "#991b1b";
  const panel = await renderPanel({
    pngPath: input.pngPath,
    boxes: input.boxes,
    bannerText: input.title,
    bannerBg,
    viewport: input.viewport,
    targetWidth: 420,
  });
  fs.writeFileSync(input.outPath, panel.buffer);
}

export async function renderComparisonImage(input: {
  beforePng: string;
  afterPng: string;
  outPath: string;
  beforeBoxes: readonly OverlayBox[];
  afterBoxes: readonly OverlayBox[];
  afterPassed: boolean;
  screen: string;
  beforeViewport: { readonly width: number; readonly height: number };
  afterViewport: { readonly width: number; readonly height: number };
}): Promise<void> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const panelWidth = 390;
  const gap = 16;
  const [left, right] = await Promise.all([
    renderPanel({
      pngPath: input.beforePng,
      boxes: input.beforeBoxes,
      bannerText: `BEFORE · ${input.screen}`,
      bannerBg: "#334155",
      viewport: input.beforeViewport,
      targetWidth: panelWidth,
    }),
    renderPanel({
      pngPath: input.afterPng,
      boxes: input.afterBoxes,
      bannerText: `AFTER · ${input.screen}`,
      bannerBg: input.afterPassed ? "#166534" : "#991b1b",
      viewport: input.afterViewport,
      targetWidth: panelWidth,
    }),
  ]);
  const height = Math.max(left.height, right.height);
  const combined = await sharp({
    create: {
      width: panelWidth * 2 + gap,
      height,
      channels: 4,
      background: { r: 16, g: 20, b: 26, alpha: 1 },
    },
  })
    .composite([
      { input: left.buffer, top: 0, left: 0 },
      { input: right.buffer, top: 0, left: panelWidth + gap },
    ])
    .png()
    .toBuffer();
  fs.writeFileSync(input.outPath, combined);
}
