import { GoogleGenerativeAI, type Part } from "@google/generative-ai";
import type {
  AIAnalyzer,
  CorrectionIntent,
  HomeworkAnalysisResult,
  ImageInput,
  OperationIntent,
  ScheduleAnalysisResult,
  TocAnalysisResult,
} from "./interface.js";

const MODEL = "gemini-2.0-flash";

function createClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

function imageTopart(image: ImageInput): Part {
  if (image.type === "url") {
    return {
      fileData: { mimeType: "image/jpeg", fileUri: image.url },
    };
  }
  return {
    inlineData: { mimeType: image.mimeType, data: image.data },
  };
}

async function generateJson<T>(
  genai: GoogleGenerativeAI,
  parts: Part[],
  systemInstruction: string,
): Promise<T> {
  const model = genai.getGenerativeModel({
    model: MODEL,
    systemInstruction,
    generationConfig: { responseMimeType: "application/json" },
  });
  const result = await model.generateContent({ contents: [{ role: "user", parts }] });
  return JSON.parse(result.response.text()) as T;
}

export class GeminiAnalyzer implements AIAnalyzer {
  private genai: GoogleGenerativeAI;

  constructor() {
    this.genai = createClient();
  }

  async analyzeToc(image: ImageInput, prompt: string): Promise<TocAnalysisResult> {
    return generateJson<TocAnalysisResult>(
      this.genai,
      [imageTopart(image), { text: prompt }],
      `You are an AI that analyzes a textbook table of contents image.
Return JSON matching this schema:
{ "parts": [{ "name": string, "estimatedMinutes": number, "priority": "must"|"normal"|"bonus" }] }`,
    );
  }

  async analyzeSchedule(image: ImageInput, prompt: string): Promise<ScheduleAnalysisResult> {
    return generateJson<ScheduleAnalysisResult>(
      this.genai,
      [imageTopart(image), { text: prompt }],
      `You are an AI that analyzes a study schedule PDF image.
Return JSON matching this schema:
{ "textbookId": string, "lessons": [{ "date": "YYYY-MM-DD", "type": "lesson"|"exam"|"other", "note": string }] }`,
    );
  }

  async analyzeHomework(images: ImageInput[], prompt: string): Promise<HomeworkAnalysisResult> {
    const parts: Part[] = [...images.map(imageTopart), { text: prompt }];
    return generateJson<HomeworkAnalysisResult>(
      this.genai,
      parts,
      `You are an AI that analyzes homework photos.
Return JSON matching this schema:
{ "tasks": [{ "partName": string, "completed": boolean, "hasErrorMark": boolean, "suspectedCopying": boolean }] }`,
    );
  }

  async parseOperationIntent(text: string): Promise<OperationIntent> {
    return generateJson<OperationIntent>(
      this.genai,
      [{ text }],
      `You are an AI that parses Japanese natural language into a structured operation intent.
Return JSON matching one of these schemas:
- { "action": "register_toc", "subject": string }
- { "action": "register_schedule", "subject": string }
- { "action": "reschedule" }
- { "action": "use_points", "minutes": number }
- { "action": "unknown", "raw": string }`,
    );
  }

  async parseCorrectionIntent(text: string): Promise<CorrectionIntent> {
    return generateJson<CorrectionIntent>(
      this.genai,
      [{ text }],
      `You are an AI that parses Japanese natural language into a task correction.
Return JSON matching this schema:
{ "taskNumber": number, "newMinutes": number }`,
    );
  }
}
