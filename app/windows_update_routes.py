"""Race only configured public release URLs. The updater owns trust and disk writes."""
import http.client
import json
import queue
import re
import threading
import time
import urllib.error

SAMPLE = 128 * 1024
SLOW_WINDOW = 30
SLOW_RATE = 100 * 1024
REQUEUE = 4 * 1024 * 1024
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
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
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


def signed_offer(updater, force, route, parse, version_key, verify):
    """All release channels use the same verified offer. Never fall back to unsigned API data."""
    if force or updater.latest is None or time.monotonic() - updater.last_checked >= 7200:
        selected, _ = check(updater, parse, version_key, verify)
        if not selected:
            return {"available": False, "supported": True, "currentVersion": updater.current_version,
                    "temporaryError": True, "allRoutes": True, "message": "暂时拿不到有效的更新清单，稍后再试。"}
        previous = updater.latest
        if (previous and previous.get("available") and
                version_key(previous["version"]) > version_key(selected.get("version", updater.current_version)) and
                version_key(previous["version"]) > version_key(updater.current_version)):
            selected = previous  # A lagging cache cannot roll a confirmed offer back.
        updater.last_checked = time.monotonic()
        updater.latest = selected
    return {**updater.latest, "route": route or "official", "allRoutes": True}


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

    for route, manifest, _ in race(updater.mirrors, read, 20, 3 if verify else .85, found):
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
    if total is not None and total != maximum:
        raise ValueError("response size differs from signed manifest")


def rank_sources(updater, metadata, size, preferred=None):
    """Time identical fixed-size ranges; never write sampled bytes to the update."""
    urls = [metadata["executableUrl"]]
    official = set()
    for route in updater.mirrors:
        url = route["asset"](metadata["version"], metadata["name"])
        urls.append(url)
        if route.get("official"):
            official.add(url)
    urls = list(dict.fromkeys(urls))[:10]
    if len(urls) < 2:
        return urls

    def chosen(url):
        return preferred in ("official", "mirror") and (url in official) == (preferred == "official")

    def sample(url):
        req = updater._request(url)
        req.add_header("Range", f"bytes=0-{SAMPLE - 1}")
        with updater.opener(req, timeout=10) as response:
            status = getattr(response, "status", None)
            headers = getattr(response, "headers", {}) or {}
            if "text/html" in headers.get("Content-Type", "").lower():
                return False
            if status == 206:
                match = re.fullmatch(rf"bytes 0-{SAMPLE - 1}/(\d+)", headers.get("Content-Range", ""))
                if not match or (size and int(match[1]) != size):
                    return False
            elif status != 200 or (size and headers.get("Content-Length") != str(size)):
                return False
            data = response.read(SAMPLE)
            return url if len(data) == SAMPLE and data.startswith(b"PK" if metadata["portable"] else b"MZ") else None

    speeds = {}
    def sufficient(url):
        return bool(url) and (not preferred or chosen(url))

    for url, ok, elapsed in race(urls, sample, 11, .45, sufficient):
        if ok == url:
            speeds[url] = elapsed
    # Keep failed probes as last resorts. A probe never authorizes installation.
    def priority(url):
        return url not in speeds, not chosen(url), speeds.get(url, float("inf"))
    return sorted(urls, key=priority)


def faster_resume(updater, alternatives, offset, size, rate):
    """Measure fresh throughput at the resume point. No Range support, no proactive switch."""
    end = min(size, offset + 4 * SAMPLE) - 1
    if end - offset < SAMPLE:
        return None

    def sample(url):
        req = updater._request(url)
        req.add_header("Range", f"bytes={offset}-{end}")
        started = time.monotonic()
        with updater.opener(req, timeout=5) as response:
            if (response.status != 206 or response.headers.get("Content-Range") != f"bytes {offset}-{end}/{size}"
                    or "text/html" in response.headers.get("Content-Type", "").lower()):
                return False
            length = end - offset + 1
            data = response.read(length)
            elapsed = max(.001, time.monotonic() - started)
            return len(data) == length and length / elapsed >= max(2 * rate, 1.5 * SLOW_RATE)

    for url, ok, _ in race(alternatives, sample, 6, 0, bool):
        if ok is True:
            return url


class SlowSource(Exception):
    pass


class ResumeUnsupported(ValueError):
    pass


def download(updater, metadata, destination, expected, progress, log, preferred=None):
    size = metadata.get("signedManifest", {}).get("assets", {}).get(metadata["name"], {}).get("size")
    if type(size) is not int or not 0 < size <= MAX_PACKAGE:
        raise ValueError("invalid signed package size")
    partial = destination.with_suffix(destination.suffix + ".download")
    if partial.is_file() and partial.stat().st_size >= size:
        if partial.stat().st_size == size and updater._file_hash(partial) == expected:
            partial.replace(destination)
            return
        partial.unlink()
    sources = rank_sources(updater, metadata, size, preferred)
    # One bounded pass; allow a clean retry if a corrupt prefix was resumed.
    last = None
    retried = False
    restart = None
    while sources or restart:
        if sources:
            url = sources.pop(0)
        else:
            url, restart = restart, None
        offset = partial.stat().st_size if partial.is_file() else 0
        began, baseline = time.monotonic(), 0

        def monitor(received, start):
            nonlocal began, baseline
            elapsed = time.monotonic() - began
            if elapsed < SLOW_WINDOW or not sources:
                return
            # Windows' monotonic clock can stand still for 16 ms.
            rate = (received - start - baseline) / max(elapsed, 0.001)
            if rate < SLOW_RATE:
                better = faster_resume(updater, sources, received, size, rate)
                if better:
                    sources.remove(better)
                    sources.insert(0, better)
                    raise SlowSource
            began, baseline = time.monotonic(), received - start

        try:
            updater._fetch(url, partial, size, progress=progress, mirror=True, monitor=monitor,
                           require_range=bool(offset and (sources or restart)))
            if partial.stat().st_size < size:
                raise ValueError("incomplete signed package")
            if updater._file_hash(partial) != expected:
                partial.unlink(missing_ok=True)
                if offset and not retried:
                    sources.insert(0, url)
                    retried = True
                raise ValueError("downloaded update checksum mismatch")
            partial.replace(destination)
            return
        except SlowSource:
            # A source leaves the queue once tried. No ping-pong on bursty links.
            log("updater", "slow download, resuming on a faster route")
        except ResumeUnsupported:
            # Try a clean download only after all resume-capable hosts failed.
            restart = restart or url
        except (OSError, ValueError, EOFError, http.client.HTTPException) as exc:
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
            # Proxies often cut long transfers. One that moved the file forward may resume later;
            # every requeue costs at least REQUEUE bytes of progress, so this still ends.
            if partial.is_file() and partial.stat().st_size - offset >= REQUEUE:
                sources.append(url)
            # Preserve an integrity error even if a later fallback is unreachable.
            if not isinstance(last, ValueError):
                last = exc
            log("updater", f"mirror failed ({type(exc).__name__}), switching download route")
    raise last
