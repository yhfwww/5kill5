import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import {fixture} from './test-fixture.mjs';

process.env.FIVEKILL5_OFFLINE='1';
const {chromium}=createRequire(import.meta.url)('playwright');
const fx=await fixture();
const {root,manage}=fx;
const home=join(root,'dsh'),cwd=join(root,'项目 A');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const {id:project}=await manage('projects',{name:'产品研究',path:cwd});
  const {id:agent}=await manage('agents',{kind:'dsh',path:home});
  const {id}=await manage('bind',{agent,project});
  await manage('recommendations',{id,names:['design-review']});
  const p=await browser.newPage();
  p.setDefaultTimeout(14000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const click=key=>p.locator('[data-action="'+key+'"]:visible').first().click();
  const text=value=>p.getByText(value,{exact:false}).first().waitFor();
  const submit=()=>p.locator('dialog form button.primary').click();
  const close=()=>click('close');
  const open=()=>click('conn-open:'+id);
  await p.goto(fx.app.url);
  await p.fill('input[name=admin]',fx.app.admin);
  await p.click('form[data-op=login] button');
  await open();await click('conn-setup:'+agent);await submit();
  await text('连接助手已安装');await close();
  const skill=readFileSync(join(home,'skills','5kill5-connect','SKILL.md'),'utf8');
  const prefix=skill.split(/\r?\n/).find(line=>line.startsWith('& ')&&line.endsWith(' request')).slice(0,-7);
  async function run(cmd,expected){
    const program=prefix+cmd;
    const result=await promisify(execFile)(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from('[Console]::OutputEncoding=[Text.Encoding]::UTF8; '+program,'utf16le').toString('base64')],
      {cwd,windowsHide:true,env:{...process.env,DSH_HOME:home},timeout:55000}).catch(e=>e);
    assert.match(result.stdout+result.stderr,expected);
  }
  await run('status',/disconnected/);
  const deny=run('request',/denied/);
  await click('conn-review:'+id);await click('conn-deny:'+id);await deny;
  await p.setViewportSize({width:360,height:800});
  const accepted=run('request',/connected/);
  await click('conn-review:'+id);
  await text('允许 DSH 访问这个项目吗');
  assert(await p.isChecked('[name=read]'));
  assert(!await p.isChecked('[name=report]'));
  assert(await p.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  if(process.env.PREVIEW_OUT)await p.screenshot({path:join(process.env.PREVIEW_OUT,'connect.png')});
  await submit();await accepted;await text('DSH 已连接');await close();
  await run('query recommendations',/design-review/);
  const report="report 't1' 'r1' '研究结果' 'outputs/中文 报告.md'";
  await run(report,/没有此权限/);
  await open();await p.uncheck('[name=read]');await p.check('[name=report]');await submit();
  await text('助手权限已更新');
  await run('status',/"report": true/);await run(report,/duplicate/);
  await click('outputs');await text('研究结果');
  const [item]=await manage('items',{project});
  assert.equal(item.decision,'pending');await click('accepted:'+item.id);await text('已收录');
  await click('projects');await open();await click('conn-stop:'+id);await submit();
  await text('已停止访问');await run('status',/disconnected/);
  assert.deepEqual(errors,[]);
  console.log('PASS: DSH setup, request, reject, approve, verification, query, live edit, submit, review, revoke and mobile');
}finally{await browser.close();await fx.close()}
