import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { formatInt, formatVnd } from "@/lib/format";
import type { Assumptions, ContextResult, ContextStage } from "@/lib/types";

type Variant = { name: string; rule_changes: unknown[] };

function Stage({ title, stage }: { title: string; stage: ContextStage }) {
  return <div className="space-y-2">
    <h3 className="font-semibold">{title}</h3>
    <div className="table-wrap"><table>
      <thead><tr>{["Bộ luật", "Tổn thất ròng", "Gian lận lọt", "Giữ nhầm", "Chặn nhầm"].map(x => <th key={x}>{x}</th>)}</tr></thead>
      <tbody>{(["A", "B", "routed"] as const).map(key => {
        const row = stage[key];
        return row && <tr key={key}><th>{key === "routed" ? "Điều phối" : key}</th>
          <td>{formatVnd(row.l_net)}</td><td>{formatVnd(row.fn_loss)}</td><td>{row.fp_hold}</td><td>{row.fp_block}</td></tr>;
      })}</tbody>
    </table></div>
    {stage.gain !== undefined && <p>Chênh lệch có lợi so với bộ đơn tốt nhất: {formatVnd(stage.gain)}.</p>}
    {stage.branches?.map((b, i) => <p key={i}>{i ? "Nhánh còn lại" : "Nhánh đúng điều kiện"} có {formatInt(b.total)} giao dịch, trong đó {formatInt(b.different)} giao dịch có quyết định khác nhau. Tổn thất ròng nếu dùng A là {formatVnd(b.A.l_net)}, nếu dùng B là {formatVnd(b.B.l_net)}.</p>)}
  </div>;
}

export function ContextualCompare({ sid, variants, assumptions }: { sid: string; variants: Variant[]; assumptions: Assumptions }) {
  const router = useRouter();
  const [choice, setChoice] = useState([0, variants.length > 1 ? 1 : -1]);
  const [json, setJson] = useState(["[]", "[]"]);
  const [result, setResult] = useState<ContextResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputs = JSON.stringify([variants, assumptions, choice, json]);
  const [submitted, setSubmitted] = useState("");
  const current = submitted === inputs;
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), [inputs]);
  function clear() {
    ctrl.current?.abort();
    setResult(null);
    setError("");
    setBusy(false);
  }
  async function run() {
    clear();
    setSubmitted(inputs);
    const request = new AbortController();
    ctrl.current = request;
    setBusy(true);
    try {
      const pair = choice.map((index, side) => {
        if (index >= 0) return variants[index];
        let changes: unknown;
        try { changes = JSON.parse(json[side]); } catch { throw new Error("JSON thay đổi luật sai cú pháp."); }
        if (!Array.isArray(changes)) throw new Error("Hãy nhập một mảng rule_changes.");
        return { name: `Bộ ${"AB"[side]} tùy chỉnh`, rule_changes: changes };
      });
      const data = await api.contextual(sid, pair, assumptions, request.signal);
      if (!request.signal.aborted) setResult(data);
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Tìm điều kiện thất bại.");
    } finally { if (ctrl.current === request) setBusy(false); }
  }
  async function propose() {
    if (!result?.items || result.status !== "recommended") return;
    setBusy(true);
    try {
      const cs = await api.createChangeSet(sid, result.items, "Chọn bộ luật theo ngữ cảnh", assumptions, result.backtest_run_id);
      router.push(`/s/${sid}/review?cs=${cs.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Không tạo được đề xuất."); }
    finally { setBusy(false); }
  }
  return <section className="panel space-y-4 p-4 sm:p-5">
    <h2 className="section-title">Chọn bộ luật theo ngữ cảnh</h2>
    <div className="grid gap-3 sm:grid-cols-2">{choice.map((value, i) => <div key={i}>
      <label className="label">Bộ {"AB"[i]} <select value={value} onChange={e => {
        clear(); setChoice(choice.map((v, k) => i === k ? Number(e.target.value) : v));
      }}>
        {variants.map((v, j) => <option key={j} value={j}>{v.name}</option>)}
        <option value={-1}>Nhập các thay đổi bằng JSON</option>
      </select></label>
      {value === -1 && <label className="label">Mảng rule_changes<textarea value={json[i]} onChange={e => {
        clear(); setJson(json.map((v, k) => i === k ? e.target.value : v));
      }} /></label>}
    </div>)}</div>
    <button className="btn btn-secondary" disabled={busy && current} onClick={run}>{busy && current ? "Đang xử lý…" : "Tìm điều kiện chọn bộ luật"}</button>
    {current && error && <p role="alert">{error}</p>}
    {current && result && <div className="space-y-4" role="status">
      <p>{result.reason_vi} {result.status === "keep_single" && `Bộ đơn tốt nhất: ${result.best?.join(", ")}.`}</p>
      {result.condition_vi && <p>Nếu {result.condition_vi} thì dùng bộ {result.if_true}, còn lại dùng bộ {result.if_false}.</p>}
      {result.verify && <div><p>Kết quả kiểm chứng {result.verify.verdict}</p>
        {result.verify.checks.filter(check => check.severity === "ERROR" || check.status === "UNKNOWN").map((check, i) =>
          <p key={i}>{check.code} · {check.message_vi}</p>)}</div>}
      {result.stages && <><Stage title="Đánh giá ngày 5–6" stage={result.stages.validation} />
        <details><summary>Dữ liệu chọn điều kiện ngày 1–4</summary><Stage title="Ngày 1–4" stage={result.stages.train} /></details></>}
      {result.status === "recommended" && <button className="btn btn-primary" disabled={busy} onClick={propose}>Gửi bộ luật điều phối để duyệt</button>}
    </div>}
  </section>;
}
