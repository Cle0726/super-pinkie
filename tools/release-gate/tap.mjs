// Interpret Node's TAP output without mistaking skipped tests for passes.
export function outcomes({file, code, output}) {
  const passed = new Set(), failed = new Set(), skipped = new Set();
  const lines = output.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = /^\s*(ok|not ok) \d+ - (.+?)(?: # (.*))?$/.exec(line);
    if (!match) continue;
    const key = `${file} :: ${match[2].trim()}`;
    if (match[3]?.startsWith('SKIP')) skipped.add(key);
    else if (match[1] === 'not ok') failed.add(key);
    else passed.add(key);

    // Node indents a result's YAML diagnostic two spaces further. It can quote
    // another TAP report. Only skip a complete block at the matching indent.
    const indent = /^\s*/.exec(line)[0] + '  ';
    if (lines[i + 1] !== indent + '---') continue;
    for (let j = i + 2; j < lines.length; j++) {
      if (lines[j] === indent + '...') {
        i = j;
        break;
      }
      if (lines[j].trim() && !lines[j].startsWith(indent)) break;
    }
  }
  if (code !== 0 && failed.size === 0) failed.add(`${file} :: <file failed>`);
  return {passed, failed, skipped};
}

export function appliesToPlatform(entry, platform) {
  return typeof entry === 'string' || entry.platforms.includes(platform);
}
