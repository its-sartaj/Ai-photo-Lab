export type ExamPresetId = 'ssc' | 'upsc' | 'ibps' | 'rrb' | 'psc' | 'pan';

export interface ExamPreset {
  id: ExamPresetId;
  exam: string;
  examHi: string;
  /** Photo width in pixels */
  width: number;
  /** Photo height in pixels */
  height: number;
  /** Target max file size in KB */
  targetKb: number;
  /** Recommended min KB (for display) */
  minKb: number;
  /** Recommended output format */
  format: 'image/jpeg';
  photoSizeEn: string;
  photoSizeHi: string;
  sigSizeEn: string;
  sigSizeHi: string;
  notesEn: string;
  notesHi: string;
  shortLabelEn: string;
  shortLabelHi: string;
}

/**
 * Standardized Government Exam photo & signature presets.
 * Every dimension strictly follows Width × Height ordering.
 */
export const EXAM_PRESETS: ExamPreset[] = [
  {
    id: 'ssc',
    exam: 'SSC (CGL, CHSL, GD, MTS, CPO)',
    examHi: 'एसएससी (CGL, CHSL, GD, MTS)',
    width: 350,
    height: 450,
    targetKb: 45,
    minKb: 20,
    format: 'image/jpeg',
    photoSizeEn: '20 KB – 50 KB (3.5 × 4.5 cm / 350×450 px)',
    photoSizeHi: '20 KB – 50 KB (3.5 × 4.5 सेमी / 350×450 px)',
    sigSizeEn: '10 KB – 20 KB (4.0 × 2.0 cm / 140×60 px)',
    sigSizeHi: '10 KB – 20 KB (4.0 × 2.0 सेमी / 140×60 px)',
    notesEn: 'White or light background, clear face without spectacles/cap.',
    notesHi: 'सफेद या हल्का बैकग्राउंड, बिना चश्मे/टोपी के स्पष्ट चेहरा।',
    shortLabelEn: 'SSC Photo (350×450 px, 20–50 KB)',
    shortLabelHi: 'SSC फोटो (350×450 px, 20–50 KB)',
  },
  {
    id: 'upsc',
    exam: 'UPSC (Civil Services CSE, NDA, CDS)',
    examHi: 'यूपीएससी (CSE, NDA, CDS)',
    width: 550,
    height: 550,
    targetKb: 250,
    minKb: 20,
    format: 'image/jpeg',
    photoSizeEn: '20 KB – 300 KB (350×350 to 1000×1000 px)',
    photoSizeHi: '20 KB – 300 KB (350×350 से 1000×1000 px)',
    sigSizeEn: '20 KB – 300 KB (350×350 to 1000×1000 px)',
    sigSizeHi: '20 KB – 300 KB (350×350 से 1000×1000 px)',
    notesEn: 'Photo taken within 10 days, name of candidate and date printed on photo.',
    notesHi: '10 दिन के अंदर खींची फोटो, फोटो पर नाम और तारीख आवश्यक।',
    shortLabelEn: 'UPSC Photo (550×550 px, 20–300 KB)',
    shortLabelHi: 'UPSC फोटो (550×550 px, 20–300 KB)',
  },
  {
    id: 'ibps',
    exam: 'IBPS / SBI Banking (PO & Clerk)',
    examHi: 'आईबीपीएस / एसबीआई बैंक (PO, Clerk)',
    width: 200,
    height: 230,
    targetKb: 45,
    minKb: 20,
    format: 'image/jpeg',
    photoSizeEn: '20 KB – 50 KB (3.5 × 4.5 cm / 200×230 px)',
    photoSizeHi: '20 KB – 50 KB (3.5 × 4.5 सेमी / 200×230 px)',
    sigSizeEn: '10 KB – 20 KB (4.0 × 2.0 cm / 140×60 px)',
    sigSizeHi: '10 KB – 20 KB (4.0 × 2.0 सेमी / 140×60 px)',
    notesEn: 'Light colored or white background, black ink pen signature.',
    notesHi: 'हल्का या सफेद बैकग्राउंड, काली स्याही से हस्ताक्षर।',
    shortLabelEn: 'IBPS / SBI Photo (200×230 px, 20–50 KB)',
    shortLabelHi: 'IBPS / SBI फोटो (200×230 px, 20–50 KB)',
  },
  {
    id: 'rrb',
    exam: 'Railway RRB (NTPC, Group D, ALP)',
    examHi: 'रेलवे आरआरबी (NTPC, Group D, ALP)',
    width: 413,
    height: 531,
    targetKb: 45,
    minKb: 20,
    format: 'image/jpeg',
    photoSizeEn: '20 KB – 50 KB (3.5 × 4.5 cm / 35×45 mm)',
    photoSizeHi: '20 KB – 50 KB (3.5 × 4.5 सेमी / 35×45 मिमी)',
    sigSizeEn: '10 KB – 40 KB (4.0 × 2.0 cm, black/blue pen)',
    sigSizeHi: '10 KB – 40 KB (4.0 × 2.0 सेमी, काली/नीली स्याही)',
    notesEn: 'Plain white background, no selfie, front view looking straight.',
    notesHi: 'सफेद बैकग्राउंड, सेल्फी मान्य नहीं, सामने सीधी नजर।',
    shortLabelEn: 'Railway RRB Photo (413×531 px, 20–50 KB)',
    shortLabelHi: 'रेलवे RRB फोटो (413×531 px, 20–50 KB)',
  },
  {
    id: 'psc',
    exam: 'State PSCs (UPPSC, BPSC, MPPSC, MPSC)',
    examHi: 'राज्य लोक सेवा आयोग (UPPSC, BPSC, MPPSC)',
    width: 413,
    height: 531,
    targetKb: 45,
    minKb: 20,
    format: 'image/jpeg',
    photoSizeEn: '20 KB – 50 KB (3.5 × 4.5 cm / 413×531 px)',
    photoSizeHi: '20 KB – 50 KB (3.5 × 4.5 सेमी / 413×531 px)',
    sigSizeEn: '10 KB – 20 KB (3.5 × 1.5 cm)',
    sigSizeHi: '10 KB – 20 KB (3.5 × 1.5 सेमी)',
    notesEn: 'Color photograph with white background, JPEG format only.',
    notesHi: 'सफेद बैकग्राउंड वाली रंगीन फोटो, केवल JPEG फॉर्मेट।',
    shortLabelEn: 'State PSC Photo (413×531 px, 20–50 KB)',
    shortLabelHi: 'राज्य PSC फोटो (413×531 px, 20–50 KB)',
  },
  {
    id: 'pan',
    exam: 'PAN Card (NSDL / UTIITSL)',
    examHi: 'पैन कार्ड (NSDL / UTIITSL)',
    width: 197,
    height: 276,
    targetKb: 45,
    minKb: 10,
    format: 'image/jpeg',
    photoSizeEn: 'Under 50 KB (2.5 × 3.5 cm / 200 DPI)',
    photoSizeHi: '50 KB से कम (2.5 × 3.5 सेमी / 200 DPI)',
    sigSizeEn: 'Under 50 KB (4.5 × 2.0 cm / 200 DPI)',
    sigSizeHi: '50 KB से कम (4.5 × 2.0 सेमी / 200 DPI)',
    notesEn: 'Color photograph at 200 DPI, signature inside rectangular box.',
    notesHi: '200 DPI रंगीन फोटो, निर्धारित आयताकार बॉक्स में हस्ताक्षर।',
    shortLabelEn: 'PAN Card Photo (2.5×3.5 cm / 197×276 px, <50 KB)',
    shortLabelHi: 'पैन कार्ड फोटो (2.5×3.5 सेमी / 197×276 px, <50 KB)',
  },
];

export function getExamPresetById(id: string | null | undefined): ExamPreset | undefined {
  if (!id) return undefined;
  const normalized = id.trim().toLowerCase();
  return EXAM_PRESETS.find((p) => p.id === normalized);
}
