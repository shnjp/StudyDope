import type { AIAnalyzer, ImageInput } from "../interface.js";
import type { ImageCheck, ImageCheckContext, ImageCheckResult } from "../image-check.js";

/**
 * 画像の内容がチャットで言われた科目・タスクと一致するかチェック
 */
export class ContentMatchCheck implements ImageCheck {
  readonly name = "content-match";

  constructor(private analyzer: AIAnalyzer) {}

  async check(images: ImageInput[], context: ImageCheckContext): Promise<ImageCheckResult> {
    const result = await this.analyzer.verifyImageRelevance(
      images,
      context.claimedText,
      context.expectedTasks,
    );

    return {
      checkName: this.name,
      passed: result.relevant,
      reason: result.relevant
        ? result.description
        : `${result.mismatchReason ?? "写真の内容が一致しません"}（写真: ${result.description}）`,
    };
  }
}
