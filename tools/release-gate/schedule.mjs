// Chrome's next-question gesture competes with the neighbouring study desk
// browsers for rendering time on Verify. Keep the original click deadline,
// failure accounting and number of attempts, but give it an idle runner.
const solo = "tests/study-lecture-entry.test.cjs";

export async function runSuite(files, jobs, runFile) {
  const results = [];
  const pool = [];
  for (const file of files) {
    if (file === solo) results.push(await runFile(file));
    else pool.push(file);
  }
  let next = 0;
  await Promise.all(Array.from({length: jobs}, async () => {
    while (next < pool.length) results.push(await runFile(pool[next++]));
  }));
  return results;
}
