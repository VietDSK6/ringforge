"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { Busy, Spinner } from "@/components/Busy";
import { Callout } from "@/components/Callout";
import { Icon } from "@/components/Icon";
import { MoreText } from "@/components/MoreText";
import { VerdictBadge } from "@/components/VerdictBadge";
import { checkTitle } from "@/components/VerifyReportView";
import { ApiError, api } from "@/lib/api";
import { formatInt, formatVnd } from "@/lib/format";
import type { Assumptions, ContextResult, ContextStage } from "@/lib/types";

type Variant = { name: string; rule_changes: unknown[] };
type Side = "A" | "B";

const CUSTOM = -1;
const ROWS: { key: "A" | "B" | "routed"; label: string }[] = [
  { key: "A", label: "Chỉ dùng A" },
  { key: "B", label: "Chỉ dùng B" },
  { key: "routed", label: "Kết hợp theo điều kiện" },
];

/** Kết quả một giai đoạn dữ liệu (ngày 1–4 để chọn điều kiện, ngày 5–6 để kiểm tra). Mọi con số do hệ thống tính. */
function Stage({ id, title, stage, names }: { id: string; title: string; stage: ContextStage; names: Record<Side, string> }) {
  const capId = `${id}-cap`;
  return (
    <div className="space-y-3">
      <div tabIndex={0} role="region" aria-labelledby={capId} className="table-wrap">
        <table className="data-table min-w-[640px]">
          <caption id={capId} className="font-semibold text-foreground!">
            {title}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky-col">Cách dùng</th>
              <th scope="col" className="n">Tổn thất ròng</th>
              <th scope="col" className="n">Lọt gian lận</th>
              <th scope="col" className="n">Giao dịch thật bị giữ nhầm</th>
              <th scope="col" className="n">Bị chặn nhầm</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(({ key, label }) => {
              const row = stage[key];
              if (!row) return null;
              const routed = key === "routed";
              return (
                <tr key={key} className={routed ? "font-semibold" : undefined}>
                  <th scope="row" className="sticky-col text-left">
                    <span className="block">{label}</span>
                    {!routed && <span className="block text-xs font-normal text-muted">{names[key as Side]}</span>}
                  </th>
                  <td className="n">{formatVnd(row.l_net)}</td>
                  <td className="n">{formatVnd(row.fn_loss)}</td>
                  <td className="n">{formatInt(row.fp_hold)}</td>
                  <td className="n">{formatInt(row.fp_block)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {stage.gain !== undefined && (
        <p className={`num text-sm ${stage.gain > 0 ? "text-pass" : "text-muted"}`}>
          {stage.gain > 0
            ? `Kết hợp giảm ${formatVnd(stage.gain)} so với phương án đơn tốt nhất.`
            : stage.gain === 0
              ? "Kết hợp không giảm tổn thất so với phương án đơn tốt nhất."
              : `Kết hợp tăng ${formatVnd(-stage.gain)} so với phương án đơn tốt nhất.`}
        </p>
      )}
      {stage.branches && (
        <ul className="space-y-1 text-[0.8125rem] leading-5 text-muted">
          {stage.branches.map((b, i) => (
            <li key={i} className="num">
              {i === 0 ? "Giao dịch thỏa điều kiện" : "Giao dịch còn lại"}: {formatInt(b.total)}, trong đó {formatInt(b.different)} giao dịch A
              và B quyết định khác nhau · tổn thất nếu dùng A {formatVnd(b.A.l_net)}, nếu dùng B {formatVnd(b.B.l_net)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Kết hợp hai phương án theo một điều kiện (docs/11): "nếu điều kiện đúng thì dùng B, còn lại dùng A".
 * Điều kiện chọn trên ngày 1–4, chỉ đề xuất khi vẫn giảm tổn thất trên ngày 5–6; bộ kết hợp được Z3 kiểm chứng.
 * Nằm ở tab "Nâng cao" của màn So sánh: trên dữ liệu demo thường ra "giữ một phương án".
 */
export function ContextualCompare({ sid, variants, assumptions }: { sid: string; variants: Variant[]; assumptions: Assumptions }) {
  const router = useRouter();
  const uid = useId();
  const [choice, setChoice] = useState<[number, number]>([0, variants.length > 1 ? 1 : CUSTOM]);
  const [json, setJson] = useState<[string, string]>(["[]", "[]"]);
  const [result, setResult] = useState<ContextResult | null>(null);
  const [names, setNames] = useState<Record<Side, string>>({ A: "", B: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "run" | "propose">("");
  const inputs = JSON.stringify([variants, assumptions, choice, json]);
  const [submitted, setSubmitted] = useState("");
  // Kết quả chỉ hiện khi khớp đúng đầu vào hiện tại: đổi phương án/giả định thì phải tính lại trước khi gửi duyệt.
  const current = submitted === inputs;
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), [inputs]);

  const nameOf = (side: 0 | 1) => (choice[side] >= 0 ? variants[choice[side]]?.name : `Phương án ${"AB"[side]} tự nhập`) ?? "";

  function clear() {
    ctrl.current?.abort();
    setResult(null);
    setError("");
    setBusy("");
  }

  async function run() {
    clear();
    setSubmitted(inputs);
    const request = new AbortController();
    ctrl.current = request;
    setBusy("run");
    try {
      const pair = choice.map((index, side) => {
        if (index >= 0) return variants[index];
        let changes: unknown;
        try {
          changes = JSON.parse(json[side]);
        } catch {
          throw new Error(`JSON của phương án ${"AB"[side]} sai cú pháp — kiểm tra dấu ngoặc, dấu phẩy.`);
        }
        if (!Array.isArray(changes)) throw new Error(`Phương án ${"AB"[side]}: hãy nhập một danh sách (mảng) các thay đổi luật.`);
        return { name: nameOf(side as 0 | 1), rule_changes: changes };
      });
      setNames({ A: pair[0].name, B: pair[1].name });
      const data = await api.contextual(sid, pair, assumptions, request.signal);
      if (!request.signal.aborted) setResult(data);
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Không tìm được điều kiện.");
    } finally {
      if (ctrl.current === request) setBusy("");
    }
  }

  async function propose() {
    if (!result?.items || result.status !== "recommended") return;
    setBusy("propose");
    try {
      const cs = await api.createChangeSet(
        sid,
        result.items,
        `Kết hợp theo điều kiện từ màn So sánh: ${names.A} / ${names.B}`,
        assumptions,
        result.backtest_run_id,
      );
      router.push(`/s/${sid}/review?cs=${cs.id}`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Không tạo được đề xuất.");
      setBusy("");
    }
  }

  const sideName = (s?: Side) => (s ? `${s} (${names[s]})` : "");
  const verdictErrors = result?.verify?.checks.filter((c) => c.severity === "ERROR" || c.status === "UNKNOWN") ?? [];

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4">
      <div>
        <h2 id={`${uid}-title`} className="section-title">
          Kết hợp hai phương án theo điều kiện
        </h2>
        <p className="text-sm text-muted">Dùng A cho một phần giao dịch, B cho phần còn lại — chỉ đề xuất khi giảm được tổn thất.</p>
        <MoreText>
          <p>
            Hệ thống thử các điều kiện đơn giản (kênh, tuổi tài khoản nhận, số tiền, người nhận quen, thiết bị mới, giờ đêm). Điều kiện được
            chọn trên ngày 1–4, rồi chỉ được đề xuất nếu vẫn giảm tổn thất trên ngày 5–6. Bộ luật kết hợp được Z3 kiểm chứng: mỗi giao dịch
            nhận đúng kết quả của A hoặc của B.
          </p>
        </MoreText>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {([0, 1] as const).map((i) => {
          const id = `${uid}-side-${i}`;
          return (
            <div key={i} className="space-y-2">
              <label htmlFor={id} className="label">
                Phương án {"AB"[i]}
              </label>
              <select
                id={id}
                value={choice[i]}
                onChange={(e) => {
                  clear();
                  const next: [number, number] = [...choice];
                  next[i] = Number(e.target.value);
                  setChoice(next);
                }}
                className="field"
              >
                {variants.map((v, j) => (
                  <option key={j} value={j}>
                    {v.name}
                  </option>
                ))}
                <option value={CUSTOM}>Tự nhập thay đổi luật (JSON)</option>
              </select>
              {choice[i] === CUSTOM && (
                <>
                  <label htmlFor={`${id}-json`} className="sr-only">
                    Thay đổi luật của phương án {"AB"[i]} dạng JSON
                  </label>
                  <textarea
                    id={`${id}-json`}
                    rows={5}
                    spellCheck={false}
                    value={json[i]}
                    onChange={(e) => {
                      clear();
                      const next: [string, string] = [...json];
                      next[i] = e.target.value;
                      setJson(next);
                    }}
                    className="field field-mono bg-sunken"
                  />
                  <p className="text-xs text-muted">
                    Danh sách các thay đổi, mỗi mục dạng {"{"}“op”: “add” | “replace” | “retire”, “rule”: …{"}"} như khi gửi duyệt.
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary" disabled={busy !== "" && current} onClick={run}>
          {busy === "run" && current && <Spinner />}
          {busy === "run" && current ? "Đang tìm…" : result && current ? "Tìm lại" : "Tìm điều kiện kết hợp"}
        </button>
        {busy === "run" && current && <Busy label="Đang thử từng điều kiện và kiểm chứng bộ kết hợp…" hint="thường dưới 10 giây" />}
      </div>

      {current && error && (
        <Callout tone="fail" role="alert">
          {error}
        </Callout>
      )}

      {current && result && (
        <div className="space-y-4" role="status">
          {result.status === "recommended" ? (
            <Callout tone="pass" title="Nên kết hợp hai phương án">
              <p>{result.reason_vi}</p>
            </Callout>
          ) : result.status === "keep_single" ? (
            <Callout tone="info" title={`Nên giữ một phương án: ${(result.best ?? []).map((s) => sideName(s as Side)).join(" hoặc ")}`}>
              <p>{result.reason_vi}</p>
            </Callout>
          ) : (
            <Callout tone="warn" title="Chưa dùng được cách kết hợp này">
              <p>{result.reason_vi}</p>
            </Callout>
          )}

          {result.condition_vi && (
            <p className="text-[0.9375rem] leading-7">
              {result.status === "recommended" ? "Điều kiện đề xuất" : "Điều kiện tốt nhất đã thử"}:{" "}
              <strong>
                nếu {result.condition_vi} thì dùng {sideName(result.if_true)}, còn lại dùng {sideName(result.if_false)}
              </strong>
              .
            </p>
          )}

          {result.verify && (
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">Kiểm chứng (Z3):</span>
                <VerdictBadge verdict={result.verify.verdict} notes="hide" />
              </p>
              {verdictErrors.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-fail">
                  {verdictErrors.map((c, i) => (
                    <li key={i}>
                      <span className="font-medium">{checkTitle(c)}.</span> {c.message_vi}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result.stages && (
            <>
              <Stage id={`${uid}-val`} title="Kiểm tra trên ngày 5–6 (dữ liệu chưa dùng để chọn điều kiện)" stage={result.stages.validation} names={names} />
              <details className="group text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
                  <Icon name="chevron" className="size-3.5 transition-transform group-open:rotate-90" />
                  Số liệu ngày 1–4 dùng để chọn điều kiện
                </summary>
                <div className="pt-2">
                  <Stage id={`${uid}-train`} title="Ngày 1–4" stage={result.stages.train} names={names} />
                </div>
              </details>
            </>
          )}

          {result.status === "recommended" && (
            <button type="button" className="btn btn-primary btn-lg" disabled={busy !== ""} onClick={propose}>
              {busy === "propose" && <Spinner />}
              Gửi phương án kết hợp để duyệt
            </button>
          )}
        </div>
      )}
    </section>
  );
}
