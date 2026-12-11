# Opt-in bounded Windows signed-smoke verdict

Baseline: super-pinkie 589a7e722ec14e60b5acb5dd81b68bdd5d5e2ff9.
This proposal does not rerun, reclassify, or reconstruct any finished job.

The extra flag is --signed-verdict, alongside the existing --strict,
--old-app, --upstream-probe and --desktop-max-diagnostic. The exact
first smoke process still runs the original checks and holds the authoritative
exit status. No flag means no receipt import/file. No threshold, native capture
or fallback takes part in the added code.

Only the new signed-smoke-verdict.json at the fixed name is proposed for
additional artifact output. At most 1024 ASCII bytes; the only keys are
exit_code (32-bit process code or null), fresh, upgrade, upstream (pass/fail/
unknown), and first_failure (a compiled enum or null). Phase order is fresh,
upstream, upgrade. A named failure is the first supported predicate in
source order, not a timestamp. Missing earlier evidence cannot name a later
failure as first. A false aggregate with missing predicates stays fail with
unattributed reason; no aggregate or contradictory/missing data do not pass.
A missing receipt, nonzero original exit, or disagreement with the job exit
never clears the gate. An early exception can leave no receipt, or a partial
receipt with null exit_code. The final exit_code is 0/1 from the old
strict predicate just before returning/exiting; the caller must keep its
actual process status independently. Mid-run writes replace the one sidecar
atomically; the opt-in availability is not a requirement of the old strict
gate. Ensure a fresh output directory. Diagnostic write/import errors don't
override gate status.

The producer projects exact existing in-memory bool/check observations
straight into a closed reducer. It does not read back summary files, logs,
credentials, paths, captured PNGs or user config; it does not print receipt
or errors. None of those raw fields or data values can be serialized into
the new receipt. Legacy private local logs/summary/screenshots are unchanged;
never upload them or the temporary profile.

Combined offline proposal for a **different, separately approved** manual
run: the existing Windows smoke workflow on win/k5-signed-verdict-diagnostic
with named inputs package=release and release_tag=signed-rc-desktop-max.
The historical #937 branch and the evidence from its run are unchanged.
Use only the exact pinned releases already independently verified by this
signed diagnostic (old_tag is not used by this fixed signed path). Do not
substitute packages when a pinned asset is missing or expired. The raw
legacy output still stays on the runner; copy only this checked fixed
receipt alongside the existing screenshot allowlist. Receipt or artifact
status does not clear the original process failure. Keep the ordinary
workflow and checkout gates, no additional trigger, no tag, no release,
no publish, no PR, and no startup of any program on the user's computer.

Keep the original GitHub short retention for the curated evidence. No
automatic branch or artifact deletion is authorized; discard only a
verified local scratch copy when no longer needed, or leave it alone.
This combined patch has not been proposed to or run by GitHub.
