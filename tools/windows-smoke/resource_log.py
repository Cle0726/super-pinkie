"""Diagnostic only: machine memory, disk and per-process use every two seconds."""
import json
import threading
import time

import psutil


class ResourceLog(threading.Thread):
    def __init__(self, path, every=2.0):
        super().__init__(daemon=True)
        self.path, self.every, self.halt = path, every, threading.Event()

    def run(self):
        last, disk0, t0 = {}, psutil.disk_io_counters(), time.monotonic()
        with self.path.open("a", encoding="utf-8") as handle:
            while not self.halt.wait(self.every):
                now, rows, group = {}, [], {}
                for proc in psutil.process_iter(["pid", "name"]):
                    try:
                        with proc.oneshot():
                            cpu, mem, io = sum(proc.cpu_times()[:2]), proc.memory_info(), proc.io_counters()
                    except (psutil.Error, OSError):
                        continue
                    now[proc.pid] = (cpu, io.read_bytes + io.write_bytes, mem.num_page_faults)
                    old = last.get(proc.pid, now[proc.pid])
                    name = proc.info["name"]
                    entry = group.setdefault(name, [0, 0, 0, 0, 0, 0])
                    for index, value in enumerate((1, cpu - old[0], mem.rss >> 20, mem.private >> 20,
                                                   (now[proc.pid][1] - old[1]) >> 20, mem.num_page_faults - old[2])):
                        entry[index] += value
                last = now
                disk, t, memory, swap = psutil.disk_io_counters(), time.monotonic(), psutil.virtual_memory(), psutil.swap_memory()
                handle.write(json.dumps({
                    "t": round(time.time(), 1), "dt": round(t - t0, 1), "cpu": psutil.cpu_percent(),
                    "free_mb": memory.available >> 20, "swap_mb": swap.used >> 20,
                    "read_mb": (disk.read_bytes - disk0.read_bytes) >> 20, "write_mb": (disk.write_bytes - disk0.write_bytes) >> 20,
                    "ios": disk.read_count + disk.write_count - disk0.read_count - disk0.write_count,
                    "top": sorted(([name, *[round(x, 1) for x in v]] for name, v in group.items()), key=lambda r: -max(r[2] * 500, r[4]))[:9],
                }, ensure_ascii=False) + "\n")
                handle.flush()
                disk0, t0 = disk, t
