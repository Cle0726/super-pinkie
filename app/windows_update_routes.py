"""Race only configured public release URLs. The updater owns trust and disk writes."""
import http.client
import json
import queue
import re
import threading
import time
import urllib.error

SAMPLE = 128 * 1024
MAX_PACKAGE = 2 * 1024 ** 3
# Bound outstanding work even if the OS resolver ignores the socket timeout.
_slots = threading.BoundedSemaphore(24)


def race(items, probe, budget, grace, usable):
    results = queue.Queue()
    deadline = time.monotonic() + budget

    def work(item):
        started = time.monotonic()
        try:
            value = probe(item)
        except Exception as exc:
            value = exc
        finally:
            _slots.release()
        results.put((item, value, time.monotonic() - started))

    count = 0
    for item in items[:10]:
        if _slots.acquire(blocking=False):
            threading.Thread(target=work, args=(item,), daemon=True).start()
            count += 1
    for _ in range(count):
        try:
            item, value, elapsed = results.get(timeout=max(0, deadline - time.monotonic()))
        except queue.Empty:
            break
        yield item, value, elapsed
        if not isinstance(value, Exception) and usable(value):
            deadline = min(deadline, time.monotonic() + grace)


def check(updater, parse, version_key, verify):
    result, missing = select_manifest(updater, parse, version_key, verify)
    # One more chance on transient network errors, not on a valid "up to date".
    if verify and result is None and not missing:
        result, missing = select_manifest(updater, parse, version_key, verify)
    return result, missing


def select_manifest(updater, parse, version_key, verify):
    """Ignore malformed/unsigned replies and prefer the newest confirmed version."""
    missing = False
    verified = {}
    best = None
    current = version_key(updater.current_version)

    def read(route):
        return json.loads(updater._read(route["manifest"], 256 * 1024, timeout=16).decode("utf-8-sig"))

    # Do not let an early stale or bogus reply shorten the deadline.
    def found(_):
        return best is not None and best[0] > current

    for route, manifest, _ in race(updater.mirrors, read, 20, .85, found):
        if isinstance(manifest, Exception):
            missing |= isinstance(manifest, urllib.error.HTTPError) and manifest.code == 404
            continue
        if not isinstance(manifest, dict) or not manifest.get("version"):
            continue
        try:
            selected = parse(manifest, "0", route["asset"], portable=updater.portable)
            if not selected:
                continue
            if verify:
                key = json.dumps(manifest, sort_keys=True)
                if key not in verified:
                    verified[key] = verify(updater.resource_root, manifest, selected["name"], selected["sha256"])
                if not verified[key]:
                    continue
            version = version_key(selected["version"])
            if verify:
                size = manifest["assets"][selected["name"]].get("size")
                if type(size) is not int or not 0 < size <= MAX_PACKAGE:
                    continue
        except (TypeError, ValueError, RecursionError):
            continue
        if best is None or version > best[0]:
            best = version, {**selected, "signedManifest": manifest, "route": "mirror", "mirror": route["label"]}
    if best and best[0] <= current:
        return {"available": False, "supported": True, "route": "mirror", "currentVersion": updater.current_version}, missing
    return best[1] if best else None, missing


def validate_response(status, headers, declared, match, maximum):
    if status not in (None, 200, 206):
        raise ValueError("unexpected mirror status")
    if headers and "text/html" in headers.get("Content-Type", "").lower():
        raise ValueError("mirror returned HTML instead of an update")
    if status == 206:
        if not match or match[3] == "*" or int(match[2]) >= int(match[3]) or int(match[2]) < int(match[1]):
            raise ValueError("invalid update range")
        if declared is not None and declared != int(match[2]) - int(match[1]) + 1:
            raise ValueError("range length mismatch")
    total = int(match[3]) if status == 206 else declared
    if maximum < MAX_PACKAGE and total is not None and total != maximum:
        raise ValueError("response size differs from signed manifest")


def rank_sources(updater, metadata, size):
    """Time identical fixed-size ranges; never write sampled bytes to the update."""
    urls = [metadata["executableUrl"]]
    urls.extend(route["asset"](metadata["version"], metadata["name"]) for route in updater.mirrors)
    urls = list(dict.fromkeys(urls))[:10]
    if len(urls) < 2:
        return urls

    def sample(url):
        req = updater._request(url)
        req.add_header("Range", f"bytes=0-{SAMPLE - 1}")
        with updater.opener(req, timeout=10) as response:
            status = getattr(response, "status", None)
            headers = getattr(response, "headers", {}) or {}
            if status == 206:
                match = re.fullmatch(rf"bytes 0-{SAMPLE - 1}/(\d+)", headers.get("Content-Range", ""))
                if not match or (size and int(match[1]) != size):
                    return False
            elif status != 200 or (size and headers.get("Content-Length") != str(size)):
                return False
            data = response.read(SAMPLE)
            return len(data) == SAMPLE and data.startswith(b"PK" if metadata["portable"] else b"MZ")

    speeds = {}
    for url, ok, elapsed in race(urls, sample, 11, .45, bool):
        if ok is True:
            speeds[url] = elapsed
    # Keep non-Range servers as last resorts. A probe never authorizes installation.
    return sorted(urls, key=lambda url: speeds.get(url, float("inf")))


def download(updater, metadata, destination, expected, progress, log):
    size = metadata.get("signedManifest", {}).get("assets", {}).get(metadata["name"], {}).get("size")
    if type(size) is not int or not 0 < size <= MAX_PACKAGE:
        raise ValueError("invalid signed package size")
    partial = destination.with_suffix(destination.suffix + ".download")
    if partial.is_file() and partial.stat().st_size >= size:
        if partial.stat().st_size == size and updater._file_hash(partial) == expected:
            partial.replace(destination)
            return
        partial.unlink()
    sources = rank_sources(updater, metadata, size)
    # One bounded pass; allow a clean retry if a corrupt prefix was resumed.
    last = None
    retried = False
    for url in sources:
        resumed = partial.is_file() and partial.stat().st_size > 0
        try:
            updater._fetch(url, partial, size, progress=progress, mirror=True)
            if partial.stat().st_size < size:
                raise ValueError("incomplete signed package")
            if updater._file_hash(partial) != expected:
                partial.unlink(missing_ok=True)
                if resumed and not retried:
                    sources.append(url)
                    retried = True
                raise ValueError("downloaded update checksum mismatch")
            partial.replace(destination)
            return
        except (OSError, ValueError, EOFError, http.client.HTTPException) as exc:
            last = exc
            if isinstance(exc, urllib.error.HTTPError) and exc.code == 416:
                partial.unlink(missing_ok=True)
            log("updater", f"mirror failed ({type(exc).__name__}), switching download route")
    raise last
