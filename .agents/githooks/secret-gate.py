import re
PATTERNS = [
    ("개인키 블록", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY")),
    ("AWS Access Key ID", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("GitHub 토큰", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("GitHub fine-grained 토큰", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b")),
    ("Slack 토큰", re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}")),
    ("Google API 키", re.compile(r"\bAIza[0-9A-Za-z_-]{35}")),
    ("Stripe 키", re.compile(r"\b[sr]k_(?:live|test)_[0-9a-zA-Z]{20,}\b")),
    ("OpenAI/Anthropic 계열 키", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}")),
]
