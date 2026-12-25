// Chromium picks a different image filter for a scaled <img> while an animation is
// still running on it, and keeps that tile afterwards: the resting Pinkie came out in
// two sharpnesses (0.6% of the page) at the same spot. Stop her animations for good and
// draw her once more, so every capture uses the still-image filter.
export function redrawStillBuddy(page) {
  return page.evaluate(async () => {
    const buddies = [...document.querySelectorAll('.pinkie-buddy')];
    if (!buddies.length) return;
    const still = document.createElement('style');
    still.setAttribute('data-real-harness', 'still-buddy');
    still.textContent = '.pinkie-buddy, .pinkie-buddy *, .pinkie-buddy *::before, .pinkie-buddy *::after { animation: none !important; transition: none !important; }';
    document.head.appendChild(still);
    const twoFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const shown = buddies.map((el) => [el.style.getPropertyValue('display'), el.style.getPropertyPriority('display')]);
    for (const el of buddies) el.style.setProperty('display', 'none', 'important');
    await twoFrames();
    buddies.forEach((el, i) => { el.style.removeProperty('display'); if (shown[i][0]) el.style.setProperty('display', ...shown[i]); });
    await twoFrames();
  });
}
