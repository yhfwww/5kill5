import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync,readFileSync,renameSync } from 'node:fs';
import { fixture } from './test-fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const fx=await fixture();
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  const click=async action=>page.locator('[data-action="'+action+'"]:visible').first().click();
  const submit=async op=>page.locator('form[data-op^="'+op+'"] button.primary').click();
  const has=async text=>page.getByText(text,{exact:false}).first().waitFor();
  const shot=async name=>{
    if(process.env.PREVIEW_OUT)await page.screenshot({path:join(process.env.PREVIEW_OUT,name+'.png'),fullPage:true});
  };
  const login=async()=>{
    await page.goto(fx.app.url);
    await page.fill('[name="admin"]',fx.app.admin);await submit('login');
    await has('添加第一个项目');
  };
  const {root,file,manage}=fx;
  const skills=[
    ['city-research','分析城市出行数据，核对采样口径与来源。'],
    ['report-writer','根据研究数据撰写交付报告。'],
    ['quality-check','交付前检查图表与引用资料。']
  ];
  for(const [name,desc] of skills){
    file('shared/skills/'+name+'/SKILL.md','---\nname: '+name+'\ndescription: '+desc+'\nversion: 1.2.0\n---\n# '+name);
    file('shared/skills/'+name+'/assets/示例.txt',desc);
  }
  const {id}=await manage('agents',{kind:'dsh',path:join(root,'dsh')});
  await login();
  await click('tools');await click('lib-tool:settings');await click('lib-sources:'+id);
  await page.fill('input[name="shared"]',join(root,'shared'));await submit('sources');
  await page.locator('dialog').waitFor({state:'hidden'});
  await click('lib-tool:installed');await has('city-research');
  await click('library');await click('lib-catalog');
  await page.fill('#skillSearch','报告');
  assert.equal(await page.locator('.shelfRow:visible').count(),1);
  await click('lib-selectVisible');
  assert.equal(await page.locator('input[name="pick"]:checked').count(),1);
  await page.fill('#skillSearch','城市');
  await has('含 1 项未显示');
  await click('lib-clear');
  assert.equal(await page.locator('input[name="pick"]:checked').count(),0);
  await page.fill('#skillSearch','');
  for(const [name] of skills)await page.getByRole('checkbox',{name:'选择 '+name}).check();
  await click('lib-collect');await has('确认收藏 3 项');await submit('lib-apply');
  await page.locator('dialog').waitFor({state:'hidden'});
  await click('lib-saved');
  await has('我的收藏 · 3');
  await shot('skill-library');
  for(const [name] of skills.slice(0,2))await page.getByRole('checkbox',{name:'选择 '+name}).check();
  await click('lib-group');await page.fill('dialog input[name="name"]','城市研究与写作');
  await submit('lib-group');await has('安装组合');
  await shot('skill-groups');
  const {id:project}=await manage('projects',{path:join(root,'项目 A'),name:'项目 A'});
  const {id:binding}=await manage('bind',{project,agent:id});
  const {id:codex}=await manage('agents',{kind:'codex',path:join(root,'codex')});
  await manage('bind',{project,agent:codex});
  await click('skills');
  await click('lib-recommend:'+binding);await submit('lib-recommend');
  const names=await page.locator('form[data-op="recommendations:'+binding+'"] input[name="names"]').inputValue();
  assert.deepEqual(names.split(', ').sort(),['city-research','report-writer']);
  await submit('recommendations:'+binding);
  await click('lib-deploy:'+binding);await submit('lib-deploy');
  assert.match(await page.locator('#targetRoot option:checked').innerText(),/项目共享/);
  await submit('lib-target');await submit('lib-apply');
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.equal(readFileSync(join(root,'项目 A/.agents/skills/report-writer/assets/示例.txt'),'utf8'),skills[1][1]);
  await manage('removeProject',{id:project});
  await manage('removeAgent',{id:codex});
  await manage('removeAgent',{id});
  renameSync(join(root,'shared'),join(root,'old-shared'));
  await fx.restart();await login();await click('library');await click('lib-groups');
  await page.getByRole('button',{name:'安装组合'}).click();
  const target=join(root,'新工具 ABC','skills');
  await page.fill('[name="customRoot"]',target);
  await submit('lib-target');await has('确认安装 2 项');await shot('skill-install');
  assert.equal(existsSync(target),false);
  await submit('lib-apply');await has('完成 2 项');
  assert.equal(readFileSync(join(target,'city-research/assets/示例.txt'),'utf8'),skills[0][1]);
  assert.equal(existsSync(join(target,'quality-check')),false);
  await page.setViewportSize({width:390,height:844});
  for(const section of ['lib-groups','lib-saved','lib-catalog','lib-public','lib-origins']){
    await click(section);await page.waitForSelector('.tabs .active');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+section);
  }
  await page.setViewportSize({width:1366,height:900});
  const rule=file('opencode/AGENTS.md','全局约定');
  file('opencode/skills/group/prepare/SKILL.md','---\nname: Prepare Report\ndescription: 准备调研报告\n---\n准备');
  await click('tools');await click('addAgent');
  await page.selectOption('select[name="kind"]','opencode');
  assert.equal(await page.inputValue('dialog input[name="path"]'),(await manage('state')).defaults.opencode);
  assert.ok(await page.locator('#openCodeOptions').isVisible());
  await page.fill('dialog input[name="path"]',join(root,'opencode'));
  await submit('agents');await click('lib-tool:globalRules');
  await page.locator('[data-action^="editRule:"]').click();
  await page.fill('dialog textarea[name="text"]','OpenCode 新规则');
  await submit('planRule');await submit('applyRule');
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.equal(readFileSync(rule,'utf8'),'OpenCode 新规则');
  await click('library');await click('lib-groups');
  await page.getByRole('button',{name:'安装组合'}).click();
  await page.selectOption('#targetRoot',{index:1});
  assert.match(await page.locator('#targetRoot option:checked').innerText(),/OpenCode 全局/);
  await submit('lib-target');await submit('lib-apply');
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.ok(existsSync(join(root,'opencode/skills/city-research/SKILL.md')));
  await click('tools');await click('lib-tool:installed');await has('Prepare Report');
  await shot('opencode-skills');
  const oc=(await manage('state')).agents.find(a=>a.kind==='opencode');
  const {id:pid}=await manage('projects',{name:'OpenCode 演示',path:join(root,'项目 B')});
  const {id:bid}=await manage('bind',{project:pid,agent:oc.id});
  await manage('recommendations',{id:bid,names:['prepare']});
  await click('skills');await click('lib-deploy:'+bid);await submit('lib-deploy');
  assert.match(await page.locator('#targetRoot option:checked').innerText(),/OpenCode 项目/);
  await submit('lib-target');await submit('lib-apply');
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.ok(existsSync(join(root,'项目 B/.opencode/skills/prepare/SKILL.md')));
  assert.ok(!existsSync(join(root,'项目 B/.agents')));
  console.log('OpenCode UI passed: registration, rule editing, group restore and project deployment');
  if(process.platform==='win32'){
    const hub=join(root,'独立技能库');
    file('独立技能库/clarify/SKILL.md','---\nname: clarify\ndescription: 明确项目需求\n---\n验证联接');
    await manage('agents',{kind:'dsh',path:join(root,'dsh')});
    await click('library');await click('lib-origins');await click('lib-hub-source:');
    await page.fill('dialog input[name="path"]',hub);
    await submit('lib-hub-source');await submit('lib-hub-apply');
    await has('移除来源');await click('lib-public');
    const external=page.locator('.hubEntry').filter({hasText:'clarify'});
    await external.getByText('安装到…').click();
    const value=await page.locator('#targetRoot option').filter({hasText:'DSH 全局'}).getAttribute('value');
    await page.selectOption('#targetRoot',value);
    assert.equal(await page.inputValue('select[name="mode"]'),'external');
    await page.selectOption('select[name="mode"]','follow');
    await submit('lib-target');await has('跟随公共版');await submit('lib-apply');
    await has('1 个已知入口');await shot('skills-hub');
    await click('lib-origins');await has('解除联接');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'junction overflow');
    await shot('skills-hub-mobile');
    await page.getByText('解除联接',{exact:true}).click();await submit('lib-hub-apply');
    await has('未发现联接');
    assert.equal(existsSync(join(root,'dsh/skills/clarify')),false);
    assert.ok(existsSync(join(fx.dir,'skills-hub/active/clarify/SKILL.md')));
    console.log('Hub UI passed: register external source, shared install, mobile, detach while retaining package');
  }
  assert.deepEqual(errors,[]);
  console.log('Library UI passed: grant, search, multi-save, group, restart without agents, install to a new custom folder and narrow views');
}finally{
  await browser.close();
  await fx.close();
}
