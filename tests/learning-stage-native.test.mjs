import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {learningPage} from './helpers/learning-native.mjs';

test('native stage owns one notebook entry across repeated session events', async t => {
  const head = fs.readFileSync(new URL('../ui/injections/laolao-head.fragment.html', import.meta.url), 'utf8');
  assert.doesNotMatch(head, /laolao-learning-stage\.js/);
  const page = await learningPage(t);
  const result = await page.evaluate(() => {
    const {stage, notes} = window.Pinkie.learning;
    const composer = document.createElement('div');
    composer.className = 'agent-chat__composer-actions';
    document.body.append(composer);
    for (let i = 0; i < 20; i++) window.dispatchEvent(new Event('pinkie:session-selected'));
    return {
      owned: stage === window.Pinkie.learning.stage && notes === window.Pinkie.learning.notes,
      old: '__pinkieLearningNotes' in window,
      buttons: composer.querySelectorAll('.laolao-learning-notebook-button:not(.pinkie-library-entry)').length,
      actions: window.Pinkie.selectionActions.getActions().filter(action => action.order === 1).length,
    };
  });
  assert.deepEqual(result, {owned: true, old: false, buttons: 1, actions: 1});
});
