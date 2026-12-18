import type {
  CameraMode,
  PhotographicStylePreset,
  SceneType,
  UiLanguage,
} from '../types/camera';

export const PHOTOGRAPHIC_STYLES: PhotographicStylePreset[] = [
  {
    id: 'standard',
    nameEn: 'iPhone True',
    nameUr: 'آئی فون نیچرل',
    toneBias: 0,
    warmthBias: 0.02,
    vibranceBias: 0.09,
    contrastBias: 0.08,
    swatchHex: '#F4F6F8',
  },
  {
    id: 'rich-contrast',
    nameEn: 'Rich Contrast',
    nameUr: 'رچ کنٹراسٹ',
    toneBias: -0.04,
    warmthBias: 0.01,
    vibranceBias: 0.14,
    contrastBias: 0.22,
    swatchHex: '#D4A359',
  },
  {
    id: 'vibrant',
    nameEn: 'Vibrant HDR',
    nameUr: 'وائبرنٹ ایچ ڈی آر',
    toneBias: 0.05,
    warmthBias: 0.03,
    vibranceBias: 0.28,
    contrastBias: 0.12,
    swatchHex: '#38BDF8',
  },
  {
    id: 'warm',
    nameEn: 'Warm Gold',
    nameUr: 'وارم گولڈ',
    toneBias: 0.04,
    warmthBias: 0.14,
    vibranceBias: 0.1,
    contrastBias: 0.08,
    swatchHex: '#F59E0B',
  },
  {
    id: 'cool',
    nameEn: 'Cool Crisp',
    nameUr: 'کول کرسپ',
    toneBias: 0,
    warmthBias: -0.1,
    vibranceBias: 0.11,
    contrastBias: 0.14,
    swatchHex: '#60A5FA',
  },
];

export const CAMERA_MODES: Array<{
  id: CameraMode;
  labelEn: string;
  labelUr: string;
}> = [
  { id: 'night', labelEn: 'NIGHT', labelUr: 'نائٹ' },
  { id: 'portrait', labelEn: 'PORTRAIT', labelUr: 'پورٹرائٹ' },
  { id: 'photo', labelEn: 'PHOTO', labelUr: 'فوٹو' },
  { id: 'macro', labelEn: 'MACRO', labelUr: 'میکرو' },
  { id: 'pro', labelEn: 'PRO RAW', labelUr: 'پرو را' },
];

export const ZOOM_PRESETS = [0.6, 1, 2, 5, 10, 20, 30, 50] as const;

export const SCENE_LABELS: Record<SceneType, { en: string; ur: string }> = {
  balanced: { en: 'Smart HDR 5', ur: 'اسمارٹ ایچ ڈی آر' },
  'low-light': { en: 'Night Fusion', ur: 'نائٹ فیوژن' },
  'backlit-hdr': { en: 'Backlit HDR', ur: 'بیک لائٹ ایچ ڈی آر' },
  'portrait-skin': { en: 'Portrait Tone', ur: 'پورٹرائٹ ٹون' },
  'landscape-sky': { en: 'Scenic Sky', ur: 'سینک اسکائی' },
  'macro-detail': { en: 'Macro Crisp', ur: 'میکرو ڈیٹیل' },
  'high-contrast': { en: 'Dynamic Tone', ur: 'ڈائنامک ٹون' },
};

