import type { ImageInput } from "./interface.js";

// ---- チェック結果 ----

export interface ImageCheckResult {
  /** チェック名 */
  checkName: string;
  /** 合格したか */
  passed: boolean;
  /** 不合格理由や補足 */
  reason?: string;
}

export interface ImageCheckReport {
  /** 全チェック合格 */
  allPassed: boolean;
  /** 個別結果 */
  results: ImageCheckResult[];
}

// ---- チェック時のコンテキスト ----

export interface ImageCheckContext {
  /** チャットで子供が言った原文 */
  claimedText: string;
  /** マッチしたタスク名リスト */
  expectedTasks: string[];
  /** 科目（わかっていれば） */
  subject?: string | null;
}

// ---- 個別チェッカー ----

export interface ImageCheck {
  name: string;
  check(images: ImageInput[], context: ImageCheckContext): Promise<ImageCheckResult>;
}

// ---- パイプライン ----

export class ImageCheckPipeline {
  private checks: ImageCheck[] = [];

  add(check: ImageCheck): this {
    this.checks.push(check);
    return this;
  }

  async run(images: ImageInput[], context: ImageCheckContext): Promise<ImageCheckReport> {
    const results: ImageCheckResult[] = [];
    for (const check of this.checks) {
      results.push(await check.check(images, context));
    }
    return {
      allPassed: results.every((r) => r.passed),
      results,
    };
  }
}
