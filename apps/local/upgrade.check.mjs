import {createRequire} from 'node:module';
import {fork,execFileSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {build} from '../../scripts/package-windows.mjs';
import {readJSON,validVersion,newer} from './boot/common.mjs';
import {version as current} from './server/updates.mjs';
import {assetName} from './server/update-package.mjs';
const previous=process.argv.find(s=>s.startsWith('--from='))?.slice(7);
if(previous)assert.ok(validVersion(previous)&&newer(current,previous));
const version=previous||current;
const archive=v=>join(import.meta.dirname,'../../dist','v'+v,assetName(v));
const {chromium}=createRequire(import.meta.url)('playwright');
const tmp=mkdtempSync(join(tmpdir(),'5kill5-升级 '));
const home=join(tmp,'5KILL5-v'+version+'-windows-x64'),dir=join(tmp,'数据');
const key=generateKeyPairSync('ed25519').privateKey;
const v2=previous?current:'7.6.1',bad='7.6.2',testZip=join(tmp,'upgrade.zip');
const logs=[];
let browser,proc;
function initial(){
  const files=unzipSync(previous?readFileSync(archive(previous)):build(key));
  for(const [name,bytes] of Object.entries(files)){
    assert.ok(name.startsWith('5KILL5-v'+version+'-windows-x64/')&&!name.split('/').includes('..')&&!/[\\:]/.test(name));
    const file=join(tmp,name);
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,bytes);
  }
}
async function waitForBoot(index){
  for(let i=0;i<180;i++){
    const boots=[...logs.join('').matchAll(/工作台 v([\d.]+) (http:\/\/127\.0\.0\.1:\d+)\s+本次启动管理码（仅在本机页面使用） ([\w-]{43})/g)];
    if(boots[index])return boots[index].slice(1);
    if(proc.exitCode!==null||proc.signalCode!==null)break;
    await sleep(250);
  }
  throw Error(logs.join('').replace(/[\w-]{40,}/g,'[redacted]').slice(-1200)||'Startup timed out');
}
try{
  initial();
  console.log('Windows ZIP upgrade',version,'→',v2);
  writeFileSync(testZip,previous?readFileSync(archive(current)):build(key,{version:v2}));
  const {NODE_PATH,NODE_OPTIONS,...env}=process.env;
  proc=fork(join(home,'boot/launcher.mjs'),[],{cwd:home,silent:true,
    execPath:join(home,'versions',version,'runtime','node.exe'),
    env:{...env,FIVEKILL5_PORT:'0',FIVEKILL5_DATA:dir,FIVEKILL5_OFFLINE:'1'}});
  for(const s of [proc.stdout,proc.stderr]){s.setEncoding('utf8');s.on('data',s=>logs.push(s))}
  const [v,url,admin]=await waitForBoot(0);
  assert.equal(v,version);
  const call=async(base,key,op,data={})=>{
    const zip=Buffer.isBuffer(data);
    const res=await fetch(base+'/local/v1/manage/'+op,{method:'POST',
      // ZIP builds can outlive an idle connection in this test process.
      headers:{Connection:'close',Origin:base,Authorization:'Bearer '+key,'Content-Type':zip?'application/zip':'application/json'},
      body:zip?data:JSON.stringify(data)});
    const value=await res.json();
    if(!res.ok)throw Error(value.error);
    return value;
  };
  const manage=(...args)=>call(url,admin,...args);
  const project=join(tmp,'测试项目'),agent=join(tmp,'agent');
  mkdirSync(project);mkdirSync(agent);
  writeFileSync(join(agent,'AGENTS.md'),'原文');
  const {id:p}=await manage('projects',{name:'回归项目',path:project});
  const {id:a}=await manage('agents',{kind:'dsh',path:agent});
  if(!previous){
    await manage('pluginScan',{id:a,enabled:true});
    const pluginGrant=await manage('pluginGrant',{id:a,enabled:true});
    assert.equal(pluginGrant.cli,join(home,'boot/cli.mjs'));
    assert((await manage('pluginSkill',{id:a})).bytes);
  }
  async function checkPlugins(base,key){
    if(previous)return;
    const list=await call(base,key,'pluginList',{id:a});
    assert.ok(list.enabled&&list.authorized);
    assert((await call(base,key,'pluginSkill',{id:a})).bytes);
  }
  const {id}=await manage('bind',{agent:a,project:p});
  if(!previous){
    const {plan,skill}=await manage('connectInfo',{id:a});
    await manage('connectInstall',{id:a,plan,confirmed:true});
    const cli=join(home,'boot','cli.mjs');
    assert.ok(readFileSync(skill,'utf8').includes(cli));
    const status=execFileSync(join(home,'versions',version,'runtime','node.exe'),
      [cli,'connect',join(dir,'connectors',a+'.bin'),'status'],
      {cwd:project,encoding:'utf8',env:{...env,DSH_HOME:agent}});
    assert.equal(JSON.parse(status).status,'disconnected');
  }
  const auth=await manage('access',{id,read:true,report:false});
  assert.equal(auth.cli,join(home,'boot/cli.mjs'));
  const checkCli=base=>assert.equal(JSON.parse(execFileSync(process.execPath,[auth.cli,'query','project'],
    {encoding:'utf8',env:{...env,FIVEKILL5_PORT:new URL(base).port,FIVEKILL5_TOKEN:auth.token}})).project_id,p);
  checkCli(url);
  const grant=(base,key)=>call(base,key,'mcpAccess',{id,read:true,report:false});
  let mcp=previous?null:await grant(url,admin);
  async function checkMcp(base,token,status){
    const res=await fetch(base+'/mcp/'+id,{method:'POST',headers:{'Content-Type':'application/json',
      Authorization:'Bearer '+token,Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_project'}})});
    assert.equal(res.status,status);
    if(status===200)assert.equal((await res.json()).result.structuredContent.project_id,p);
  }
  if(mcp)await checkMcp(url,mcp.token,200);
  const {rules:[r]}=await manage('global',{id:a});
  const {planId}=await manage('rulePlan',{id:a,scope:'global',ruleId:r.ruleId,digest:r.digest,text:'新内容'});
  await manage('ruleApply',{planId,confirmed:true});
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const click=action=>page.locator('[data-action="'+action+'"]').first().click();
  await page.goto(url);
  await page.fill('[name="admin"]',admin);
  await page.click('form[data-op="login"] button');
  await click('updates');
  if(!previous){
    for(const [automatic,download] of [[true,true],[false,false],[true,false],[false,true]]){
      await page.setChecked('[name=automatic]',automatic);
      await page.setChecked('[name=download]',download);
      const saved=page.waitForResponse(r=>r.url().endsWith('/updateSettings'));
      await page.click('form[data-op="upd-settings"] button');
      assert.equal((await saved).status(),200);
      await page.locator('.updateGrid:not([inert])').waitFor();
      assert.equal(await page.isChecked('[name=automatic]'),automatic);
      assert.equal(await page.isChecked('[name=download]'),download);
      assert.equal(await page.locator('.downloadPaused').isVisible(),!automatic&&download);
    }
    await page.reload();await click('updates');
    assert.equal(await page.isChecked('[name=automatic]'),false);
    assert.equal(await page.isChecked('[name=download]'),true);
  }
  await click('upd-backup');
  await page.getByText('本机备份已完成').waitFor();
  const status=await manage('updateStatus');
  assert.ok(existsSync(join(status.backup,'rule-backups',planId+'.bak')));
  await page.setInputFiles('input[name="zip"]',testZip);
  await page.click('form[data-op="upd-upload"] button');
  await page.getByText('发布签名已验证',{exact:false}).first().waitFor();
  assert.equal(readJSON(join(home,'current.json')).version,v);
  if(process.env.PREVIEW_OUT)await page.screenshot({path:join(process.env.PREVIEW_OUT,'updates.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await click('upd-install');
  const result=page.waitForResponse(r=>r.url().endsWith('/updateInstall'));
  await page.click('form[data-op^="upd-install:"] button.primary');
  assert.equal((await result).status(),200);
  const [next,url2,key2]=await waitForBoot(1);
  assert.equal(next,v2);
  assert.equal(readJSON(join(home,'current.json')).version,v2);
  checkCli(url2);
  await checkPlugins(url2,key2);
  await checkMcp(url2,auth.token,403);
  if(previous){
    assert.equal((await call(url2,key2,'state')).bindings[0].mcp_read,0);
    mcp=await grant(url2,key2);
  }
  await checkMcp(url2,mcp.token,200);
  if(!previous){
    const restored=await call(url2,key2,'updateStatus');
    assert.deepEqual([restored.automatic,restored.autoDownload],[false,true]);
  }
  await page.goto(url2);
  await page.fill('[name="admin"]',key2);
  await page.click('form[data-op="login"] button');
  await click('guide');
  await page.getByText('接入第一个项目').waitFor();
  assert.deepEqual(errors,[]);
  await browser.close();
  console.log('Upgrade OK: signed ZIP, browser confirmation, backup, restart, stable CLI and narrow screen');
  if(previous){
    const hub=await call(url2,key2,'hubList');
    assert.equal(hub.root,join(dir,'skills-hub'));
    assert.equal((await call(url2,key2,'state')).projects[0].name,'回归项目');
    console.log('Release ZIPs passed: prior launcher, migrated database and skill center');
  }else{
  const broken=build(key,{version:bad,override:{'apps/local/server/index.mjs':`import {DatabaseSync} from 'node:sqlite';
    import {join} from 'node:path';
    const db=new DatabaseSync(join(process.env.FIVEKILL5_DATA,'workspace.db'));
    db.exec("UPDATE projects SET name='broken'; PRAGMA user_version=999");
    db.close();process.exit(1);`}});
  const {candidate}=await call(url2,key2,'updateUpload',broken);
  await call(url2,key2,'updateInstall',{id:candidate.id,confirmed:true});
  const [restored,url3,key3]=await waitForBoot(2);
  assert.equal(restored,v2);
  const last=readJSON(join(home,'last-update.json'));
  assert.equal(last.ok,false);
  assert.ok(existsSync(join(last.backup,'workspace.db')));
  assert.equal((await call(url3,key3,'state')).projects[0].name,'回归项目');
  checkCli(url3);
  await checkPlugins(url3,key3);
  await checkMcp(url3,mcp.token,200);
  console.log('Rollback OK: rejected failing migration, restored original data, prior version and credentials');
  }
}finally{
  if(browser?.isConnected())await browser.close();
  if(proc?.connected){
    const exited=once(proc,'exit');
    proc.disconnect();
    await exited;
  }
  if(dirname(tmp)===tmpdir()&&tmp.startsWith(join(tmpdir(),'5kill5-升级 ')))rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
