import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';

export async function verifyNativeVoiceBundleContract() {
  const {root}=await controlAssets();
  const chunks=fs.readdirSync(path.join(root,'assets')).filter(name=>/^chat-page-.*\.js$/.test(name));
  assert.ok(chunks.some(name=>{const built=fs.readFileSync(path.join(root,'assets',name),'utf8');return built.includes('laolaoLiveVoice') && built.includes('laolao:dictation-draft');}), 'native chat bundle includes the distinct voice handler and draft contract');
  assert.doesNotMatch(fs.readFileSync(new URL('../../ui/injections/laolao-head.fragment.html',import.meta.url),'utf8'), /laolao-live-voice\.js/);
}
