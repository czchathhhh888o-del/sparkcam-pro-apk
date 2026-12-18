import { GoogleGenAI } from '@google/genai';

export interface AiCameraTuneRequest {
  imageBase64: string;
  mimeType?: string;
  mode: string;
  zoomFactor: number;
  currentParams: {
    exposureEv: number;
    highlightRecovery: number;
    shadowLift: number;
    contrast: number;
    clarity: number;
    sharpness: number;
    denoise: number;
    warmth: number;
    tint: number;
    vibrance: number;
    portraitBlur: number;
    portraitFStop: number;
  };
}

export interface AiCameraTuneResponse {
  exposureEv: number;
  highlightRecovery: number;
  shadowLift: number;
  contrast: number;
  clarity: number;
  sharpness: number;
  denoise: number;
  warmth: number;
  tint: number;
  vibrance: number;
  sceneLabelEn: string;
  sceneLabelUr: string;
  noteEn: string;
  noteUr: string;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export async function analyzeAndTunePhotoWithGemini(
  req: AiCameraTuneRequest
): Promise<AiCameraTuneResponse> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const cleanBase64 = req.imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const mimeType = req.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';

  const systemInstruction =
    'You are a flagship smartphone computational photography colorist (Apple Photonic Engine style). ' +
    'Inspect the photo carefully and return SUBTLE, TASTEFUL, TRUE-TO-LIFE adjustments. ' +
    'Never over-brighten, never flatten highlights into grey, never shift neutral whites/blacks, ' +
    'and never over-sharpen skin or sky. Most good photos only need small tweaks (±0.25 EV, sharpness 0.35-0.65). ' +
    'Keep noteEn under 12 words and noteUr in natural Urdu script under 14 words.';

  const promptText = `Analyze this photo taken at ${req.zoomFactor.toFixed(1)}x zoom in "${req.mode}" mode.
Baseline parameters: ${JSON.stringify(req.currentParams)}.
Return optimal subtle values within these exact bounds:
- exposureEv: -0.75 to 0.75
- highlightRecovery: 0.1 to 0.72
- shadowLift: 0.08 to 0.68
- contrast: -0.1 to 0.28
- clarity: 0.08 to 0.45
- sharpness: 0.25 to 0.78 (keep moderate — avoid halos and noisy crunch!)
- denoise: 0.12 to 0.78 (chroma noise cleanup only)
- warmth: -0.16 to 0.16 (preserve true skin & natural lighting)
- tint: -0.06 to 0.06
- vibrance: 0.0 to 0.28
- sceneLabelEn: short 2-3 word scene title
- sceneLabelUr: short 2-3 word scene title in Urdu
- noteEn: brief 1-line summary of what was improved
- noteUr: brief 1-line summary in Urdu of what was improved`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: [
      {
        type: 'image',
        mime_type: mimeType,
        data: cleanBase64,
      },
      {
        type: 'text',
        text: promptText,
      },
    ],
    system_instruction: systemInstruction,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          exposureEv: { type: 'number' },
          highlightRecovery: { type: 'number' },
          shadowLift: { type: 'number' },
          contrast: { type: 'number' },
          clarity: { type: 'number' },
          sharpness: { type: 'number' },
          denoise: { type: 'number' },
          warmth: { type: 'number' },
          tint: { type: 'number' },
          vibrance: { type: 'number' },
          sceneLabelEn: { type: 'string' },
          sceneLabelUr: { type: 'string' },
          noteEn: { type: 'string' },
          noteUr: { type: 'string' },
        },
        required: [
          'exposureEv',
          'highlightRecovery',
          'shadowLift',
          'contrast',
          'clarity',
          'sharpness',
          'denoise',
          'warmth',
          'tint',
          'vibrance',
          'sceneLabelEn',
          'sceneLabelUr',
          'noteEn',
          'noteUr',
        ],
      },
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty enhancement profile.');
  }

  const parsed = JSON.parse(rawText) as AiCameraTuneResponse;

  return {
    exposureEv: clamp(Number(parsed.exposureEv) || 0, -0.75, 0.75),
    highlightRecovery: clamp(Number(parsed.highlightRecovery) || 0.35, 0.1, 0.75),
    shadowLift: clamp(Number(parsed.shadowLift) || 0.25, 0.08, 0.72),
    contrast: clamp(Number(parsed.contrast) || 0.1, -0.1, 0.28),
    clarity: clamp(Number(parsed.clarity) || 0.22, 0.08, 0.45),
    sharpness: clamp(Number(parsed.sharpness) || 0.45, 0.25, 0.78),
    denoise: clamp(Number(parsed.denoise) || 0.28, 0.12, 0.78),
    warmth: clamp(Number(parsed.warmth) || 0, -0.16, 0.16),
    tint: clamp(Number(parsed.tint) || 0, -0.06, 0.06),
    vibrance: clamp(Number(parsed.vibrance) || 0.14, 0, 0.28),
    sceneLabelEn: String(parsed.sceneLabelEn || 'Smart HDR').slice(0, 40),
    sceneLabelUr: String(parsed.sceneLabelUr || 'اسمارٹ ایچ ڈی آر').slice(0, 50),
    noteEn: String(parsed.noteEn || 'Balanced natural exposure, color & fine detail.').slice(0, 140),
    noteUr: String(parsed.noteUr || 'روشنی، رنگ اور باریک تفصیل کو قدرتی طور پر بہتر بنایا گیا۔').slice(0, 160),
  };
}
