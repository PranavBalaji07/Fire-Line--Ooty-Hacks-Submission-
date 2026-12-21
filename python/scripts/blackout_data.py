#!/usr/bin/env python
"""Run bo-1 audit and bo-2 cleaning + export for PS1 The Blackout: Wind Shift.

Usage (from repo root):
  python/.venv/Scripts/python.exe python/scripts/blackout_data.py --config python/configs/blackout.yaml
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import yaml

# Allow running directly as a script from repo root
PY_ROOT = Path(__file__).resolve().parent.parent
if str(PY_ROOT) not in sys.path:
    sys.path.insert(0, str(PY_ROOT))

from fireline_data.blackout.clean import clean_blackout_all
from fireline_data.blackout.export import export_blackout_contracts
from fireline_data.blackout.ingest import load_blackout_raw
from fireline_data.blackout.quality import write_audit_and_quality

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("blackout_data")


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit, clean, and export PS1 Blackout dataset.")
    parser.add_argument("--config", type=Path, default=Path("python/configs/blackout.yaml"))
    args = parser.parse_args()

    cfg = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    raw_dir = Path(cfg["raw_dir"])
    export_dir = Path(cfg["export_dir"])
    blackout_dir = Path(cfg["blackout_export_dir"])
    report_dir = Path(cfg["report_dir"])
    docs_dir = Path(cfg["docs_dir"])
    generated_at = str(cfg["generated_at"])

    log.info("Loading raw Blackout datasets from %s", raw_dir)
    raw = load_blackout_raw(raw_dir)

    log.info("Cleaning all Blackout datasets (immutable copies, boolean flags)")
    cleaned = clean_blackout_all(raw, cfg.get("cleaning"))

    log.info("Writing audit and data quality reports to %s and %s", report_dir, docs_dir)
    dq_doc = write_audit_and_quality(raw, cleaned, report_dir, docs_dir, generated_at)
    # Keep top-level reports/data_quality.json synced so the dashboard Data quality panel reflects real data
    top_dq = report_dir.parent / "data_quality.json"
    top_dq.write_text((report_dir / "data_quality.json").read_text(encoding="utf-8"), encoding="utf-8")

    log.info("Exporting deterministic contracts to %s and %s", export_dir, blackout_dir)
    summary = export_blackout_contracts(raw, cleaned, dq_doc, cfg, export_dir, blackout_dir)

    log.info("Completed bo-1 / bo-2 export: %s", summary)
    for k, s in cleaned.stats.items():
        log.info(
            "  %s: rows %d -> %d | missing %d -> %d | dupes %d | outliers %d | imputed %d",
            k, s.rows_before, s.rows_after, s.missing_before, s.missing_after,
            s.duplicates_removed, s.outliers_flagged, s.values_imputed,
        )


if __name__ == "__main__":
    main()
