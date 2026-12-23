# Standalone page assets
These readable sources belong to this page, not the retiring Control-UI
injection tree. Keep the adjacent `assets.zip` synchronized: the existing
macOS theme hotfix only copies regular files directly in the page directory.
The service prefers the flat ZIP so an older nested copy cannot shadow a
hotfix. Fresh bundles include both. The route test verifies byte parity.

Regenerate after editing a JS or CSS file (run inside this assets directory):

```python
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
with ZipFile("../assets.zip", "w") as pack:
    for path in sorted(Path(".").iterdir()):
        if path.suffix not in (".js", ".css"):
            continue
        info = ZipInfo(path.name, date_time=(1980, 1, 1, 0, 0, 0))
        info.external_attr = 0o100644 << 16
        pack.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
```
