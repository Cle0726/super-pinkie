// Standalone, offline HTML for design review. No account data or live adapter.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const file = name => fs.readFileSync(new URL(name,import.meta.url));
if (!process.argv[2]) throw new Error('Specify a destination outside the source tree.');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out,{recursive:true});
const scripts=[];
const html=file('index.html').toString()
  .replaceAll(/<link rel="stylesheet" href="([\w.-]+)">/g,(_,name)=>`<style>${file(name)}</style>`)
  .replaceAll(/src="(\w+.png)"/g,(_,name)=>`src="data:image/png;base64,${file(name).toString('base64')}"`)
  .replaceAll(/<script src="([\w.-]+)"><\/script>/g,(_,name)=>{
    const body=file(name).toString().replaceAll('\r\n','\n');
    scripts.push(`'sha256-${createHash('sha256').update(body).digest('base64')}'`);
    return `<script>${body}</script>`;
  })
  .replace("script-src 'self'",'script-src '+scripts.join(' '))
  .replace('<body>','<body data-start="login">');
fs.writeFileSync(path.join(out,'Pinkie.html'),html);
