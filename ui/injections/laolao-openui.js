// The official OpenUI parser resolves positional props. Only inert, literal data
// is allowed across the boundary; no action, expression, network or HTML runtime.
const catalog = new Map(Object.entries({
  Card: ['title','body'], Text: ['value'], Choices: ['label','items'],
  Checklist: ['label','items'], Table: ['label','columns','rows'],
  Bars: ['label','unit','labels','values'],
}).map(([type, keys]) => [type, {params: keys.map(name => ({name, required:true}))}]));

function check(valid) {
  if (!valid) throw Error('Invalid OpenUI card');
}
function label(value, limit = 120) {
  check(typeof value === 'string' && value.trim() && value.length <= limit && !/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/.test(value));
  return value.trim();
}
function list(items, max) {
  check(Array.isArray(items) && items.length && items.length <= max);
  return items;
}

export function readCard(source, parse) {
  check(source.length <= 16000);
  // Bound nesting and reject references before parsing, including cycles and
  // amplification via repeated nested references. Quoted data is never evaluated.
  const syntax = source.replace(/"(?:[^"\\\r\n]|\\.)*"/g, '""');
  check(/^root\s*=\s*Card\s*\(/.test(syntax));
  const rest = syntax.replace(/^root\s*=\s*Card/, '').replace(/\b(?:Text|Choices|Checklist|Table|Bars)(?=\s*\()/g,'');
  check(!/[^\s"()\[\],.0-9]/.test(rest));
  let depth = 0;
  for (const char of syntax) {
    if ('[('.includes(char)) check(++depth <= 6);
    if ('])'.includes(char)) check(--depth >= 0);
  }
  check(!depth && (syntax.match(/\(/g) || []).length <= 9);
  const {root, meta} = parse(source, catalog);
  check(meta.statementCount === 1 && !meta.incomplete && !meta.errors.length && !meta.unresolved.length);
  check(root?.typeName === 'Card' && !root.partial && !root.hasDynamicProps);
  const body = list(root.props.body, 8);
  check(body.every(n => n?.type === 'element' && catalog.has(n.typeName) &&
    n.typeName !== 'Card' && !n.partial && !n.hasDynamicProps));
  return {title:label(root.props.title), body};
}

function draft(pane, text, previous) {
  const box = pane?.querySelector('.agent-chat__composer-combobox textarea, .agent-chat__input textarea, textarea.chat-input');
  if (!box || box.disabled || box.readOnly || !box.isConnected) return false;
  if (box.value.split('\n').at(-1) === text) return true;
  // Switching choices replaces only the untouched line this card just inserted.
  const replace = previous && (box.value === previous || box.value.endsWith('\n' + previous));
  const next = (replace ? box.value.slice(0, -previous.length) : box.value + (box.value ? '\n' : '')) + text;
  if (box.maxLength >= 0 && next.length > box.maxLength) return false;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, next);
  box.dispatchEvent(new Event('input', {bubbles:true}));
  box.focus();
  box.setSelectionRange(next.length,next.length);
  return true;
}

export function render(box, source, {parse, el, sortable, pane}) {
  const {title, body} = readCard(source, parse);
  const card = el('section','pk-oui');
  card.setAttribute('aria-label',title);
  card.append(el('strong','pk-oui__title',title));
  const button = text => {
    const b = el('button','pk-oui__button',text);
    b.type = 'button';
    return b;
  };
  const views = new Map();
  const paired = ['Table','Bars'].every(type => body.filter(n => n.typeName === type).length === 1);
  for (const {typeName:type, props:p} of body) {
    if (type === 'Text') {
      card.append(el('p','pk-oui__text',label(p.value,600)));
      continue;
    }
    const fold = type === 'Checklist' && body.some(n => !['Text','Checklist'].includes(n.typeName));
    const section = el(fold ? 'details' : 'section','pk-oui__section');
    section.dataset.component = type;
    section.setAttribute('aria-label',label(p.label));
    const heading = el(fold ? 'summary' : 'strong','pk-oui__heading',p.label);
    if (paired && (type === 'Table' || type === 'Bars')) {
      views.set(type, section);
      const switcher = button(type === 'Table' ? '看图表' : '看表格');
      const controls = el('span','pk-oui__tabs');
      controls.append(switcher);
      heading.append(controls);
      section.hidden = type === 'Table';
      switcher.onclick = () => {
        const next = views.get(type === 'Table' ? 'Bars' : 'Table');
        section.hidden = true;
        next.hidden = false;
        next.querySelector('.pk-oui__tabs button').focus({preventScroll:true});
      };
    }
    section.append(heading);
    card.append(section);
    if (type === 'Table') {
      const columns = list(p.columns,8).map(c => label(c));
      const wrap = el('div','pk-oui__scroll');
      const table = el('table','pk-oui__table');
      table.setAttribute('aria-label',p.label);
      const head = table.createTHead().insertRow();
      for (const column of columns) {
        const th = el('th','',column);
        th.scope = 'col';
        th.title = '按此列排序';
        head.append(th);
      }
      const tbody = table.createTBody();
      for (const row of list(p.rows,30)) {
        check(Array.isArray(row) && row.length === columns.length);
        const tr = tbody.insertRow();
        for (const value of row) tr.insertCell().textContent = Number.isFinite(value) ? String(value) : label(value,240);
      }
      sortable(table);
      wrap.append(table);
      section.append(wrap);
    } else if (type === 'Bars') {
      const labels = list(p.labels,12).map(x => label(x));
      const values = list(p.values,12);
      check(values.length === labels.length && values.every(n => Number.isFinite(n) && n >= 0));
      check(typeof p.unit === 'string' && p.unit.length <= 16);
      const total = values.reduce((a,b) => a+b,0);
      check(Number.isFinite(total));
      const toggle = button('看占比');
      toggle.disabled = total === 0;
      (heading.querySelector('.pk-oui__tabs') || heading).append(toggle);
      const rows = labels.map((name,i) => {
        const row = el('div','pk-oui__bar');
        const track = el('div','pk-oui__track');
        const fill = el('span','pk-oui__fill');
        const value = el('span','pk-oui__value');
        track.append(fill);
        row.append(el('span','',name),track,value);
        section.append(row);
        return percent => {
          fill.style.width = (values[i]/(percent ? total : Math.max(...values) || 1)*100)+'%';
          value.textContent = percent ? (values[i]/total*100).toFixed(1)+'%' : values[i]+p.unit;
        };
      });
      const draw = percent => {
        toggle.setAttribute('aria-pressed',String(percent));
        toggle.textContent = percent ? '看原值' : '看占比';
        rows.forEach(update => update(percent));
      };
      toggle.onclick = () => draw(toggle.getAttribute('aria-pressed') !== 'true');
      draw(false);
    } else {
      const items = list(p.items,16).map(x => label(x));
      const status = el('span','pk-oui__status');
      status.setAttribute('role','status');
      if (type === 'Choices') {
        const toolbar = el('div','pk-oui__choices');
        let previous = '';
        status.textContent = '点选填入草稿，不会自动发送';
        for (const item of items) {
          const select = button(item);
          select.setAttribute('aria-pressed','false');
          select.onclick = () => {
            const text = p.label.replace(/[？?：:]$/, '') + '：' + item;
            const ok = draft(pane(),text,previous);
            if (ok) previous = text;
            if (ok) for (const b of toolbar.children) b.setAttribute('aria-pressed',String(b === select));
            status.textContent = ok ? '已填入草稿，请检查后发送' : '请在原对话中打开输入框再试';
          };
          toolbar.append(select);
        }
        toolbar.append(status);
        section.append(toolbar);
      } else if (type === 'Checklist') {
        const progress = el('progress','pk-oui__progress');
        progress.max = items.length;
        progress.setAttribute('aria-label',p.label);
        const inputs = items.map(item => {
          const row = el('label','pk-oui__check');
          const input = el('input');
          input.type = 'checkbox';
          row.append(input,el('span','',item));
          section.append(row);
          return input;
        });
        const update = () => {
          progress.value = inputs.filter(x => x.checked).length;
          status.textContent = progress.value+' / '+items.length;
        };
        heading.append(status);
        section.append(progress);
        inputs.forEach(input => input.onchange = update);
        update();
      }
    }
  }
  box.append(card);
}
