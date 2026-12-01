"use client";

import { useId, useState } from "react";

import { Callout } from "@/components/Callout";
import { DisclosurePanel } from "@/components/DisclosurePanel";
import { RuleSentence } from "@/components/RuleSentence";
import { SourceTag } from "@/components/SourceTag";
import { VerifyReportView } from "@/components/VerifyReportView";
import { ApiError, api } from "@/lib/api";
import type { Catalog, CompileManyResult, PolicyPack, VerifyReport } from "@/lib/types";

const MAX = 3000;
const SAMPLE = `Quy trình kiểm soát chuyển tiền (bản nháp):
1. Tài khoản nhận mở dưới 14 ngày mà nhận tiền từ 3 người khác nhau trở lên trong 60 phút thì giữ lại 2 phút để xác minh.
2. Khách đã dùng ví trên 2 năm chuyển cho người thân quen thì không cần xác thực thêm để giảm phiền hà.
3. Tài khoản ngủ đông trên 90 ngày đăng nhập thiết bị mới rồi rút tiền thì yêu cầu sinh trắc học.
4. Thanh toán QR dưới 300 nghìn cho merchant đã xác minh thì cho qua.`;

const STATUS_MSG: Record<string, string> = {
  NEEDS_CLARIFICATION: "Chưa đủ thông tin để biên dịch quy tắc nào. Trả lời các câu hỏi dưới đây rồi viết lại đoạn văn.",
  OUT_OF_SCOPE: "Đoạn văn không mô tả luật rủi ro giao dịch.",
  INVALID: "AI trả kết quả không qua được bộ kiểm tra hai lần nên bị loại; không đoán thay.",
};

/** FR-C6: dán một đoạn quy trình viết bằng lời → nhiều luật ứng viên → kiểm chứng CẢ BỘ → thêm vào phiên. */
export function SopImport({ sid, onSaved }: { sid: string; onSaved: () => void }) {
  const uid = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "compile" | "verify" | "save">("");
  const [result, setResult] = useState<CompileManyResult | null>(null);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [ctx, setCtx] = useState<{ pack: PolicyPack; catalog: Catalog } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);

  // Bỏ các trường chỉ để hiển thị trước khi gửi luật đi kiểm chứng/lưu.
  const plain = () =>
    (result?.rules ?? []).map((r) => {
      const rule: Record<string, unknown> = { ...r };
      for (const k of ["render", "source_text", "assumption_items"]) delete rule[k];
      return rule;
    });

  async function compile() {
    setBusy("compile");
    setError(null);
    setResult(null);
    setReport(null);
    setSaved(null);
    try {
      setResult(await api.compileMany(sid, text));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Không biên dịch được.");
    } finally {
      setBusy("");
    }
  }

  async function verify() {
    setBusy("verify");
    setError(null);
    try {
      const [rep, pack, catalog] = await Promise.all([api.verify(sid, plain()), ctx ? ctx.pack : api.pack(sid), ctx ? ctx.catalog : api.catalog()]);
      setCtx({ pack, catalog });
      setReport(rep);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Không kiểm chứng được.");
    } finally {
      setBusy("");
    }
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const ids: string[] = [];
      for (const r of plain()) {
        await api.saveRule(sid, r);
        ids.push(String(r.id));
      }
      setSaved(ids);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Không lưu được luật.");
    } finally {
      setBusy("");
    }
  }

  const rules = result?.rules ?? [];
  return (
    <DisclosurePanel
      title="Nhập cả một quy trình viết bằng lời"
      summary="Dán một đoạn quy trình nội bộ; AI tách thành nhiều luật, rồi kiểm chứng cả bộ."
    >
      <div>
        <p className="section-lede">
          Dán nguyên một đoạn quy trình (ví dụ chép từ tài liệu nội bộ). AI tách thành từng luật, mỗi luật kèm câu gốc để đối chiếu; sau đó kiểm chứng
          cả bộ — gồm cả xung đột giữa các luật mới với nhau — trước khi thêm vào phiên.
        </p>
      </div>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void compile();
        }}
      >
        <label htmlFor={`${uid}-in`} className="label">
          Đoạn quy trình (tối đa {MAX.toLocaleString("vi-VN")} ký tự)
        </label>
        <textarea
          id={`${uid}-in`}
          className="field min-h-36"
          maxLength={MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="1. Tài khoản nhận mở dưới 14 ngày… thì giữ lại 2 phút.&#10;2. …"
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary" disabled={!text.trim() || busy !== ""}>
            {busy === "compile" ? "Đang biên dịch…" : "Biên dịch thành nhiều luật"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setText(SAMPLE)} disabled={busy !== ""}>
            Dùng đoạn mẫu
          </button>
        </div>
      </form>

      {error && (
        <Callout tone="fail" role="alert" title="Có lỗi">
          <p>{error}</p>
        </Callout>
      )}

      {result && result.status !== "OK" && (
        <Callout tone="warn" role="status" title={STATUS_MSG[result.status] ?? result.status}>
          {[...result.clarifying_questions, ...result.unsupported_parts, ...result.errors].map((m) => (
            <p key={m}>• {m}</p>
          ))}
        </Callout>
      )}

      {rules.length > 0 && (
        <div className="space-y-3" aria-live="polite">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{rules.length} luật nháp</span>
            <SourceTag source={result?.source === "cache" ? "cache" : "ai"} />
            <span className="text-muted">câu luật hiển thị được sinh lại từ cấu trúc, không phải lời của AI</span>
          </p>
          {result && result.unsupported_parts.length > 0 && (
            <Callout tone="warn" title="Phần chưa biên dịch được">
              {result.unsupported_parts.map((m) => (
                <p key={m}>• {m}</p>
              ))}
            </Callout>
          )}
          <ol className="space-y-3">
            {rules.map((r) => (
              <li key={r.id} className="well space-y-2 p-3.5">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono font-semibold">{r.id}</span>
                  <span className="font-medium">{r.name}</span>
                </p>
                <RuleSentence render={r.render} compact />
                <blockquote className="border-l-2 border-line-strong pl-3 text-sm text-muted">Câu gốc: “{r.source_text}”</blockquote>
                {r.assumptions.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Giả định">
                    {r.assumptions.map((a) => (
                      <li key={a} className="chip tone-warn font-normal">
                        {a}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={verify} disabled={busy !== ""}>
              {busy === "verify" ? "Đang kiểm chứng…" : "Kiểm chứng cả bộ"}
            </button>
            <button type="button" className="btn btn-secondary" onClick={save} disabled={busy !== "" || saved !== null}>
              {busy === "save" ? "Đang lưu…" : saved ? "Đã thêm vào phiên" : "Thêm vào Bộ luật (nháp)"}
            </button>
          </div>
          {saved && (
            <Callout tone="pass" role="status" title={`Đã thêm ${saved.length} luật nháp`}>
              <p>Luật nháp chưa chạy thật: muốn bật phải gửi đề xuất sang màn Duyệt; đề xuất còn vi phạm quy định bắt buộc thì không phê duyệt được.</p>
            </Callout>
          )}
        </div>
      )}

      {report && ctx && (
        <VerifyReportView report={report} pack={ctx.pack} catalog={ctx.catalog} focusRuleIds={rules.map((r) => r.id)} />
      )}
    </DisclosurePanel>
  );
}
