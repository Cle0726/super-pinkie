"""用产品打包器生成隔离回放入口，不安装到桌面客户端。"""
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'tools/ui-parity'))
import bundle

site = Path(sys.argv[1]).resolve()
files = bundle.source_files(root)
stamped = bundle.stamped_sources(root, files)
html = bundle.normalize_index((site / 'index.html').read_text(encoding='utf-8'), root, files, site, stamped)
(site / 'smooth.html').write_text(html, encoding='utf-8')
(site / bundle.ASSET_MANIFEST_JS).write_bytes(stamped[0][bundle.ASSET_MANIFEST_JS])
