"""Ghi sẵn kết quả AI cho các câu mẫu của guided tour vào data/seed/ai_cache.json (docs/05 mục 1, T5.3).

Khi API LLM lỗi / hết hạn mức / chưa có key, câu mẫu vẫn chạy bằng kết quả đã lưu (UI gắn nhãn "kết quả đã lưu").
Chỉ ghi output do LLM thật trả về và đã qua JSON Schema + validator VC-01 — không bao giờ viết tay output AI.

Chạy từ gốc repo khi có LLM_API_KEY, LLM_MODEL:
    services/api/.venv/bin/python eval/build_ai_cache.py
Khóa cache phụ thuộc phiên bản prompt, Policy Pack seed và bộ luật seed → đổi một trong ba thì chạy lại.
"""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "api"))

from app.ai.client import LLMError, get_client  # noqa: E402
from app.ai.schemas import compile_schema  # noqa: E402
from app.ai.tasks import AI_CACHE_FILE, COMPILE_VERSION, _evaluate, build_system_prompt, build_user_message, cache_key  # noqa: E402
from app.data.loader import seed_pack, seed_path, seed_rules  # noqa: E402

# Phải trùng từng chữ với DEMO1 và SUGGESTIONS trong apps/web/components/StudioView.tsx (có test kiểm).
SAMPLES = [
    "Để giảm phiền hà cho khách thân thiết: tài khoản trên 1 năm, chuyển cho người nhận quen thì không cần xác thực thêm.",
    # Demo 1, phần 2: lỗ hổng mà 6 ngày dữ liệu không có giao dịch nào rơi vào → chỉ kiểm chứng hình thức bắt được.
    "Thanh toán QR cho merchant đã xác minh thì miễn xác thực thêm.",
    "Tài khoản mới dưới 7 ngày nhận tiền từ 5 người trong 1 giờ rồi chuyển đi gần hết thì giữ lại 2 phút.",
    "Chuyển tiền từ 5 triệu trở lên lúc nửa đêm cho tài khoản nhận mới mở dưới 3 ngày thì gắn cờ giám sát.",
    "Thanh toán QR cho merchant đã xác minh dưới 500 nghìn thì miễn xác thực thêm.",
]


def build_cache(client, samples: list[str] = SAMPLES) -> tuple[dict, list[str]]:
    """Gọi LLM cho từng câu mẫu (tối đa 2 lần như pipeline thật) → (cache, câu không ghi được)."""
    pack, rules = seed_pack(), seed_rules()
    system = build_system_prompt(pack, rules)
    schema = compile_schema(list(pack["params"]))
    cache: dict = {}
    failed: list[str] = []
    for text in samples:
        errors: list[str] = []
        saved = False
        for _ in (1, 2):
            try:
                res = client.complete_json(system, build_user_message(text, errors or None), schema, "rf_compile")
            except LLMError:
                break
            out, _rule, errors = _evaluate(res.data, pack, "DRAFT-0001", "cache")
            if out is not None and not errors:
                cache[cache_key(text, pack, rules)] = res.data
                saved = True
                break
        if not saved:
            failed.append(text)
    cache["_meta"] = {"task": "compile", "prompt_version": COMPILE_VERSION, "pack_version": pack["version"],
                      "model": getattr(client, "model", "?"), "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
                      "samples": len(samples) - len(failed)}
    return cache, failed


# Phải trùng từng chữ với SAMPLE trong apps/web/components/SopImport.tsx (có test kiểm).
SOP_SAMPLE = """Quy trình kiểm soát chuyển tiền (bản nháp):
1. Tài khoản nhận mở dưới 14 ngày mà nhận tiền từ 3 người khác nhau trở lên trong 60 phút thì giữ lại 2 phút để xác minh.
2. Khách đã dùng ví trên 2 năm chuyển cho người thân quen thì không cần xác thực thêm để giảm phiền hà.
3. Tài khoản ngủ đông trên 90 ngày đăng nhập thiết bị mới rồi rút tiền thì yêu cầu sinh trắc học.
4. Thanh toán QR dưới 300 nghìn cho merchant đã xác minh thì cho qua."""


def build_compile_many_entry(client) -> tuple[str, dict] | None:
    """Kết quả biên dịch nhiều luật cho đoạn quy trình mẫu (màn Bộ luật) → (khóa, output)."""
    from app.ai import compile_many_task as cm

    pack, rules = seed_pack(), seed_rules()
    errors: list[str] = []
    for _ in (1, 2):
        try:
            res = client.complete_json(cm.build_system(pack, rules), cm.build_user(SOP_SAMPLE, errors or None),
                                       cm.schema(list(pack["params"])), "rf_compile_many")
        except LLMError:
            return None
        out, clean, errors = cm.evaluate(res.data, pack, 1, "cache")
        if out is not None and out.status == "OK" and clean and not errors:
            return cm.cache_key(SOP_SAMPLE, pack, rules), res.data
    return None


def build_redteam_entry(client) -> tuple[str, dict] | None:
    """Đề xuất red team của AI cho bộ luật seed (như POST /redteam lần đầu của một phiên mới) → (khóa, output)."""
    from app.ai.redteam_task import active_ids, build_system as rt_system, build_user as rt_user, cache_key as rt_key, evaluate, redteam_schema
    from app.backtest.redteam import LIBRARY, TacticParams, run_tactic

    pack, rules = seed_pack(), seed_rules()
    library = [{"name": t["name"], "params": t["params"], "result": run_tactic(TacticParams(**t["params"]), rules, pack)}
               for t in LIBRARY]
    errors: list[str] = []
    for _ in (1, 2):
        try:
            res = client.complete_json(rt_system(), rt_user(rules, pack, library, errors or None), redteam_schema(), "rf_redteam")
        except LLMError:
            return None
        tactics, errors = evaluate(res.data, active_ids(rules))
        if tactics and not errors:
            return rt_key(rules, pack), res.data
    return None


def main() -> int:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--extras-only", "--redteam-only", dest="extras_only", action="store_true",
                    help="Chỉ thêm/cập nhật red team và đoạn quy trình mẫu, giữ nguyên cache câu mẫu")
    args = ap.parse_args()
    client = get_client()
    if not client.available:
        print("Chưa có LLM_API_KEY/LLM_MODEL — không ghi cache (không bao giờ viết tay output AI).")
        return 1
    out = seed_path(AI_CACHE_FILE)
    failed: list[str] = []
    if args.extras_only:
        cache = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    else:
        cache, failed = build_cache(client)
        print(f"Đã ghi {cache['_meta']['samples']}/{len(SAMPLES)} câu mẫu.")
    cm = build_compile_many_entry(client)
    if cm is None:
        failed.append("đoạn quy trình mẫu (nhiều luật)")
    else:
        cache[cm[0]] = cm[1]
        print(f"Đã ghi đoạn quy trình mẫu ({len(cm[1].get('rules', []))} luật).")
    rt = build_redteam_entry(client)
    if rt is None:
        failed.append("red team (bộ luật seed)")
    else:
        cache[rt[0]] = rt[1]
        cache["_meta_redteam"] = {"task": "redteam", "model": getattr(client, "model", "?"),
                                  "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
                                  "tactics": len(rt[1].get("tactics", []))}
        print(f"Đã ghi đề xuất red team ({len(rt[1].get('tactics', []))} thủ đoạn).")
    out.write_text(json.dumps(cache, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"→ {out.relative_to(ROOT)}")
    for text in failed:
        print(f"  ✗ không ghi được: {text}")
    return 0 if not failed else 2


if __name__ == "__main__":
    raise SystemExit(main())
