#!/usr/bin/env python3
"""Install helper for the relay dashboard Paseo plugin (spec 2026-11-29-relay-dashboard R27, C39-C41).

T0 interface stub (ADR 067): T9 implements `run` and `main`.
"""
from __future__ import annotations

import os
import subprocess
import sys
from typing import Mapping

PLUGIN_ID = "nohdol-relay-dashboard"
INSTALL_COMMAND: list[str] | None = None


def run(argv: list[str], env: Mapping[str, str]) -> subprocess.CompletedProcess[str]:
    raise NotImplementedError("C39-C41")


def main(argv: list[str] | None = None, *, platform: str = sys.platform,
         environ: Mapping[str, str] = os.environ) -> int:
    raise NotImplementedError("C39-C41")


if __name__ == "__main__":
    sys.exit(main())
