const $ = id => document.getElementById(id);
const el = (tag, text) => Object.assign(document.createElement(tag), {textContent:text ?? ''});
const link = (text, url) => Object.assign(el('a', text), {href:url});
const fmt = x => typeof x === 'number' ? Number(x.toFixed(2)).toString() : '—';
const nc = x => x ?? '—';
const levels = {easy:'Easy',medium:'Medium',hard:'Hard'};
const depth='astra63-rgbd', depth6='astra6-rgbd';
const calibrated={'astra6-cal':'6 Astra','astra62-cal':'6.2 Astra'};
const isCalibrated = id=>Object.hasOwn(calibrated,id);
const firstMiss = row => row.original.score < 100;
const gained = row => firstMiss(row) && row.score === 100;
const depthGroups = [
 [depth, '全部已出分', () => true],
 [depth+'-first19', '首轮未满分', firstMiss],
 [depth+'-gains', '本轮补到满分', gained],
 [depth+'-unique', '仅 RGB-D 满分', row => gained(row) && row.unmarked.score < 100],
 [depth+'-remaining', '两轮均未满分', row => firstMiss(row) && row.score < 100]
];
const depth6Groups = [
 [depth6, '全部已出分', () => true],
 [depth6+'-gains', '新增满分', gained],
 [depth6+'-lost', '满分回落', row => !firstMiss(row) && row.score < 100],
 [depth6+'-remaining', '两轮均未满分', row => firstMiss(row) && row.score < 100]
];
function showDepthGroups(rows, selected, groups) {
 const links=$('depth-groups');
 links.hidden=!rows;
 links.replaceChildren();
 if(!rows)return;
 for(const [hash,label,accept] of groups){
  const a=link(label+' '+rows.filter(accept).length, '#'+hash);
  if(hash===selected)a.setAttribute('aria-current','page');
  links.append(a);
 }
}

