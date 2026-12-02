"""Settings for the studio service, all from the environment (see studio/.env.example)."""

import os


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        'ALLOWED_ORIGINS',
        'https://visquery.com,https://www.visquery.com,http://localhost:3000,http://localhost:3101',
    ).split(',')
    if o.strip()
]
TRUST_PROXY = os.environ.get('TRUST_PROXY') == '1'

# One upload, in megabytes, and in decoded pixels (a 45 MP camera file is allowed in; work is capped below).
MAX_UPLOAD_MB = _int('STUDIO_MAX_UPLOAD_MB', 30)
MAX_PIXELS = _int('STUDIO_MAX_PIXELS', 50_000_000)
# Edge refinement runs on float images; above this many pixels the result is scaled down to fit,
# which keeps one job under about 1 GB of memory.
MAX_WORK_PIXELS = _int('STUDIO_MAX_WORK_PIXELS', 16_000_000)

# Heavy jobs that may run at once. Each uses one core; leave the rest for the API and the OS.
WORKERS = _int('STUDIO_WORKERS', 2)
# Requests allowed per address per 10 minutes.
RATE_LIMIT = _int('STUDIO_RATE_LIMIT', 60)

BATCH_MAX_FILES = _int('STUDIO_BATCH_MAX_FILES', 30)
BATCH_MAX_MB = _int('STUDIO_BATCH_MAX_MB', 200)
# Finished batch results are deleted this many seconds after they finish.
JOB_TTL = _int('STUDIO_JOB_TTL', 1800)
TMP_DIR = os.environ.get('STUDIO_TMP', '/tmp/studio')
