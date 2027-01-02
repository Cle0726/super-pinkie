import test from 'node:test';
import assert from 'node:assert/strict';
import {DIRECTIONS, wantsDesign, pickDirections, designDirectionBlock, forgetDirections} from '../services/mode-architecture/design-directions.mjs';

test('library: unique ids, every field filled', () => {
  assert.ok(DIRECTIONS.length >= 30);
  assert.equal(new Set(DIRECTIONS.map(item => item.id)).size, DIRECTIONS.length);
  for (const item of DIRECTIONS) for (const key of ['name', 'feel', 'type', 'color', 'layout', 'signature', 'motion']) assert.ok(item[key].length >= (key === 'name' ? 2 : 8), `${item.id}.${key}`);
});
test('wantsDesign: new visual work yes, small tweaks and non-visual no', () => {
  assert.equal(wantsDesign(['web_ui'], '帮我做一个奶茶店的网页'), true);
  assert.equal(wantsDesign([], '设计一张社团招新海报'), true);
  assert.equal(wantsDesign(['web_ui'], '把按钮改大一点'), false);
  assert.equal(wantsDesign(['code'], '写一个脚本批量改文件名'), false);
  assert.equal(wantsDesign(['simple'], '今天天气怎么样'), false);
});
test('official papers and plain Word files get no visual direction; résumés and brochures still do', () => {
  for (const prompt of ['写个放假通知，按公文格式', '写个入党申请书', '做个合同模板', '做一份年度规划方案', '做个报名表']) assert.equal(wantsDesign(['document'], prompt), false, prompt);
  for (const prompt of ['帮我做个个人简历', '做一本宣传册', '做个产品介绍PPT']) assert.equal(wantsDesign(['document'], prompt), true, prompt);
  assert.equal(wantsDesign(['image_print'], '做个开学通知海报'), true);
});
test('defence, review and report decks only draw from the sober directions, without the odd one out', () => {
  const sober = ['瑞士网格', '杂志内页', '单色极致', '一笔线描', '数据新闻', '日式极简'];
  forgetDirections();
  for (let round = 0; round < 12; round++) for (const prompt of ['帮我做一份毕业答辩的PPT，十页左右', '帮我做个季度工作汇报PPT', '做个述职报告的PPT']) {
    const block = designDirectionBlock(['document'], prompt, {mode: 'chat', sessionKey: 'deck'});
    const picked = [...block.matchAll(/^\d\. 「(.+?)」/gm)].map(match => match[1]);
    assert.equal(new Set(picked).size, 3, prompt);
    assert.ok(picked.every(name => sober.includes(name)), `${prompt}: ${picked}`);
    assert.match(block, /正式场合/);
    assert.doesNotMatch(block, /意外搭配|有意思的动效/);
  }
  assert.match(designDirectionBlock(['document'], '做个新品发布PPT', {mode: 'chat'}), /意外搭配/);
});
test('pickDirections: fits the subject, avoids recent ones', () => {
  const picked = pickDirections('做一个茶馆的网页', {count: 3, random: () => 0.5});
  assert.equal(picked.length, 3);
  assert.ok(picked.slice(0, 2).every(item => item.fits.test('做一个茶馆的网页')));
  const again = pickDirections('做一个茶馆的网页', {count: 3, avoid: picked.map(item => item.id), random: () => 0.5});
  assert.ok(again.every(item => !picked.includes(item)));
});
test('block: different directions each time in a session, the same bar in all four modes, none for unrestricted', () => {
  forgetDirections();
  const first = designDirectionBlock(['web_ui'], '帮我做一个咖啡店的主页', {mode: 'project', sessionKey: 's'});
  const second = designDirectionBlock(['web_ui'], '帮我做一个咖啡店的主页', {mode: 'project', sessionKey: 's'});
  const names = block => [...block.matchAll(/^\d\. 「(.+?)」/gm)].map(match => match[1]);
  assert.equal(names(first).length, 4);
  assert.ok(names(second).every(name => !names(first).includes(name)));
  assert.match(first, /默认脸/);
  // 以前只有想法模式收到「第一版就完整、内容要丰富、备两个方向」，别的模式做出来就是比它差。
  for (const mode of ['chat', 'project', 'ideas', 'learning']) {
    const block = designDirectionBlock(['web_ui'], '帮我做一个咖啡店的主页', {mode, sessionKey: mode});
    assert.equal(names(block).length, 4, mode);
    for (const line of [/第一版就按主方向做到完整/, /内容也要丰富/, /备选方向/, /pinkie_critique.*最多三轮/]) assert.match(block, line, mode);
    assert.doesNotMatch(block, /想法模式/, mode);
  }
  assert.equal(designDirectionBlock(['web_ui'], '帮我做一个咖啡店的主页', {mode: 'none'}), '');
  assert.equal(designDirectionBlock(['web_ui'], '把标题改大', {mode: 'project'}), '');
});
