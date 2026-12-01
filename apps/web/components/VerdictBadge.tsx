import type { Verdict } from "@/lib/types";

const STYLE: Record<Verdict, { label: string; tone: string; glyph: string }> = {
  PASS: { label: "Đạt", tone: "text-pass", glyph: "✓" },
  // Cảnh báo (luật trùng, luật không bao giờ khớp, miễn trừ lấn luật khác) không chặn phê duyệt: vẫn là "Đạt", kèm số lưu ý.
  PASS_WITH_WARNINGS: { label: "Đạt", tone: "text-pass", glyph: "✓" },
  FAIL: { label: "Không đạt", tone: "text-fail", glyph: "✕" },
  UNKNOWN: { label: "Không kết luận được", tone: "text-unknown", glyph: "?" },
};

export const VERDICT_TONE: Record<Verdict, "pass" | "warn" | "fail" | "unknown"> = {
  PASS: "pass",
  PASS_WITH_WARNINGS: "pass",
  FAIL: "fail",
  UNKNOWN: "unknown",
};

/**
 * Kết luận kiểm chứng: ký hiệu trong ô vuông đặc + chữ, cùng màu ngữ nghĩa (không dựa vào màu: chữ và ký hiệu mang nghĩa).
 * notes: số lưu ý (cảnh báo không chặn duyệt) liên quan tới thứ đang xem. Không truyền → "có lưu ý" khi kết luận có cảnh báo;
 * 0 hoặc "hide" → không hiện (vd. cột "Quy định bắt buộc" chỉ hỏi đạt hay không).
 */
export function VerdictBadge({ verdict, large = false, notes }: { verdict: Verdict; large?: boolean; notes?: number | "hide" }) {
  const s = STYLE[verdict];
  const suffix =
    verdict !== "PASS_WITH_WARNINGS" || notes === "hide" || notes === 0
      ? null
      : notes === undefined
        ? "có lưu ý"
        : `${notes} lưu ý`;
  return (
    <span className={`inline-flex items-center font-semibold whitespace-nowrap ${s.tone} ${large ? "gap-2.5 text-xl" : "gap-1.5 text-[0.8125rem] leading-5"}`}>
      <span
        aria-hidden
        className={`inline-flex items-center justify-center rounded-[3px] bg-current ${large ? "size-6" : "size-4"}`}
      >
        <span className={`font-bold text-surface ${large ? "text-[0.8125rem]" : "text-[0.625rem]"}`}>{s.glyph}</span>
      </span>
      {s.label}
      {suffix && <span className={`font-medium text-warn ${large ? "text-base" : ""}`}>· {suffix}</span>}
    </span>
  );
}
