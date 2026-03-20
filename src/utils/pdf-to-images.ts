import { execSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImageInput } from "../ai/interface.js";

/**
 * PDFの全ページをPNGに変換してImageInput[]として返す。
 * 呼び出し元は不要になったら cleanup() を呼ぶこと。
 */
export function pdfToImages(
  pdfPath: string,
  density = 200,
): { images: ImageInput[]; cleanup: () => void } {
  const tmpDir = mkdtempSync(join(tmpdir(), "studydope-pdf-"));

  execSync(`magick -density ${density} "${pdfPath}" -quality 95 "${join(tmpDir, "page.png")}"`, {
    stdio: "pipe",
  });

  // magick は複数ページの場合 page-0.png, page-1.png ... と出力する
  const files = readdirSync(tmpDir)
    .filter((f) => f.endsWith(".png"))
    .sort()
    .map((f) => join(tmpDir, f));

  const images: ImageInput[] = files.map((f) => ({
    type: "base64",
    data: readFileSync(f).toString("base64"),
    mimeType: "image/png",
  }));

  return {
    images,
    cleanup: () => rmSync(tmpDir, { recursive: true, force: true }),
  };
}