export function getCopy(lang: UiLanguage) {
  if (lang === 'ur') {
    return {
      appTitle: 'SparkCam Pro',
      deviceTag: 'Tecno Spark 30 Pro · 108MP فوٹونک انجن',
      startCamera: 'کیمرہ شروع کریں',
      allowCameraTitle: 'ریل کیمرہ تک رسائی دیں',
      allowCameraDesc:
        'اپنے Tecno Spark 30 Pro کے اصلی کیمرے سے 50x زوم، لائیو پکچر اور آئی فون سے بہتر کوالٹی کی تصاویر لینے کے لیے کیمرہ کی اجازت دیں۔',
      uploadFallback: 'گیلری سے فوٹو اپلوڈ کر کے کوالٹی بڑھائیں',
      flipCamera: 'کیمرہ بدلیں',
      autoAiOn: 'انٹیلیجنٹ آٹو آن',
      autoAiOff: 'مینوئل موڈ',
      geminiTuneOn: 'AI پرو گریڈ آن',
      geminiTuneOff: 'لوکل فوٹونک موڈ',
      capturingBurst: 'ملٹی فریم کیپچر جاری ہے...',
      capturingLive: 'لائیو موشن اور الٹرا HDR کیپچر...',
      enhancingPhotonic: 'فوٹونک HDR اور 50x زوم ڈیٹیل بہتر ہو رہی ہے...',
      enhancingAi: 'AI انٹیلیجنٹ کلر و شارپنس ایڈجسٹمنٹ...',
      beforeLabel: 'اصل سینسر',
      afterLabel: 'فوٹونک پرو',
      savePhoto: 'فوٹو محفوظ کریں',
      saveLiveVideo: 'لائیو ویڈیو محفوظ کریں',
      holdForLive: 'لائیو پلے کریں',
      reprocess: 'دوبارہ بہتر بنائیں',
      backToCamera: 'کیمرہ پر واپس جائیں',
      galleryTitle: 'کیپچر گیلری',
      noPhotos: 'ابھی کوئی تصویر کیپچر نہیں ہوئی۔ شٹر دبائیں یا فوٹو امپورٹ کریں۔',
      zoomStabilizer: 'ٹیلی فوٹو اسٹیبلائزر',
      horizonLevel: 'لیول',
      apertureLabel: 'اپرچر بلر',
      sharpnessLabel: 'کلیرٹی و شارپنس',
      hdrLabel: 'اسمارٹ HDR',
      exposureLabel: 'ایکسپوژر',
      warmthLabel: 'کلر ٹمپریچر',
      flashLabel: 'فلیش',
      gridLabel: 'گرڈ',
      liveOnLabel: 'لائیو آن',
      liveOffLabel: 'لائیو آف',
    };
  }

  return {
    appTitle: 'SparkCam Pro',
    deviceTag: 'Tecno Spark 30 Pro · 108MP Photonic Engine',
    startCamera: 'Enable Real Camera',
    allowCameraTitle: 'Enable Real Camera Access',
    allowCameraDesc:
      'Grant camera access to shoot real photos & Live Photos on your Tecno Spark 30 Pro with up to 50x Super-Resolution zoom and automatic Smart HDR enhancement.',
    uploadFallback: 'Enhance Photo from Gallery',
    flipCamera: 'Flip Lens',
    autoAiOn: 'Auto Intelligence ON',
    autoAiOff: 'Manual Tuning',
    geminiTuneOn: 'AI Pro Grade ON',
    geminiTuneOff: 'Local Photonic Only',
    capturingBurst: 'Capturing aligned multi-frame burst...',
    capturingLive: 'Capturing Live Motion & Ultra HDR...',
    enhancingPhotonic: 'Applying Photonic Smart HDR & Super-Res...',
    enhancingAi: 'AI Vision grading colors & fine detail...',
    beforeLabel: 'Raw Sensor',
    afterLabel: 'Photonic Pro',
    savePhoto: 'Save Full-Res Photo',
    saveLiveVideo: 'Save Live Clip',
    holdForLive: 'Play Live Photo',
    reprocess: 'Re-Enhance',
    backToCamera: 'Back to Camera',
    galleryTitle: 'Captured Shots',
    noPhotos: 'No photos captured yet. Tap the shutter or import a shot from your gallery.',
    zoomStabilizer: 'Telephoto Lock',
    horizonLevel: 'Level',
    apertureLabel: 'Portrait f-Stop',
    sharpnessLabel: 'Deep Fusion Detail',
    hdrLabel: 'Smart HDR',
    exposureLabel: 'Exposure EV',
    warmthLabel: 'Color Temp',
    flashLabel: 'Flash',
    gridLabel: 'Grid',
    liveOnLabel: 'LIVE',
    liveOffLabel: 'LIVE OFF',
  };
}
