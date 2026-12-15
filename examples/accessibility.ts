import { Locale } from "arcadekit/accessibility"

export const words = Locale.define("en", {
  title: "Bell Garden", notes: "Bells", low: "Low", mid: "Middle", high: "High",
  caption: "{note} bell rings", score: "{n} / 3", win: "Melody complete!", miss: "Try the first note again.",
  hint: "Play low, high, then middle. Use the arrow keys or a controller to choose a bell.",
  captions: "Captions", quiet: "Reduced motion", large: "Large text", contrast: "High contrast",
  vibration: "Vibration", sound: "Sound", reset: "Reset"
}, {
  ar: {
    title: "حديقة الأجراس", notes: "الأجراس", low: "منخفض", mid: "متوسط", high: "مرتفع",
    caption: "يرن جرس بصوت {note}", score: "{n} / ٣", win: "اكتمل اللحن!", miss: "حاول من النغمة الأولى مجددًا.",
    hint: "اعزف النغمة المنخفضة، ثم المرتفعة، ثم المتوسطة. استخدم الأسهم أو وحدة التحكم لاختيار الجرس.",
    captions: "الترجمة النصية", quiet: "تقليل الحركة", large: "نص كبير", contrast: "تباين عالٍ",
    vibration: "الاهتزاز", sound: "الصوت", reset: "إعادة"
  }
})
export const notes = ["low", "mid", "high"] as const
export const melody = ["low", "high", "mid"] as const
export const play = (score: number, note: typeof notes[number]) =>
  score === 3 ? 3 : melody[score] === note ? score + 1 : 0
