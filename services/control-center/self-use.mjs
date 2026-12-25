// 只能管理员自己用的平台：作者或平台条款不许拿去给别人用，所以线路不许挂会员档位。
import {bad} from './relay.mjs';

const MODEL = /^cursor\//i;
const clean = address => String(address ?? '').replace(/\/+$/, '');

export function isSelfUse({models = [], mapping = [], base = '', own = []}) {
  return models.some(model => MODEL.test(model)) || (mapping ?? []).some(({to}) => MODEL.test(to)) || own.some(address => address && clean(address) === clean(base));
}

// 一条线路改完以后的样子：模型、模型路由、地址里只要有一处通到自用平台，就不许有档位。
export function keepOut({models = [], mapping = [], base = '', plans = [], own = []}) {
  if (!plans.length) return;
  if (isSelfUse({models, mapping, base, own})) throw bad('这个平台只能自己用，不能给会员。');
}