const alternate='astra63-alt19', nocal='astra63-nocal';
const signed = v => (v>0?'+':'')+fmt(v);
const scoreGroup = score => score===100?'full':score===0?'zero':'partial';
const states = {graded:'已出分',running:'运行中',queued:'排队中',error:'异常',pending:'待运行'};
const stateScore = r => r?.score != null ? fmt(r.score) : states[r?.status] || r?.status || '待核实';
const legacyModes={'6-rgb':'gpt-6-astra','62-rgb':'gpt-6.2-astra'};
const resetModes={'62-reset-rgb':'rgb','62-reset-rgbd':'rgbd'};
const datasets = [
 ['astra63','6.3 Astra · Harbor','astra63'],
 [depth6,'6 Astra · RGB-D',depth6],
 ['paired','同布局 RGB / RGB-D','paired'], ['strict','纯 RGB · 禁用 reset','strict'], ['legacy','6 与 6.2 Astra','rgb-verifier-history-180'],
 ['validation','RGB-D 验证集','rgbd-validation-90'], ['neon','Gemini Neon','gemini-neon'],
 ['compare','跨布局对照','historical-rgb-rgbd-comparison'], ['pilots','协议试跑','protocol-pilots'],
 ['official','官方 Gemini 参照','gemini-official'],
 ['qwen38','Qwen3.8-27B','qwen38'],
 ...Object.entries(calibrated).map(([id,title])=>[id,title,id]),
 ...Object.keys(legacyModes).map(k=>[k,k,'rgb-verifier-history-180']),
 ...Object.keys(resetModes).map(k=>[k,k,'paired'])
];
const json = async file => {
 const response = await fetch('./data/'+file+'.json'+(file==='rgbd-validation-90'||file===depth||file===depth6||isCalibrated(file)?'?v=depth-archive-20261220023601':''));
 if (!response.ok) throw Error(response.status);
 return response.json();
};
const names = await json('tasks');
let active, display, generation=0;
const catalog=$('catalog');
const byMode=id=>Object.hasOwn(legacyModes,id)||Object.hasOwn(resetModes,id);
const indexHTML=window.trajectoryIndex;
function scrollToSection(id){
 const panel=$(id);
 if(panel) panel.scrollIntoView({block:'start'});
}
catalog.addEventListener('click',e=>{
 const a=e.target.closest('a');
 if(a && a.hash && a.href===location.href)scrollToSection('experiment');
});
const paired = (rows,axis) => {
 const cells=new Map();
 for (const r of rows) {
  const cell=cells.get(r.cell) ?? {cell:r.cell,task:r.task,group:r.group,level:r.level,variants:{}};
  cell.variants[r[axis]]=r; cells.set(r.cell,cell);
 }
 return [...cells.values()];
};
function historyLink(model,r) {
 return '../#run=task-'+(model==='gpt-6-astra'?'6':'62')+'-'+r.task.toLowerCase()+'-'+r.level+'&view=agent&from='+(Object.hasOwn(legacyModes,active)?active:'legacy');
}
const neonUrl = value => { const u = new URL(value); return 'https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/neon'+u.pathname+u.search+u.hash; };
const motionLink = (mode, cell) => link('下载实际动作序列','https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/motion/'+mode+'/'+cell.toLowerCase().replace('/','-')+'.jsonl.gz');
const fields = (values) => Object.entries(values).filter(([,v])=>v!=null).map(([k,v])=>k+'　'+v).join('\n');
function replayLink(key){
 return link('打开逐步回放',((/^(a63\/|a62?\/cal\/|a62?\/rgbd\/)/.test(key)||key.startsWith('strict/rgb-wrist-')) ? './viewer/#' : 'https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/#')+new URLSearchParams({run:'validation-log/'+key,view:'agent'}));
}
function block(title,content){const d=el('div');d.append(el('h3',title),el('pre',content));return d}
function line(title,text){const d=el('div');d.append(el('h3',title),el('p',text));return d}
function metric(label,value){const d=el('div');d.append(el('strong',value),el('span',label));return d}
function showPairedScores(summary) {
 const panel=$('paired-scores');
 panel.replaceChildren();
 panel.hidden=!summary;
 if(!summary)return;
 const table=el('table'), header=table.createTHead().insertRow();
 table.setAttribute('aria-label','同布局验证集成绩');
 for(const label of ['相机','满分任务','Mind','Act','Mind2Act','1∶1∶2 加权总分'])header.append(el('th',label));
 const body=table.createTBody();
 for(const [mode,label] of [['rgb','RGB'],['rgbd','RGB-D']]){
  const scores=summary.by_mode[mode], row=body.insertRow();
  for(const value of [label,scores.full+' / '+summary.complete_pairs,...['Mind','Act','Mind2Act'].map(g=>fmt(scores.groups[g])),fmt(scores.weighted)])row.append(el('td',value));
 }
 panel.append(table);
}
function showHarborScores(s) {
 const panel=$('paired-scores'),table=el('table'),header=table.createTHead().insertRow();
 table.className='level-scores';
 table.setAttribute('aria-label',$('title').textContent+' 各难度得分');
 for (const name of ['难度','加权总分','满分任务','Mind','Act','Mind2Act'])header.append(el('th',name));
 const body=table.createTBody();
 for (const level of ['easy','medium','hard','all']) {
   const record=level==='all'?s:s.levels[level],row=body.insertRow();
   row.append(el('th',levels[level]||'全部'));
   for(const value of [record.weighted.toFixed(2),record.full+' / '+record.total,...['Mind','Act','Mind2Act'].map(g=>fmt(record.groups[g]))])row.append(el('td',value));
 }
 panel.replaceChildren(table);panel.hidden=false;
}
function draw(id,d){
 const s=d.summary, standard=(r)=>[fmt(r.score)];
 const config={rows:d.rows,cols:['得分'],values:standard,metrics:[]};
 if(isCalibrated(id)){
  const stamp=new Date(d.as_of).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  const peer=id==='astra6-cal'?'astra62-cal':'astra6-cal';
  Object.assign(config,{title:calibrated[id]+' · RGB + 内外参',
   note:'三代 Astra 使用相同的验证实例、评分版本和三路 RGB 相机，提供内外参，无深度图，不可重置。每题 30 分钟，推理强度 high。仅展示已出分的题目，横线表示另一模型尚未出分。最近出分于 '+stamp+'（北京时间）。',
   metrics:[...(s.total===90?[['加权总分',fmt(s.weighted)]]:[]),['已出分',s.total+' / 90'],['满分任务',s.full+' / '+s.total],['三代均出分',d.rows.filter(r=>r.peer).length+' / 90'],['模型请求',s.counts.requests.toLocaleString('en-US')],['工具调用',s.counts.calls.toLocaleString('en-US')]],
   cols:[calibrated[id],calibrated[peer],'6.3 Astra','本组请求','仿真时长'],
   values:r=>[fmt(r.score)+(r.timeout?' · 超时':''),fmt(r.peer?.score),fmt(r.original.score),r.requests,fmt(r.ticks/120)+' s']});
 }else if(id===depth6){
  const stamp=new Date(d.as_of).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  Object.assign(config,{title:'6 Astra · RGB-D + 内外参',
   note:'与 6 Astra 的 RGB 加内外参组使用同一批验证实例。本组额外提供对齐的深度图。两组均不可重置，单题限时 30 分钟。深度读取按相机接口调用计数。'+(s.total<90?'优先评测原来未满分的 46 题，暂不计算整组总分。':'')+'更新于 '+stamp+'（北京时间）。',
   metrics:[...(s.total===90?[['加权总分',fmt(s.weighted)]]:[]),['已出分',s.total+' / 90'],['满分任务',s.full+' / '+s.total],['新增满分',s.gains],['满分回落',s.lost],['读取深度的任务',s.used+' / '+s.total]],
   cols:['RGB-D + 内外参','RGB + 内外参','分差','深度读取','模型请求'],
   values:r=>[fmt(r.score)+(r.timeout?' · 超时':''),fmt(r.original.score),signed(r.delta),Object.values(r.depth_reads).reduce((x,y)=>x+y,0),r.requests]});
 }else if(id===depth){
  const stamp=new Date(d.as_of).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  Object.assign(config,{title:'6.3 Astra · RGB-D + 内外参',
   note:'与另外两组逐题使用相同实例，不可重置，每题限时 30 分钟。首轮指 RGB 加内外参组。优先重测该组未满分的 19 题。「仅 RGB-D 满分」指另两种观测条件都没拿到满分。'+(s.total<90?'只列出已出分轨迹，暂不计算整组总分。':'')+'深度读取按相机接口调用计数。更新于 '+stamp+'（北京）。',
   metrics:[...(s.total===90?[['加权总分',fmt(s.weighted)]]:[]),['已出分',s.total+' / 90'],['满分任务',s.full+' / '+s.total],['首轮未满分中已重测',s.previous_failures+' / 19'],['其中本轮满分',s.gains+' / '+s.previous_failures],['深度读取',s.reads.toLocaleString('en-US')]],
   cols:['RGB-D + 内外参','RGB + 内外参','纯 RGB','深度读取','模型请求'],
   values:r=>[fmt(r.score),fmt(r.original.score),fmt(r.unmarked.score),Object.values(r.depth_reads).reduce((x,y)=>x+y,0),r.requests]});
 }else if(byMode(id)){
  const old=Object.hasOwn(legacyModes,id),model=legacyModes[id],mode=resetModes[id],stats=window.M2A_CATALOG[id];
  const rows=d.rows.filter(r=>old?r.model===model:r.mode===mode).map(r=>old?{...r,score:r.score_v109}:r);
  Object.assign(config,{rows,title:old?(id==='6-rgb'?'6 Astra':'6.2 Astra')+' · 纯 RGB':'6.2 Astra · '+(mode==='rgb'?'纯 RGB':'RGB-D + 内外参')+' · 可 Reset',
    note:old?'原始 90 条轨迹可回放。CP06、CP10 的 6 条记录缺少 v1.0.9 复评所需证据，暂不计入总分。请求触顶结束按协议记 0 分。':'固定验证实例，允许重置环境。每题限时 6 小时，按最后一次尝试计分。可在详情查看另一种观测条件的同题回放。',
    metrics:[['加权总分',stats.weighted.toFixed(2)],['满分任务',stats.full+' / '+stats.total],['可回放',rows.length],['模型请求',rows.reduce((sum,r)=>sum+r.requests,0).toLocaleString('en-US')]],
    cols:['得分','模型请求',old?'仿真版本':'重置次数'],values:r=>[r.score==null?'待复评':fmt(r.score),r.requests,old?r.simulation_version:r.reset_count]});
 }else if(id==='qwen38'){
  Object.assign(config,{title:'Qwen3.8-27B · 本地回放',note:'本地推理与 DFlash2，共 90 条轨迹。每题详情保留原评测说明。',metrics:[['可回放',s.total],['满分',s.full],['加权总分',fmt(s.weighted)]],
    cols:['得分','模型请求'],values:r=>[fmt(r.score),nc(r.requests)]});
 }else if(id==='astra63'){
  Object.assign(config,{title:'6.3 Astra · RGB + 内外参',
   note:'三路 RGB 相机，提供内外参，无深度图，不可重置。每题限时 30 分钟，保留结束时的原生得分。Mind、Act、Mind2Act 按 1∶1∶2 加权。PR4、PR5、PR6 使用 SDK 1.0.6，其余使用 1.0.7。',
   metrics:[['加权总分',fmt(s.weighted)],['有效回放',s.total+' / 90'],['满分任务',s.full+' / '+s.total],['工具调用',s.counts.calls.toLocaleString('en-US')],['观察图像',s.counts.observations.toLocaleString('en-US')]],
   cols:['得分','模型请求','执行步骤','仿真时长','录像'],
   values:r=>[fmt(r.score)+(r.timeout?' · 超时':''),r.requests,r.steps,fmt(r.ticks/120)+' s',r.cameras+' 路']});
 }else if(id===nocal){
  Object.assign(config,{
    title:'6.3 Astra · 纯 RGB（无标定）',
    note:'沿用首轮 90 个实例，隐藏相机内外参与腕部安装变换。两组均使用三路 RGB，无深度图，不可重置，每题限时 30 分钟。总分按 1∶1∶2 加权。点击详情可比较同一实例的首轮表现，拟合步骤直达工具输出。',
    metrics:[['加权总分',fmt(s.weighted)],['较首轮',signed(s.weighted-s.original_weighted)],['满分任务',s.full+' / '+s.total],['前 15 步出现拟合',d.rows.filter(r=>r.fit?.ordinal<=15).length+' / '+s.total],['模型请求',s.counts.requests.toLocaleString('en-US')]],
    cols:['无标定','有标定','分差','位置误差','模型请求'],
    values:r=>[fmt(r.score)+(r.timeout?' · 超时':''),fmt(r.original.score),signed(r.delta),r.fit?.position!=null?(r.fit.flag==='可比'?fmt(r.fit.position)+' mm':'高度特例'):'—',r.requests]});
 }else if(id===alternate){
  Object.assign(config,{
   title:'6.3 Astra · 换实例复测',
   note:'首轮未满分的 19 题各换一个同难度的验证实例，模型和评测设置保持一致。15 题更换了 seed，M1 三档和 P2 Hard 的 seed 固定为 0，场景配置不同。下方均分只比较这 19 题，首轮 90 题总分保持不变。',
   metrics:[['复测满分',s.full+' / '+s.total],['首轮均分',fmt(s.original_mean)],['复测均分',fmt(s.mean)],['均分变化',signed(s.mean-s.original_mean)],['提高 / 持平 / 下降',[s.improved,s.tied,s.worse].join(' / ')]],
   cols:['复测得分','首轮得分','分差','模型请求','录像'],
   values:r=>[fmt(r.score)+(r.timeout?' · 超时':''),fmt(r.original.score),signed(r.delta),r.requests,r.cameras+' 路']
  });
 }else if(id==='paired'){
  const p=s.paired_mean,stamp=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date(d.as_of));
  Object.assign(config,{title:'6.2 Astra · 同布局相机对照',note:'每题固定验证实例与 seed，仅改变相机输入。两组均允许 Agent reset，按最后一次尝试评分，每题墙钟上限 6 小时。配对均分按题目平均，加权总分按 Mind、Act、Mind2Act 的 1∶1∶2 计算。快照时间 '+stamp+'（北京时间）。本次快照中，运行 '+(s.status_counts.running||0)+' 项，排队 '+(s.status_counts.queued||0)+' 项，异常 '+(s.status_counts.error||0)+' 项。',rows:paired(d.rows,'mode'),cols:['RGB','RGB-D','差值'],metrics:[['已出分',s.graded+' / '+s.total],['完整配对',s.complete_pairs+' / 90'],['配对均分 · RGB',fmt(p.rgb)],['配对均分 · RGB-D',fmt(p.rgbd)]],
  values:r=>{const {rgb,rgbd}=r.variants;return [stateScore(rgb),stateScore(rgbd),rgb.score!=null&&rgbd.score!=null?fmt(rgbd.score-rgb.score):'—']}});
 }else if(id==='strict'){
  Object.assign(config,{title:'6.2 Astra · 纯 RGB，禁用 reset',note:'三路 RGB 相机，每次独立会话最多 150 次模型请求。提示组获得腕部多视角测深建议；对照组使用原提示。每行是一局，触及请求上限按协议记 0。',cols:['实验','得分','模型请求'],values:r=>[r.kind+' · '+(r.arm==='control'?'无提示':'腕部提示'),fmt(r.score),r.requests],metrics:[['已判分会话',s.runs],['验证布局',s.cells],['满分会话',s.full]]});
 }else if(id==='legacy'){
  Object.assign(config,{title:'6 Astra 与 6.2 Astra · 历史 RGB 回放',note:'每个模型各 90 条轨迹。表中显示 v1.0.9 协议分，详情保留原始成绩、各版复评分和逐步回放。CP06、CP10 的 12 条记录待核实；请求预算触顶的已确认记录按协议计 0。',rows:paired(d.rows,'model'),cols:['6 Astra','6.2 Astra'],metrics:[['原始轨迹',s.original_results],['v1.0.9 有报告分',s.v109_verified],['待核实',s.original_results-s.v109_verified]],values:r=>['gpt-6-astra','gpt-6.2-astra'].map(k=>fmt(r.variants[k].score_v109))});
 }else if(id==='validation'){
  Object.assign(config,{title:'6.2 Astra · RGB-D 验证集',note:'原满分 54 题保留，其余 36 题中已有 '+s.harbor+' 题用新版 Harbor 同实例成绩替换，新增 '+s.harbor_full+' 题满分。未出新分的题目沿用原分。两组都提供深度和内外参，均无重置。原版最多 150 次请求，触顶计 0。Harbor 每题 30 分钟，不限请求次数。',cols:['得分','协议','模型请求'],values:r=>[fmt(r.score),r.key?'Harbor':'原版',nc(r.requests)],metrics:[['加权总分',fmt(s.weighted_score)],['满分',s.full_scores+' / 90'],...Object.entries(s.by_difficulty).filter(([k])=>k!=='all').map(([k,v])=>[levels[k],fmt(v.weighted_score)])]});
 }else if(id==='compare'){
  Object.assign(config,{title:'6.2 Astra · 历史 RGB 与验证集 RGB-D',note:'两轮同时改变了相机输入和场景布局。84 项双方都有分，实际实例全部不同；分差包含场景变化的影响。同布局实验可在目录的「同布局对照」查看。',cols:['历史 RGB','验证集 RGB-D','差值'],values:r=>[fmt(r.rgb_score),fmt(r.rgbd_score),fmt(r.delta)],metrics:[['双方有分',s.overall.count+' / 90'],['加权分 · RGB',fmt(s.weighted.rgb)],['加权分 · RGB-D',fmt(s.weighted.rgbd)],['Mind2Act 差值',fmt(s.groups.Mind2Act.delta)]]});
 }else if(id==='pilots'){
  Object.assign(config,{title:'接口与 SDK · 协议试跑',note:'逐条保留协议设置、终止原因和有据可查的得分。同一任务可能出现多次。下载文件另列排除的异常尝试及历史动作重放。',cols:['协议','报告分','模型请求'],values:r=>[r.protocol,fmt(r.score),nc(r.requests)],metrics:[['归档试跑',s.archived_attempts],['有报告分',s.reported_scores],['排除的关节 SDK 尝试',s.additional_excluded_joint_sdk_attempts],['另存动作重放',s.historical_action_replays]]});
 }else if(id==='official'){
  Object.assign(config,{title:'Gemini 4 Argon · 官方 Agent 榜',note:'独立的官方参照。每个任务难度在 Clean 和 Random 下各有 5 个有效样本。分数与示例视频取自 Mind2Act 官方模型页。',rows:d.rows.map(r=>({...r,level:r.difficulty,cell:r.task+'/'+r.difficulty})),cols:['Clean','Random','均分'],values:r=>['clean','random','mean'].map(k=>fmt(r.metrics[k].score)),metrics:[['官方总分',fmt(s.Overall.mean.score)],['Clean 样本',d.valid.clean],['Random 样本',d.valid.random]]});
 }else if(id==='neon'){
  Object.assign(config,{title:'Gemini 4 Neon (High) · 验证集',note:'原实验覆盖 30 个任务、三个难度，每格一例。S1 Easy 发生基础设施异常，原报告按 89 项有效成绩统计。详情可打开对应的原始回放。',rows:d.rows.map(r=>({...r,level:r.difficulty,cell:r.task+'/'+r.difficulty})),cols:['报告分','判定','物理步'],values:r=>[fmt(r.score),r.infraError?'基础设施异常':r.success?'成功':'未完成',nc(r.ticks)],metrics:[['原报告加权分',fmt(d.modelSummary.weighted_score_112)],['有效成绩',d.modelSummary.valid_cells+' / 90'],['任务成功',d.modelSummary.passed_cells],['Mind2Act 均分',fmt(d.modelSummary.category_summary.mind2act.mean_score)]]});
 }
 return config;
}
function harborDetails(r,heading){
 const reason=r.timeout?'达到 30 分钟时限':({completed:r.score===100?'任务完成':'环境结束',policy_stop:'Agent 主动结束',task_failure:'任务失败',physics_budget:'物理时限结束'}[r.termination]||r.termination);
 const d=block(heading,fields({'得分':fmt(r.score),'终止原因':reason,'模型请求':r.requests,'工具调用':r.calls,'观察图像':r.observations,'Agent 用时':fmt(r.wall_s/60)+' 分钟','仿真时长':fmt(r.ticks/120)+' 秒','评测 SDK':r.sdk,'Seed':r.seed,'实例 ID':r.case_id}));
 d.append(replayLink(r.key),el('br'),link('仿真回放','./viewer/#run=validation-log/'+r.key+'&view=sim'),el('br'),link('下载 Verifier 报告','./reports/'+r.key+'.json'));
 return d;
}
let events;
async function showDetails(r){
 const target=$('detail-body'),dialog=$('details');
 target.replaceChildren(); $('detail-title').textContent=(names[r.task]||r.task)+' · '+levels[r.level];
 if(!dialog.open)dialog.showModal();
 const token=Symbol();target.renderToken=token;
 const addEvents=async(key,parent)=>{
  try{
   events??=json('tool-events');const data=await events;
   if(target.renderToken!==token || !data[key])return;
   const accordion=el('details');accordion.append(el('summary','工具调用时刻（'+data[key].length+'）'),el('pre',data[key].map(([ms,name])=>(ms/1000).toFixed(2)+' s　'+name).join('\n')||'未记录工具调用'));parent.append(accordion);
  }catch{if(target.renderToken===token)parent.append(el('p','工具时间记录暂时无法读取。'))}
 };
 if(isCalibrated(active)){
  target.append(harborDetails(r,calibrated[active]+' · 本组'));
  if(r.peer)target.append(harborDetails(r.peer,active==='astra6-cal'?'6.2 Astra':'6 Astra'));
  target.append(harborDetails(r.original,'6.3 Astra'));
 }else if(active===depth6){
  const {head,left_wrist,right_wrist}=r.depth_reads;
  target.append(block('深度读取次数',fields({'头部':head||0,'左腕':left_wrist||0,'右腕':right_wrist||0})));
  target.append(harborDetails(r,'6 Astra · RGB-D + 内外参'),harborDetails(r.original,'6 Astra · RGB + 内外参'),harborDetails(r.peer,'6.3 Astra · RGB-D + 内外参'));
 }else if(active===depth){
  const {head,left_wrist,right_wrist}=r.depth_reads;
  target.append(block('深度读取次数',fields({'头部':head||0,'左腕':left_wrist||0,'右腕':right_wrist||0})));
  target.append(harborDetails(r,'RGB-D + 内外参'),harborDetails(r.original,'RGB + 内外参'),harborDetails(r.unmarked,'纯 RGB'));
 }else if(active==='qwen38'){
  target.append(line('本地运行',r.note),link('打开逐步回放','../#run='+r.run+'&view=agent&from=qwen38'));
 }else if(active==='astra63'){
  target.append(harborDetails(r,'验证实例'));
 }else if(active===nocal){
  const columns=el('div');columns.className='comparison';
  columns.append(harborDetails(r,'无标定'),harborDetails(r.original,'首轮 · 有标定'));target.append(columns);
  if(r.fit){
   const v=r.fit,show=(x,suffix)=>x==null?'—':Number(x.toFixed(3))+suffix;
   const fit=block('腕部投影拟合',fields({'首次拟合工具序号':v.ordinal,'拟合输出步骤':v.step,'焦距相对误差':show(v.f,'%'),'位置误差':show(v.position,' mm'),'旋转误差':show(v.angle,'°'),'20 cm 平面 RMS':show(v.rms,' mm'),'口径':v.flag,'判分记录':v.fact||null}));
   fit.append(link('查看拟合输出',replayLink(r.key).href+'&step='+v.step),el('br'),link('查看相机参数与真值','./calibration/#'+r.key.split('/').pop()));
   target.append(fit);
  }else target.append(el('p','未在工具记录中找到三维投影拟合代码。'));
 }else if(active===alternate){
  const columns=el('div');columns.className='comparison';
  columns.append(harborDetails(r,'复测 · 实例 '+String(r.instance_no).padStart(2,'0')),harborDetails(r.original,'首轮 · 实例 01'));
  target.append(columns);
 }else if(active==='paired'||Object.hasOwn(resetModes,active)){
  if(active!=='paired'){
   const other=display.pairs.get(r.cell);
   r={...r,variants:{[r.mode]:r,[other.mode]:other}};
  }
  for(const [k,v] of Object.entries(r.variants)){
   const d=block(k==='rgb'?'RGB':'RGB-D',fields({'状态':states[v.status]||v.status,'协议分':v.score,'模型请求':v.requests,'Reset 次数':v.reset_count,'计分尝试':v.selected_attempt,'终止原因':v.termination,'Verifier 物理步':v.verifier?.ticks,'评分版本':v.verifier?.scoring_version,'验证实例':v.case_id,'Seed':v.seed}));target.append(d);if(v.status==='graded'){d.append(replayLink(k+'/'+r.cell.toLowerCase().replace('/','-')),el('br'));d.append(link('下载 Verifier 报告','./reports/'+k+'/'+r.cell.toLowerCase().replace('/','-')+'.json'));d.append(el('br'),motionLink(k,r.cell));addEvents(k+'/'+r.cell,d);}
  }
 }else if(active==='strict'){
  target.append(block(r.kind,fields({'模型请求':r.requests,'提示':r.arm==='control'?'无提示':'腕部多视角测深','协议分':r.score,'原生分':r.native_score,'结束原因':r.termination,'验证实例':r.case_id,'Seed':r.seed})),replayLink(r.key),el('br'),link('下载 Verifier 报告','./reports/'+r.key+'.json'));
 }else if(active==='legacy'||Object.hasOwn(legacyModes,active)){
  if(active!=='legacy')r={...r,variants:{[r.model]:r}};
  for(const [k,v] of Object.entries(r.variants)){const d=block(k==='gpt-6-astra'?'6 Astra':'6.2 Astra',fields({'原始分':fmt(v.score_original),'v1.0.7':fmt(v.score_v107),'v1.0.8':fmt(v.score_v108),'v1.0.9':fmt(v.score_v109),'仿真版本':v.simulation_version,'模型请求':v.requests}));d.append(link('打开逐步回放',historyLink(k,r)));target.append(d)}
 }else if(active==='validation'){
  if(r.key){
   const detail=harborDetails(r,'6.2 Astra · RGB-D + 内外参 · Harbor');
   if(r.spec_change)detail.append(el('br'),el('span','与原版相比，'+r.spec_change));
   detail.append(el('br'),el('span','原版得分 '+fmt(r.previous_score)+' · '),replayLink('validation/'+r.key.split('/').pop()));
   target.append(detail);return;
  }
  target.append(block('任务记录',fields({'协议分':r.score,'原生分':r.native_score,'模型请求':r.requests,'结束原因':r.termination,'验证实例':r.case_id,'Seed':r.seed})));target.append(replayLink('validation/'+r.cell.toLowerCase().replace('/','-')),el('br'));target.append(link('下载 Verifier 报告','./reports/validation/'+r.cell.toLowerCase().replace('/','-')+'.json'));target.append(el('br'),motionLink('validation',r.cell));addEvents('validation/'+r.cell,target);
 }else if(active==='official'){
  target.append(link('官方模型报告',display.source));for(const k of ['clean','random']){const d=line(k==='clean'?'Clean':'Random','有效样本 '+r.metrics[k].valid+' · 均分 '+fmt(r.metrics[k].score));(r.exampleVideos[k]||[]).forEach((v,i)=>{d.append(link('示例 '+(i+1)+'　',v.head))});target.append(d)}
 }else if(active==='neon'){
  target.append(block('验证结果',fields({'报告分':fmt(r.score),'结束原因':r.termination,'物理步':r.ticks,'验证实例':r.caseId})),link('打开完整逐步回放',neonUrl(r.replay)),el('br'),link('查看 Verifier 记录',neonUrl(r.evidence)));
  if(r.videos){
   const names={head:'头部相机',left_wrist:'左腕相机',right_wrist:'右腕相机'};
   for(const [view,url] of Object.entries(r.videos)){
    if(!url)continue; const v=el('video');v.controls=true;v.preload='none';v.playsInline=true;v.style.width='100%';v.src=neonUrl(url);target.append(el('h3',names[view]||view),v);
   }
  }
 }else if(active==='compare'){
  target.append(block('逐项对照',fields({'RGB':fmt(r.rgb_score),'RGB-D':fmt(r.rgbd_score),'差值':fmt(r.delta),'同一实例':r.same_instance?'是':'否','相同 seed 数值':r.same_seed?'是':'否'})));
 }else target.append(block('试跑记录',fields({'模型':r.model,'协议':r.protocol,'报告分':fmt(r.score),'原生分':fmt(r.native_score),'结束原因':r.termination,'状态':r.status,'物理步':r.ticks})));
}
function filter(){
 if(!display)return;
 const term=$('q').value.trim().toLowerCase(), body=$('body');body.replaceChildren();
 const compare=active===alternate||active===nocal;
 const scores=!$('score-filter').hidden;
 const subset=display.rows.filter(r=>(!$('group').value||r.group===$('group').value)&&(!$('level').value||r.level===$('level').value)&&(!scores||!$('outcome').value||(r.score!=null&&scoreGroup(r.score)===$('outcome').value))&&[r.cell,names[r.task],r.title].join(' ').toLowerCase().includes(term));
 for(const r of subset){
  const tr=el('tr'),td=el('td',r.task+' · '+(names[r.task]||r.title||r.task));
  td.append(el('small',r.group));tr.append(td,el('td',levels[r.level]));
  display.values(r).forEach((v,i)=>{const td=el('td',v);td.dataset.label=display.cols[i];tr.append(td)});
  const cell=el('td'),b=el('button','详情');
  b.type='button';b.className='detail';b.setAttribute('aria-label',r.cell+' 详情');b.onclick=()=>showDetails(r);
  const slug=r.cell.toLowerCase().replace('/','-');
  if(Object.hasOwn(legacyModes,active))cell.append(link('逐步回放',historyLink(r.model,r)),' ');
  if(active==='qwen38')cell.append(link('逐步回放','../#run='+r.run+'&view=agent&from=qwen38'),' ');
  if(active==='validation'||Object.hasOwn(resetModes,active))cell.append(replayLink(active==='validation'&&r.key?r.key:(resetModes[active]||'validation')+'/'+slug),' ');
  if(active==='neon'&&r.replay)cell.append(link('逐步回放',neonUrl(r.replay)),' ');
  if(active==='strict'&&r.key.startsWith('strict/rgb-wrist-'))cell.append(replayLink(r.key),' ');
  if(active==='astra63'||active===depth||active===depth6||isCalibrated(active)||compare){
   const addReplay=(row,label)=>{
    const a=replayLink(row.key);a.textContent=label;a.setAttribute('aria-label',r.cell+' '+label);cell.append(a,' ');
   };
   if(active===depth){
    addReplay(r,'逐步回放');
    if(r.task==='CP04'&&r.level!=='hard')cell.append(link('对照','./cp04/#s'+(r.level==='easy'?1:2)),' ');
   }else if(compare){
    tr.dataset.result=scoreGroup(r.score);
    tr.dataset.change=r.delta>0?'gain':r.delta<0?'loss':'same';
    if(active===nocal){
     addReplay(r,'逐步回放');
     if(r.fit)cell.append(link('拟合步骤',replayLink(r.key).href+'&step='+r.fit.step),' ');
    }else{addReplay(r,'复测回放');addReplay(r.original,'首轮回放');}
   }else addReplay(r,'逐步回放');
  }
  cell.append(b);tr.append(cell);body.append(tr);
 }
 $('count').textContent=subset.length+' 条记录';if(!subset.length){const tr=el('tr'),cell=el('td','没有匹配的任务。');cell.colSpan=display.cols.length+3;tr.append(cell);body.append(tr)}
}
async function select(){
 const n=++generation;
 const route=location.hash.slice(1);
 const groups=route.startsWith(depth6)?depth6Groups:depthGroups;
 const cohort=groups.find(([id])=>id===route);
 const hash=cohort?groups[0][0]:route, compare=hash===alternate||hash===nocal||hash===depth;
 const anchor=hash==='catalog'||hash==='others';
 if(anchor && display){scrollToSection(hash);return;}
 const [study,,baseFile]=datasets.find(x=>x[0]===(compare?'astra63':hash))||datasets[0];
 const id=compare?hash:study, file=compare?hash:baseFile;
 catalog.innerHTML=indexHTML('./',hash);
 try{
 const peerId=id==='astra6-cal'?'astra62-cal':'astra6-cal';
 const [data,peer]=await Promise.all([json(file),isCalibrated(id)?json(peerId):null]);
 if(generation!==n)return;
 if(peer){
   const byCase=new Map(peer.rows.map(r=>[r.case_id,r]));
   for(const r of data.rows)r.peer=byCase.get(r.case_id);
 }
 active=id;display=draw(id,data);display.source=data.source;
 showDepthGroups(cohort?data.rows:null,route,groups);
 if(cohort)display.rows=data.rows.filter(cohort[2]);
 if(Object.hasOwn(resetModes,id))display.pairs=new Map(data.rows.filter(r=>r.mode!==resetModes[id]).map(r=>[r.cell,r]));
 $('case-link').hidden=study!=='astra63';
 $('harbor-runs').hidden=study!=='astra63';
 $('calibrated-runs').hidden=!(isCalibrated(id)||id==='astra63');
 for(const a of $('calibrated-runs').querySelectorAll('a')){
  if(a.hash==='#'+id)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
 }
 for(const a of $('harbor-runs').querySelectorAll('a')){
  if(a.hash==='#'+id)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
 }
 $('score-filter').hidden=!(compare||isCalibrated(id)||id===depth6||id==='astra63'||byMode(id)||id==='validation'||id==='qwen38'); $('cal-link').hidden=id===depth||(study!=='astra63'&&study!=='legacy'); $('pilot-link').hidden=study!=='strict';
 for(const x of ['q','group','level','outcome'])$(x).value='';
 $('download').textContent=byMode(id)||id===depth||id===depth6?'下载该批次全部数据':'下载实验数据';
 $('title').textContent=display.title;$('note').textContent=display.note;$('metrics').replaceChildren(...display.metrics.map(([a,b])=>metric(a,b)));$('download').href='./data/'+file+'.json'+(id==='validation'?'?v=depth-archive-20261220023601':'');
 if(id==='validation'||id==='astra63'||id===nocal||((id===depth||id===depth6||isCalibrated(id))&&data.summary.total===90))showHarborScores(data.summary);else showPairedScores(id==='paired'&&data.summary.by_mode?data.summary:null);
 $('body').closest('table').classList.toggle('harbor-records',study==='astra63'&&id!==depth);
 $('body').closest('table').classList.toggle('alternate',compare&&id!==depth);
 const tr=el('tr');for(const name of ['任务','难度',...display.cols,'记录'])tr.append(el('th',name));$('head').replaceChildren(tr);
 const table=$('body').closest('table');
 table.classList.toggle('single-archive',isCalibrated(id)||id===depth6||id===depth||id==='qwen38'||byMode(id)||id==='validation'||id==='neon');
 filter();
 if(hash)scrollToSection(anchor?hash:cohort&&route!==depth?'depth-groups':'experiment');
 }catch(e){if(n===generation){display=null;showPairedScores(null);$('title').textContent='实验数据暂时无法读取';$('note').textContent=String(e);$('body').replaceChildren();$('metrics').replaceChildren();$('head').replaceChildren();$('count').textContent=''}}
}
for(const id of ['q','group','level','outcome'])$(id).addEventListener('input',filter);
$('close').onclick=()=>$('details').close();$('details').addEventListener('close',()=>{for(const v of $('details').querySelectorAll('video'))v.pause()});window.addEventListener('hashchange',select);select();
