"use client";

import { useId, useRef, useState } from "react";

import { Callout } from "@/components/Callout";
import { DisclosurePanel } from "@/components/DisclosurePanel";
import { ApiError, api } from "@/lib/api";
import { DECISION_VI, formatInt, formatVnd } from "@/lib/format";
import type { DatasetResponse, Decision } from "@/lib/types";

const MAX_BYTES = 2 * 1024 * 1024;
const DECISION_ORDER: Decision[] = ["ALLOW", "MONITOR", "HOLD", "BLOCK"];

/** FR-S10: chạy bộ luật đang có trên CSV giao dịch của người dùng (giữ trong bộ nhớ phiên, không lưu lâu). */
export function DatasetUpload({ sid }: { sid: string }) {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<DatasetResponse | null>(null);
  const [busy, setBusy] = useState<"" | "upload" | "run" | "delete">("");
  const [error, setError] = useState<{ msg: string; details: string[] } | null>(null);

  async function act(kind: "upload" | "run" | "delete") {
    setError(null);
    const file = fileRef.current?.files?.[0];
    if (kind === "upload") {
      if (!file) return setError({ msg: "Chọn một file CSV trước.", details: [] });
      if (file.size > MAX_BYTES) return setError({ msg: "File quá lớn (tối đa 2 MB, khoảng 20.000 dòng).", details: [] });
    }
    setBusy(kind);
    try {
      if (kind === "delete") {
        await api.deleteDataset(sid);
        setData(null);
        if (fileRef.current) fileRef.current.value = "";
      } else {
        setData(kind === "upload" ? await api.uploadDataset(sid, file as File) : await api.runDataset(sid));
      }
    } catch (e) {
      const details = (e instanceof ApiError && (e.details as { errors?: string[] } | undefined)?.errors) || [];
      setError({ msg: e instanceof ApiError ? e.message : "Không xử lý được file.", details });
    } finally {
      setBusy("");
    }
  }

  const r = data?.result;
  const m = r?.metrics;
  const violations = r?.compliance_exposure.filter((e) => e.count > 0) ?? [];

  return (
    <DisclosurePanel
      title="Chạy bộ luật trên dữ liệu của bạn (CSV)"
      summary="Tải file giao dịch để xem bộ luật hiện tại xử lý thế nào và có giao dịch nào vi phạm quy định."
    >
      <div>
        <p className="section-lede">
          Tải file giao dịch đã có các cột đặc trưng (như file mẫu) để xem bộ luật hiện tại quyết định thế nào, có giao dịch nào đi qua mà không đáp ứng quy
          định bắt buộc không; có cột <span className="font-mono">label</span> thì tính thêm tổn thất ròng. Tối đa 2 MB. Dữ liệu chỉ giữ trong bộ nhớ của phiên,
          không lưu lâu.
        </p>
      </div>

      <Callout tone="warn" title="Sandbox công khai">
        <p>Chỉ tải dữ liệu tổng hợp hoặc đã ẩn danh — không tải số điện thoại, tên hay dữ liệu thật của khách hàng.</p>
      </Callout>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor={`${uid}-f`} className="label block">
            File CSV (UTF-8)
          </label>
          <input id={`${uid}-f`} ref={fileRef} type="file" accept=".csv,text/csv" className="block text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground" />
        </div>
        <button type="button" className="btn btn-primary" disabled={busy !== ""} onClick={() => act("upload")}>
          {busy === "upload" ? "Đang kiểm và chạy…" : "Tải lên và chạy"}
        </button>
        <a href={api.datasetTemplateUrl} className="link text-sm" download>
          Tải file mẫu
        </a>
      </div>

      {error && (
        <Callout tone="fail" role="alert" title={error.msg}>
          {error.details.slice(0, 8).map((d) => (
            <p key={d}>• {d}</p>
          ))}
          {error.details.length > 8 && <p>… và {error.details.length - 8} lỗi khác.</p>}
        </Callout>
      )}

      {data && r && (
        <div className="space-y-4" aria-live="polite">
          <p className="text-sm text-muted">
            {formatInt(data.dataset.rows)} giao dịch · tổng {formatVnd(data.dataset.amount_total)} ·{" "}
            {data.dataset.labeled ? "có nhãn gian lận" : "không có nhãn (không tính tổn thất)"} · hệ thống tính trong {formatInt(r.ms)} ms
          </p>

          <Callout
            tone={violations.length ? "fail" : "pass"}
            title={violations.length ? "Có giao dịch đi qua mà không đáp ứng quy định bắt buộc" : "Không giao dịch nào vi phạm quy định bắt buộc với bộ luật hiện tại"}
          >
            {violations.map((v) => (
              <p key={v.invariant} className="num">
                <span className="font-mono font-semibold">{v.invariant}</span>: {formatInt(v.count)} giao dịch · {formatVnd(v.amount_sum)}
              </p>
            ))}
          </Callout>

          {m && (
            <dl className="grid gap-3 sm:grid-cols-4">
              {[
                ["Tổn thất ròng", formatVnd(m.l_net)],
                ["Tiền gian lận lọt", `${formatVnd(m.fn_loss)}`],
                ["Giao dịch thật bị giữ/chặn", formatInt(m.fp_hold + m.fp_block)],
                ["Giao dịch thật phải sinh trắc học", formatInt(m.friction_biometric)],
              ].map(([k, v]) => (
                <div key={k} className="well p-3">
                  <dt className="label">{k}</dt>
                  <dd className="num mt-0.5 text-lg font-semibold whitespace-nowrap">{v}</dd>
                </div>
              ))}
            </dl>
          )}

          <div className="space-y-1.5">
            <p className="label">Quyết định của bộ luật</p>
            <ul className="flex flex-wrap gap-1.5">
              {DECISION_ORDER.map((d) => (
                <li key={d} className="chip num font-normal">
                  {DECISION_VI[d]}: <span className="font-semibold">{formatInt(r.decisions[d] ?? 0)}</span>
                </li>
              ))}
            </ul>
          </div>

          {r.rules_hit.length > 0 && (
            <div className="space-y-1.5">
              <p className="label">Luật khớp nhiều nhất</p>
              <ul className="flex flex-wrap gap-1.5">
                {r.rules_hit.slice(0, 10).map((h) => (
                  <li key={h.rule_id} className="chip num font-normal">
                    <span className="font-mono font-semibold">{h.rule_id}</span> {formatInt(h.count)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== ""} onClick={() => act("run")}>
              {busy === "run" ? "Đang chạy…" : "Chạy lại với bộ luật hiện tại"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== ""} onClick={() => act("delete")}>
              Xóa dữ liệu khỏi phiên
            </button>
          </div>
        </div>
      )}
    </DisclosurePanel>
  );
}
