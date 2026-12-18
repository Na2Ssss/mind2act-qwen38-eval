/* Static viewer. All experiment data stays local; nothing is sent to a service. */
(() => {
  'use strict';
  const main = document.getElementById('main');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = n => n == null ? '—' : Number(n).toLocaleString('zh-CN');
  const score = n => n == null ? '—' : Number(n).toFixed(Number.isInteger(n) ? 0 : 2);
  const clock = s => s == null ? '未记录' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2,'0')}`;
  const date = s => s ? new Date(s).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '时间未记录';
  const statuses = {success:'任务成功',partial:'部分得分',unsolved:'任务未完成',ungraded:'未形成有效评分',pending:'待复评'};
  const cameras = {head:'头部',left_wrist:'左腕',right_wrist:'右腕'};
  const reasons = {policy_stop:'Agent 主动结束',physics_budget:'物理预算结束',decision_budget:'模型请求预算结束',wall_budget:'墙钟预算结束'};
  const house = {suite:'all',level:'easy',query:''};
  let run = null, current = 0, logFilter = 'all', logQuery = '', timer = null, serial = 0, timeline = null;
  const preciseClock = seconds => {
    const ms = Math.round(seconds * 1000);
    return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2,'0')}.${String(ms % 1000).padStart(3,'0')}`;
  };

  let stopSimulation = null, wallPosition = 0;

  function timelineScale(steps) {
    const timed = steps.length > 1 && steps.every((s,i) => Number.isFinite(s.t) && (i === 0 || s.t >= steps[i-1].t)) && steps.at(-1).t > steps[0].t;
    const origin = timed ? steps[0].t : 0;
    const starts = steps.map((s,i) => timed ? s.t-origin : i);
    const total = Math.max(starts.at(-1) || 0, timed ? .001 : 1);
    return {timed, origin, starts, total, ends:starts.map((t,i) => starts[i+1] ?? t)};
  }

  function stepAtTime(value) {
    let i = 0;
    while (i+1 < timeline.starts.length && timeline.starts[i+1] <= value) i++;
    return i;
  }

  function badge(r) {return `<span class="status ${esc(r.status)}">${esc(statuses[r.status])}</span>`;}
  function stop() {if(timer){cancelAnimationFrame(timer);timer=null;} const b=document.getElementById('step-play');if(b){b.textContent='▶';b.setAttribute('aria-label','播放执行记录');}}
  function lightbox(src, label) {
    const dialog=document.getElementById('image-dialog');
    document.getElementById('lightbox-image').src=src;
    document.getElementById('lightbox-caption').textContent=label;
    if(!dialog.open)dialog.showModal();
  }
  document.querySelectorAll('.dialog-close').forEach(b=>b.addEventListener('click',()=>b.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
  document.getElementById('about-open').addEventListener('click',()=>document.getElementById('about-dialog').showModal());

  const levels = {easy:'Easy',medium:'Medium',hard:'Hard'};
  const modelNames = {'62':'6.2 Astra','6':'6 Astra','qwen38':'Qwen3.8-27B'};
  const harbor=window.ASTRA_HARBOR;
  const harborCount=Object.values(harbor).reduce((n,batch)=>n+Object.keys(batch).length,0);
  function harborReplay(slug,condition,legend) {
    const result=harbor[condition][slug];
    if(result==null)return '';
    const key=(condition==='calibrated'?'':condition+'/')+slug;
    const params=new URLSearchParams({run:'validation-log/a63/'+key,view:'agent',from:'home',level:house.level,suite:house.suite,q:house.query});
    return `<a class="model-run recent-run" data-model="${condition}" href="results/viewer/#${params}" aria-label="${slug} 6.3 Astra ${legend} 回放"><span>6.3 Astra · ${legend}</span><strong>${score(result)}</strong><span class="replay-link">回放 ↗</span></a>`;
  }
  const pairedModels = ['62','6'];
  const allModels = ['62','6','qwen38'];
  const scoringRelease = window.TASK_INDEX.benchmark_release;
  const taskList = window.TASK_INDEX?.tasks || [];
  const instances = taskList.flatMap(task => Object.values(task.levels));
  const entriesByRun = new Map();
  const runsByLink = new Map();
  for (const task of taskList) {
    for (const [level,cell] of Object.entries(task.levels)) {
      for (const [model,entry] of Object.entries(cell.models)) {
        const slug = task.task.toLowerCase()+'-'+level;
        const link = 'task-'+model+'-'+slug;
        const record = {entry,link,slug,model};
        entriesByRun.set(entry.run,record);
        runsByLink.set(link,record);
        if (entry.previous_run) runsByLink.set(entry.previous_run,record);
      }
    }
  }
  const suiteWeights = {Mind: 1, Act: 1, Mind2Act: 2};
  function tokenSection() {
    const models = ['62','6'];
    // Store costs in ten-millionths of a dollar to sum requests before rounding.
    const usd = units => (units/10000000).toLocaleString('en-US',{style:'currency',currency:'USD'});
    const totals = [0,0], costs = [0,0];
    let trials = 0, requests = 0, input = 0, cached = 0;
    const tableRow = (label,counts,fees) => {
      const cell = (n,fee) => `<td>${fmt(n)}<small class="api-cost">${usd(fee)}</small></td>`;
      return `<tr><th scope="row">${label}</th>${counts.map((n,i)=>cell(n,fees[i])).join('')}${cell(counts[0]+counts[1],fees[0]+fees[1])}</tr>`;
    };
    const rows = Object.entries(levels).map(([level,label]) => {
      const fees = [0,0];
      const counts = models.map((model,i) => {
        let count = 0;
        for (const task of taskList) {
          const u = task.levels[level]?.models[model]?.token_usage;
          if (!u) continue;
          count += u.input + u.output;
          fees[i] += u.usd_units;
          trials++;
          requests += u.requests;
          input += u.input;
          cached += u.cached;
        }
        totals[i] += count;
        costs[i] += fees[i];
        return count;
      });
      return tableRow(label,counts,fees);
    });
    if (!trials) return '';
    return `<section class="task-summary archive-scores token-summary" id="token-usage" aria-labelledby="token-title">
      <div class="score-intro"><h2 id="token-title">Token 与 API 成本</h2><p>${fmt(trials)} 条原始回放、${fmt(requests)} 次模型请求，按 OpenAI Standard 公开价折合 <b>${usd(costs[0]+costs[1])}</b>。缓存命中占输入的 ${(100*cached/input).toFixed(2)}%。</p>
        <div class="token-downloads"><a href="downloads/token-usage-by-trial.csv?release=${encodeURIComponent(scoringRelease)}" download>逐任务明细 CSV</a><a href="downloads/token-usage-summary.csv?release=${encodeURIComponent(scoringRelease)}" download>分组汇总 CSV</a></div>
        <details class="suite-scores"><summary>API 计价口径</summary><p>2026-11-24 标准价，每百万 token 按未缓存输入、缓存读取、输出依次计费。6.2 Astra 为 $8 / $0.40 / $40，6 Astra 为 $10 / $1 / $50。所有请求均在短上下文档，缓存写入为 0。推理已计入输出。金额为 API 等价估算，实际账户支出以账单为准。<a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noreferrer">官方价目表</a></p></details></div>
      <div class="score-table-wrap"><table><caption class="visually-hidden">按难度和模型累计的 token 数量及折算美元</caption>
        <thead><tr><th scope="col">难度</th>${models.map(m=>`<th scope="col">${modelNames[m]}</th>`).join('')}<th scope="col">合计</th></tr></thead>
        <tbody>${rows.join('')}</tbody><tfoot>${tableRow('合计',totals,costs)}</tfoot></table></div></section>`;
  }
  function runTokenUsage(entry, trial) {
    const u = entry?.token_usage;
    if (!u || u.trial !== trial) return '';
    const fields = [['输入',u.input],['其中缓存输入',u.cached],['未缓存输入',u.input-u.cached],['输出',u.output],['其中推理',u.reasoning]];
    return `<details class="task-brief run-token-usage"><summary>Token 用量 · ${fmt(u.input+u.output)} <span>（${fmt(u.requests)} 次模型请求 · 约 ${(u.usd_units/10000000).toLocaleString('en-US',{style:'currency',currency:'USD'})}）</span></summary>
      <dl>${fields.map(([label,n])=>`<div><dt>${label}</dt><dd>${fmt(n)}</dd></div>`).join('')}</dl></details>`;
  }
  function evaluationScore(entry, baseline = false) {
    if (!entry) return null;
    if (!baseline && entry.review?.policy_zero && entry.budget_stop) return 0;
    const value = baseline ? entry.score : entry.review?.score;
    if (!Number.isFinite(value)) return null;
    return entry.budget_stop ? 0 : value;
  }
  function modelScores(model, level = null, baseline = false) {
    const suiteScores = {};
    for (const suite of Object.keys(suiteWeights)) {
      const means = [];
      for (const task of taskList.filter(t => t.suite === suite)) {
        const cells = level === null ? Object.values(task.levels) : [task.levels[level]];
        const paired = cells.filter(cell =>
          cell && (pairedModels.includes(model)
            ? pairedModels.every(m => evaluationScore(cell.models[m],baseline) !== null)
            : evaluationScore(cell.models[model],baseline) !== null)
        );
        if (paired.length) {
          means.push(paired.reduce((sum, cell) => sum + evaluationScore(cell.models[model],baseline), 0) / paired.length);
        }
      }
      suiteScores[suite] = means.length ? means.reduce((sum, n) => sum + n, 0) / means.length : null;
    }
    const weights = Object.entries(suiteWeights);
    const total = weights.every(([suite]) => suiteScores[suite] !== null)
      ? weights.reduce((sum, [suite, weight]) => sum + suiteScores[suite] * weight, 0) / weights.reduce((sum, [,weight]) => sum + weight, 0)
      : null;
    return {suiteScores, total};
  }

  // Observations from the named runs. Each selection opens its recorded step.
  const highlights = [
    {task:'CP05',step:57,photo:'046d5be3bc0741b961188d15',description:'双臂根据示范敲击琴键'},
    {task:'DR2',step:12,photo:'66cc43d1d622ee4b54569d18',description:'根据亮灯位置按下按钮'},
    {task:'M2',step:15,photo:'e47d180cb82cf5e7127f5953',description:'翻开卡片，寻找相同图案'}
  ];
  function libraryRunLink(id,step) {
    const query = new URLSearchParams({run:entriesByRun.get(id).link,from:'home',level:house.level});
    if(house.suite!=='all') query.set('suite',house.suite);
    if(house.query) query.set('q',house.query);
    if(step!=null) query.set('step',step);
    return '#'+query;
  }
  function renderHighlight(index, featured) {
    const {sample, task, entry} = featured[index];
    const preview = document.getElementById('featured-frame');
    preview.href = libraryRunLink(entry.run,sample.step);
    preview.setAttribute('aria-label', task.title+'，查看第 '+sample.step+' 步');
    const image = preview.querySelector('img');
    image.alt = sample.description+'，Agent 第 '+sample.step+' 步的观察';
    image.src = entry.poster.slice(0,entry.poster.lastIndexOf('/')+1)+sample.photo+'.webp';
    preview.querySelector('.feature-title').textContent = task.title;
    preview.querySelector('.feature-meta').textContent = task.suite+' · Hard · 6.2 Astra';
    preview.querySelector('.feature-step').textContent = '步骤 '+sample.step+' ↗';
    main.querySelectorAll('[data-feature]').forEach((btn,i)=>btn.setAttribute('aria-pressed',String(i===index)));
  }
  function taskHash(level=house.level, suite=house.suite, query=house.query) {
    const params=new URLSearchParams({level});
    if(suite!=='all') params.set('suite',suite);
    if(query) params.set('q',query);
    return '#'+params;
  }
  function taskHome() {
    run=null;
    document.title='Mind2Act · 30 项任务轨迹';
    const featured = highlights.flatMap(sample => {
      const task = taskList.find(t => t.task === sample.task);
      const entry = task?.levels.hard?.models['62'];
      return entry?.poster ? [{sample,task,entry}] : [];
    });
    const summaries = baseline => allModels.map(model => ({
      name: modelNames[model],
      ...modelScores(model,null,baseline),
      byLevel: Object.keys(levels).map(level => modelScores(model,level,baseline).total),
      valid: instances.filter(cell => evaluationScore(cell.models[model],baseline) !== null).length
    }));
    const reviewed = summaries(false);
    const pendingTasks = taskList.filter(t => Object.values(t.levels).some(c => pairedModels.some(m => evaluationScore(c.models[m]) === null))).map(t=>t.task);
    const pairs = Object.keys(levels).map(level => taskList.filter(t => ['6','62'].every(m => evaluationScore(t.levels[level].models[m]) !== null)).length);
    const pairCount = pairs.reduce((sum,n)=>sum+n,0);
    const scoreTable = (rows,reference) => `<table><caption class="visually-hidden">${reference ? 'v1.0.7 历史成绩':scoringRelease+' 同题复评分'}</caption>
      <thead><tr><th scope="col">模型</th>${Object.values(levels).map((label,i)=>`<th scope="col">${label}${reference?'':`<small>${pairs[i]}/${taskList.length} 题</small>`}</th>`).join('')}<th scope="col" class="weighted-score">${reference || pairCount===instances.length?'加权总分':'同题加权分'}</th><th scope="col">${reference?'已出分':'已复评'}</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><th scope="row">${r.name}</th>${r.byLevel.map(n=>`<td>${score(n)}</td>`).join('')}<td class="weighted-score">${score(r.total)}</td><td class="graded-count">${r.valid}/${instances.length}</td></tr>`).join('')}</tbody></table>`;
    main.innerHTML = `
      <section class="archive-hero" aria-labelledby="archive-title">
        <div class="archive-intro">
          <h1 id="archive-title"><span>Mind2Act</span>任务轨迹</h1>
          <p>${taskList.length} 项任务 · 3 档难度 · ${entriesByRun.size+harborCount+4} 条回放</p>
          <a class="results-portal" href="results/">查看全部实验结果</a> <button type="button" class="jump-library">浏览任务 <span aria-hidden="true">↓</span></button>
        </div>
        ${featured.length?`<section class="feature-module" aria-label="精选轨迹">
          <a class="feature-frame" id="featured-frame"><img alt="" fetchpriority="high"><div class="feature-caption"><div><small class="feature-meta"></small><strong class="feature-title"></strong></div><span class="feature-step"></span></div></a>
          <div class="feature-picker" role="group" aria-label="选择精选轨迹">${featured.map(({sample,task},i)=>`<button type="button" data-feature="${i}" aria-label="${esc(task.title)}">${esc(sample.task)}</button>`).join('')}</div>
        </section>`:''}
      </section>
      <section class="harbor-index" aria-labelledby="harbor-title">
        <div class="harbor-label"><h2 id="harbor-title">6.3 Astra · 验证集回放</h2><span>同一组 90 个实例 · 纯 RGB · 不可重置</span></div>
        <div class="batch-links">
          <a href="results/#astra63-nocal"><b>无标定</b><span>90 条回放　·　70 题满分</span><strong>75.84 <i>↗</i></strong></a>
          <a href="results/#astra63"><b>有标定</b><span>90 条回放　·　71 题满分</span><strong>77.67 <i>↗</i></strong></a>
          <a href="results/#astra63-alt19"><b>换实例复测</b><span>19 条回放　·　6 题满分</span><strong><i>↗</i></strong></a>
        </div>
        <div class="study-links"><a href="results/calibration/success/#runs">三代 Astra · 270 条轨迹与拟合步骤 ↗</a><a href="results/calibration/success/#pilot">6.2 提示对照 · 4 条轨迹 ↗</a><a href="results/calibration/">相机标定精度 ↗</a></div>
      </section>
      <section class="task-summary archive-scores" aria-labelledby="score-title">
        <div class="score-intro"><h2 id="score-title">${esc(scoringRelease)} 轨迹复评</h2><p>以两版 Astra 均可复评的 ${pairCount} 个同题实例比较，Mind、Act、Mind2Act 权重为 1∶1∶2。因请求触顶结束计 0 分。${pendingTasks.length ? esc(pendingTasks.join('、'))+' 有实例待补证。' : ''}</p><small>${esc(date(window.TASK_INDEX.updated))} 上海时间更新</small></div>
        <div class="score-table-wrap">
          ${scoreTable(reviewed,false)}
          <details class="suite-scores"><summary>按任务类别查看均分</summary>
            <table><caption class="visually-hidden">三个难度合计的各类别均分</caption>
              <thead><tr><th scope="col">模型</th>${Object.keys(suiteWeights).map(suite=>`<th scope="col">${suite}</th>`).join('')}</tr></thead>
              <tbody>${reviewed.map(s=>`<tr><th scope="row">${s.name}</th>${Object.keys(suiteWeights).map(suite=>`<td>${score(s.suiteScores[suite])}</td>`).join('')}</tr>`).join('')}</tbody>
            </table>
          </details>
          <details class="suite-scores"><summary>v1.0.7 全量历史成绩</summary>${scoreTable(summaries(true),true)}</details>
        </div>
      </section>
      ${tokenSection()}
      <section class="task-library" aria-labelledby="task-list-title">
        <div class="library-heading"><h2 id="task-list-title" tabindex="-1">任务档案</h2></div>
        <div class="library-filters">
          <div class="tabs task-suites" role="group" aria-label="任务类别">${['all',...Object.keys(suiteWeights)].map(k=>`<button data-task-suite="${k}" class="tab" aria-pressed="${house.suite===k}">${k==='all'?'全部':k}<span class="tab-count">${taskList.filter(t=>k==='all'||t.suite===k).length}</span></button>`).join('')}</div>
          <div class="task-controls"><div class="level-tabs" role="group" aria-label="选择任务难度">${Object.entries(levels).map(([k,label])=>`<button data-level="${k}" aria-pressed="${house.level===k}">${label}</button>`).join('')}</div>
          <input id="task-search" class="search" type="search" placeholder="搜索名称或编号" aria-label="搜索任务" value="${esc(house.query)}"></div>
        </div>
        <div class="list-caption"><b id="list-count" aria-live="polite"></b><span>6.3 验证集与历史回放 · 得分 / 100</span></div>
        <div id="cards" class="card-grid"></div>
      </section>`;
    if(featured.length) {
      renderHighlight(0,featured);
      main.querySelectorAll('[data-feature]').forEach((button,i)=>button.onclick=()=>renderHighlight(i,featured));
    }
    main.querySelector('.jump-library').onclick=()=>{
      const heading=document.getElementById('task-list-title');
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    };
    function change() {
      history.replaceState(null,'',taskHash());
      const selected = main.querySelector('[data-feature][aria-pressed=true]');
      if(selected) {
        const {entry,sample}=featured[Number(selected.dataset.feature)];
        main.querySelector('#featured-frame').href=libraryRunLink(entry.run,sample.step);
      }
      main.querySelectorAll('[data-level]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.level===house.level)));
      main.querySelectorAll('[data-task-suite]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.taskSuite===house.suite)));
      taskCards();
    }
    main.querySelectorAll('[data-level]').forEach(b=>b.onclick=()=>{house.level=b.dataset.level;change();});
    main.querySelectorAll('[data-task-suite]').forEach(b=>b.onclick=()=>{house.suite=b.dataset.taskSuite;change();});
    main.querySelector('#task-search').oninput=e=>{house.query=e.target.value;change();};
    taskCards();
  }
  function taskCards() {
    const q=house.query.trim().toLowerCase();
    const tasks=taskList.filter(t=>(house.suite==='all'||house.suite===t.suite)&&[t.task,t.title,t.suite,t.levels[house.level].case_id].join(' ').toLowerCase().includes(q));
    document.getElementById('list-count').textContent=levels[house.level]+' · '+tasks.length+' 项任务';
    document.getElementById('cards').innerHTML=tasks.map((t,index)=>{
      const c=t.levels[house.level], options=c.models;
      const slug=t.task.toLowerCase()+'-'+house.level;
      const imageModel=options['62'].poster?'62':options['6'].poster?'6':null;
      const to=m=>libraryRunLink(options[m].run);
      const modelRow=m=>{
        const v=options[m];
        if (!v) return '';
        if (v.pending_status) {
          return `<div class="model-run" data-model="${m}" style="opacity:0.65;cursor:default"><span>${modelNames[m]}<small>${esc(v.pending_status)}</small></span><strong class="ungraded-number">—</strong><span class="replay-link">进行中</span></div>`;
        }
        const value=evaluationScore(v), tag=value===null ? '历史分 '+score(evaluationScore(v,true)) : v.budget_stop?'达到请求上限':'';
        return `<a class="model-run" data-model="${m}" href="${to(m)}" aria-label="${esc(t.task+' '+levels[house.level]+' · '+modelNames[m]+' 回放')}"><span>${modelNames[m]}${tag?`<small>${esc(tag)}</small>`:''}</span><strong class="${value===null?'ungraded-number':''}">${value===null?'待复评':score(value)}</strong><span class="replay-link">回放 ↗</span></a>`;
      };
      return `<article class="run-card library-card" data-task="${esc(t.task)}"><a class="card-image task-photo" href="${to(imageModel||'62')}" aria-label="${esc(t.task+' '+levels[house.level]+' 观察画面回放')}">${imageModel?`<img src="${esc(options[imageModel].poster)}" alt="${esc(t.title+' · '+modelNames[imageModel]+' 观察画面')}" loading="${index<3?'eager':'lazy'}">`:'<span class="image-placeholder">此实例未记录观察图像</span>'}<span class="card-label" data-track="${esc(t.suite)}">${esc(t.suite)}</span></a><div class="card-body"><div class="card-title-row"><h2>${esc(t.title)}</h2><span class="card-task">${esc(t.task)}</span></div>${harborReplay(slug,'nocal','无标定')}${harborReplay(slug,'calibrated','有标定')}${harborReplay(slug,'alt19','换实例')}${modelRow('62')}${modelRow('6')}${modelRow('qwen38')}</div></article>`;
    }).join('')||'<p class="empty">没有匹配的任务。</p>';
  }

  async function route() {
    stop();
    stopSimulation?.(true);
    stopSimulation = null;
    run?.cleanup?.();
    run = null;
    const ticket = ++serial;
    let params = new URLSearchParams(location.hash.slice(1));
    const requested = params.get('run');
    if(requested?.startsWith('validation-log/a63/')||requested?.startsWith('validation-log/strict/rgb-wrist-')){
      location.replace('results/viewer/'+location.hash);
      return;
    }
    const record = runsByLink.get(requested) || entriesByRun.get(requested);
    // Early archive links had the form <task>-<trial suffix>. They refer
    // to different executions, so return to the catalog and discard the step.
    const retiredTrial = !record && /^([a-z0-9]+)-[a-z0-9]{7}$/.exec(requested || '');
    const retired = retiredTrial && taskList.some(t=>t.task.toLowerCase()===retiredTrial[1]);
    if (retired || location.hash==='#astra62') {
      params = new URLSearchParams({level:'easy'});
    } else if (record) {
      params.set('run',record.link);
    }
    const oldFormat = params.has('version');
    params.delete('version');
    if (oldFormat && !params.has('run') && !params.has('level')) params.set('level','easy');
    if (oldFormat || retired || location.hash==='#astra62' || (record && requested!==record.link)) {
      history.replaceState(null,'','#'+params);
    }

    const id = record?.entry.run || params.get('run');
    document.body.classList.toggle('replay-view',Boolean(id));
    document.body.classList.toggle('archive-home',!id);
    if(!id) {
      house.level = Object.hasOwn(levels,params.get('level')) ? params.get('level') : 'easy';
      house.suite = Object.hasOwn(suiteWeights,params.get('suite')) ? params.get('suite') : 'all';
      house.query = params.get('q') || '';
      taskHome();
      return;
    }
    const archivedRetry = /^retry62-(cp01-hard|cp02-medium|cp07-medium|pr4-easy|pr4-medium|pr4-hard)$/.test(id);
    const validationKey = id.startsWith('validation-log/') ? id.slice('validation-log/'.length) : null;
    if (!record && !archivedRetry && !validationKey) {
      main.innerHTML='<div class="empty">没有这条轨迹。<a href="#">返回任务档案 →</a></div>';
      return;
    }
    main.innerHTML='<div class="loading">正在打开执行轨迹…</div>';
    try {
      let trial;
      if (validationKey) {
        const {loadValidationRun} = await import('./../results/validation-replay.js?release=rgb-traces-1218');
        trial = await loadValidationRun(validationKey,taskList);
      } else if (id.startsWith('task-') || archivedRetry) {
        const revision = record?.entry.revision;
        const path = id==='retry62-cp01-hard' ? 'astra62/files/cp01-hard/run.json' : archivedRetry ? 'https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/astra62/files/'+id.slice(8)+'/run.json'
          : 'task-replays/'+record.model+'/'+record.slug+'/'+(revision ? revision+'/' : '')+'run.json';
        const res = await fetch(path);
        if (!res.ok) throw new Error();
        trial = await res.json();
      } else {
        if (!window.TRACE_RUNS[id]) {
          await new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src='data/'+encodeURIComponent(id)+'.js';
            script.onload=()=>{script.remove();resolve();};
            script.onerror=()=>{script.remove();reject(new Error('data file missing'));};
            document.head.appendChild(script);
          });
        }
        trial = window.TRACE_RUNS[id];
      }
      if (ticket!==serial) {trial?.cleanup?.();return;}
      if (trial?.id!==id) throw new Error();
      run=trial;logFilter='all';logQuery='';renderRun();
    } catch {
      if (ticket===serial) main.innerHTML='<div class="empty">暂时无法打开回放。<a href="#">返回任务档案</a></div>';
    }
  }

  function renderRun() {
    timeline=timelineScale(run.steps);
    document.title=`${run.task} ${run.title} · Mind2Act 轨迹`;
    const retry=run.id.startsWith('retry62-');
    const params = new URLSearchParams(location.hash.slice(1));
    const originLevel = params.get('level');
    const fromFit=params.get('from')==='fit';
    const back = fromFit ? 'results/calibration/success/#runs' : params.get('from')==='legacy'?'results/#legacy':run.archiveTab ? 'results/#'+run.archiveTab : params.get('from')==='home' && Object.hasOwn(levels,originLevel)
      ? taskHash(originLevel,Object.hasOwn(suiteWeights,params.get('suite'))?params.get('suite'):'all',params.get('q')||'')
      : taskHash((run.difficulty||'easy').toLowerCase());
    const entry = entriesByRun.get(run.id)?.entry;
    const review = entry?.review;
    const budgetStop = entry?.budget_stop === true;
    const resultScore = entry ? evaluationScore(entry) : run.score;
    const latestBadge = review ? {status:resultScore == null ? 'pending' : resultScore>=100 ? 'success' : resultScore>0 ? 'partial' : 'unsolved'} : run;
    const reviewText = review ? `历史仿真 ${esc(review.sim)} · v1.0.8 复评分 ${review.previous_score == null ? '待补证' : score(review.previous_score)} · ${esc(review.note)}` : '';
    const warning=budgetStop && resultScore !== null && (!review || review.score !== null) ? `<div class="notice">本次因达到 150 次模型请求上限而终止，评测记 0 分。Verifier 记录的原生分为 ${score(review ? review.score : run.score)}。</div>` : (retry||run.id.startsWith('task-'))&&run.exception?`<div class="notice">本次执行中断，未计入有效成绩。 ${esc(run.exception)}</div>`:run.exception?`<div class="notice">${run.primary?'这条主结果保留原生分数，同时记录了执行异常。':'这是历史尝试，不计入主结果。'} ${esc(run.exception)}${run.operator_reason?' · '+esc(run.operator_reason):''}</div>`:!run.primary?'<div class="notice">这是保留的历史尝试，不计入主结果。</div>':'';
    const last=run.steps.at(-1);
    const end=last?.source==='agent'&&last.message&&!last.calls.length?last:null;

    const initialPanel = params.has('step') || params.get('view') === 'agent' || !run.videos.length ? 'agent' : 'sim';
    const tabs = [['sim','仿真回放'],['agent','Agent 执行记录'],['result','评分与下载']];
    main.innerHTML=`
      <a class="back-link" href="${esc(back)}">← ${fromFit?'三代 Astra 回放':(run.archiveTab || params.get('from')==='legacy') ? '实验结果' : '任务档案'}</a>
      <section class="run-heading" data-suite="${esc(run.suite)}">
        <div><p class="eyebrow"><i></i>${esc(run.suite)} <span>/</span> ${esc(run.task)} <span>/</span> ${esc(run.difficulty||'Easy')}</p>
        <h1>${esc(run.title)}<span>${esc(run.task)}</span></h1>
        <div class="run-subtitle"><strong>${esc(run.model)}</strong>${run.condition ? `<span>${esc(run.condition)}</span>` : ''}<span>${date(run.started_at)} 上海时间</span></div></div>
        <div class="run-result"><div class="score">${score(resultScore)}<small>/100</small></div>${badge(latestBadge)}<p>${review ? (resultScore == null ? scoringRelease+' 待补证' : scoringRelease+' 轨迹复评') : '原运行评分'}</p></div>
      </section>
      ${reviewText ? `<p class="review-provenance">${reviewText}</p>` : ''}
      ${warning}
      <div class="run-statline"><span><b>${run.step_count}</b>执行步骤</span>${run.requests!=null?`<span><b>${fmt(run.requests)}</b>模型请求</span>`:''}<span><b>${run.tool_calls}</b>工具调用</span><span><b>${run.image_count}</b>观察图像</span><span><b>${run.physics_s==null?'—':run.physics_s.toFixed(2)} s</b>物理时间</span><span><b>${clock(run.wall_s)}</b>整轮墙钟</span></div>
      ${runTokenUsage(entry,run.trial)}
      <details class="task-brief"><summary>任务说明</summary><p>${esc(run.instruction)}</p></details>
      <nav class="replay-switch" aria-label="回放视图">${tabs.map(([k,l])=>`<button type="button" data-view="${k}" aria-controls="pane-${k}">${l}</button>`).join('')}</nav>
      <section id="pane-sim" class="replay-pane" aria-label="仿真回放" hidden></section>
      <section id="pane-agent" class="replay-pane" aria-label="Agent 执行记录" hidden>${run.steps.length?timelineHTML():''}
<div class="review-stage"><section class="log-panel" aria-label="逐步执行记录"><div class="log-toolbar">${[['all','全部'],['message','消息'],['action','动作'],['observe','图像'],['error','异常']].map(([k,l])=>`<button data-filter="${k}" class="${k==='all'?'active':''}" aria-pressed="${k==='all'}">${l}${k==='error'?` ${run.error_steps.length}`:''}</button>`).join('')}<button class="expand-code" id="expand-code">展开代码</button><input class="log-search" id="log-search" type="search" placeholder="搜索代码与工具输出…" aria-label="搜索执行步骤"></div><div class="log-scroll" id="log-scroll">${run.steps.length?run.steps.map(stepHTML).join(''):'<div class="log-empty">本次没有保存 Agent 执行轨迹。<br>启动或运行在产生完整记录之前结束。</div>'}<div class="log-empty" id="no-steps" hidden>没有匹配的执行步骤。</div></div></section><aside class="side-panel"><section class="media-panel"><div class="panel-title"><i class="dot"></i>Agent 当时看到的图像<small id="observation-number"></small></div><div class="observation"><img id="observation-image" alt="所选步骤的 Agent 观察" hidden><div class="no-image" id="no-observation">该步骤之前没有图像记录</div></div><div class="media-caption"><span id="observation-caption">原始观察 · 不含评分信息</span><span>点击放大 ↗</span></div><div id="observation-thumbs" class="observation-thumbs"></div></section></aside></div></section>
      <section id="pane-result" class="replay-pane" aria-label="评分与下载" hidden><section class="results-block"><div><p class="eyebrow">VERIFIER / AFTER THE RUN</p><h2>Verifier 评分</h2>${reviewText ? `<p>${reviewText}</p>` : ''}<p>${esc(reasons[run.termination]||run.termination||'未记录有效结束原因')}${run.physics_budget_s==null?'':` · 物理预算 ${run.physics_budget_s.toFixed(2)} 秒`}<br>分数与诊断在执行后展示，Agent 当时无法读取。</p>${review?.has_components ? `<details id="review-components"><summary>查看 ${esc(scoringRelease)} 复评分项</summary><pre></pre></details>` : ''}<details><summary>查看原执行记录的评分组件</summary><pre>${esc(JSON.stringify(run.components,null,2))}</pre></details><details><summary>查看运行状态与异常</summary><pre>${esc(JSON.stringify({trial:run.trial,exception:run.exception,exception_message:run.exception_message,termination:run.termination},null,2))}</pre></details><div class="results-links">${review?.report ? `<a href="${esc(review.report)}" download>${esc(scoringRelease)} 复评记录 ↓</a>` : ''}${run.downloads.trajectory?`<a href="${esc(run.downloads.trajectory)}" download>执行轨迹 ↓</a>`:''}${run.downloads.verifier?`<a href="${esc(run.downloads.verifier)}" download>原执行评分记录 ↓</a>`:''}${run.downloads.actions?`<a href="${esc(run.downloads.actions)}" download>机器人动作 ↓</a>`:''}${run.downloads.observations ? `<a href="${esc(run.downloads.observations)}" download>逐步观察数据 ↓</a>` : `<a href="${esc(run.downloads.trajectory?.startsWith('/') ? run.downloads.trajectory.replace(/trajectory\.json\.gz$/,'run.json') : 'downloads/'+encodeURIComponent(run.id)+'.run.json')}" download>原始回放数据 ↓</a>`}</div></div><div><p class="eyebrow">AGENT / FINAL MESSAGE</p><h2>Agent 的最终回复</h2><div class="finish-text">${esc(end?.message||'没有保存最终回复。')}</div><p style="margin-top:10px">任务完成情况以 Verifier 的记录为准。</p></div></section></section>`;

    const details = document.getElementById('review-components');
    if (details) {
      const pre = details.querySelector('pre');
      let loaded = false;
      details.ontoggle = async () => {
        if (!details.open || loaded) return;
        loaded = true;
        pre.textContent = '正在读取复评记录…';
        try {
          const response = await fetch(review.report);
          if (!response.ok) throw new Error();
          const data = await response.json();
          if (data.trial !== entry.token_usage.trial || data.reported_score !== resultScore) throw new Error();
          pre.textContent = JSON.stringify(data.components,null,2);
        } catch {
          pre.textContent = '读取失败，请收起后再展开。';
          loaded = false;
        }
      };
    }
    function mountClips() {
      const pane = document.getElementById('pane-sim');
      if (!run.attempts || run.attempts.length === 1) {
        stopSimulation = window.mountSimulationReplay(pane,run);
        return;
      }
      pane.innerHTML = '<label class="attempt-picker">仿真尝试 <select aria-label="切换仿真尝试"></select></label><div class="attempt-cinema"></div>';
      const select = pane.querySelector('select');
      for (const a of run.attempts) select.add(new Option('第 '+a.number+' 次'+(a.number===run.selectedAttempt?'（计分）':''),a.number));
      const requestedAttempt = Number(params.get('attempt'));
      select.value = run.attempts.some(a=>a.number===requestedAttempt) ? requestedAttempt : run.selectedAttempt;
      const playAttempt = () => {
        stopSimulation?.(true);
        const a = run.attempts.find(a=>a.number===Number(select.value));
        stopSimulation = window.mountSimulationReplay(pane.querySelector('.attempt-cinema'),{...run,videos:a.videos,clock:a.clock});
      };
      select.onchange = () => {
        const query = new URLSearchParams(location.hash.slice(1));
        query.set('attempt',select.value);query.delete('batch');query.delete('press');
        history.replaceState(null,'','#'+query);
        playAttempt();
      };
      playAttempt();
    }
    function selectPanel(name,updateURL) {
      if(name==='sim' && !stopSimulation) mountClips();
      if(name!=='sim') stopSimulation?.();
      if(name!=='agent') stop();
      main.querySelectorAll('[data-view]').forEach(button=>{
        const active = button.dataset.view===name;
        document.getElementById('pane-'+button.dataset.view).hidden = !active;
        button.setAttribute('aria-pressed',String(active));
      });
      if(updateURL){
        const query = new URLSearchParams(location.hash.slice(1));
        query.delete('step');
        query.delete('batch');query.delete('press');
        if(name==='sim' && !run.archiveTab) query.delete('view'); else query.set('view',name);
        if(name==='agent' && run.steps[current]) query.set('step',run.steps[current].id);
        history.replaceState(null,'','#'+query);
      }
      if(name==='agent' && run.steps.length && timeline) setStep(current,true,false);
    }
    current=0;
    const initial = params.get('view')==='result' && !params.has('step') ? 'result' : initialPanel;
    selectPanel(initial,false);
    main.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>selectPanel(button.dataset.view,true));
    main.querySelectorAll('[data-filter]').forEach(b=>b.addEventListener('click',()=>{logFilter=b.dataset.filter;main.querySelectorAll('[data-filter]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});filterSteps();}));
    document.getElementById('log-search').addEventListener('input',e=>{logQuery=e.target.value.toLowerCase();filterSteps();});
    document.getElementById('expand-code').addEventListener('click',e=>{const expanded=e.target.dataset.expanded!=='true';e.target.dataset.expanded=String(expanded);e.target.textContent=expanded?'收起代码':'展开代码';main.querySelectorAll('.tool-call').forEach(d=>d.open=expanded);});
    main.querySelectorAll('[data-select-step]').forEach(b=>b.addEventListener('click',()=>{stop();setStep(Number(b.dataset.selectStep),true);}));
    main.querySelectorAll('[data-image-src]').forEach(b=>b.addEventListener('click',()=>lightbox(b.dataset.imageSrc,b.dataset.imageCaption)));
    document.getElementById('observation-image').addEventListener('click',e=>lightbox(e.target.src,document.getElementById('observation-caption').textContent));
    if(run.steps.length){
      const range=document.getElementById('step-range');
      range.addEventListener('input',e=>{stop();seekWall(Number(e.target.value));});
      range.addEventListener('keydown',e=>{
        const next={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:run.steps.length-1}[e.key];
        if(next!==undefined){e.preventDefault();stop();setStep(next,true);}
      });
      main.querySelectorAll('[data-time-track]').forEach(track=>{
        const seek=e=>{const box=track.getBoundingClientRect();stop();seekWall(Math.max(0,Math.min(1,(e.clientX-box.left)/box.width))*timeline.total);};
        track.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();track.setPointerCapture(e.pointerId);seek(e);});
        track.addEventListener('pointermove',e=>{if(track.hasPointerCapture(e.pointerId))seek(e);});
        track.addEventListener('pointerup',e=>{if(track.hasPointerCapture(e.pointerId))track.releasePointerCapture(e.pointerId);});
      });
      document.getElementById('step-prev').addEventListener('click',()=>{stop();setStep(current-1,true);});
      document.getElementById('step-next').addEventListener('click',()=>{stop();setStep(current+1,true);});
      document.getElementById('step-play').addEventListener('click',play);
      let first=run.steps.findIndex(s=>s.images.length);if(first<0)first=0;
      const target=Number(new URLSearchParams(location.hash.slice(1)).get('step'));
      const requested=params.has('step') ? run.steps.findIndex(s=>s.id===target) : -1;
      setStep(requested>=0?requested:first,initial==='agent',false);
      if(requested>=0 && initial==='agent' && params.get('from')==='fit'){
        main.querySelectorAll('.step.active .tool-call').forEach(call=>{call.open=true});
      }
    }
    window.scrollTo({top:0,behavior:'instant'});
  }

  function timelineHTML() {
    const {timed,starts,ends,total,origin}=timeline;
    const lanes=[['message','消息'],['action','动作'],['observe','观察'],['tool','工具'],['error','异常']];
    const marks=(kind,label)=>run.steps.map((s,i)=>{
      if(!s.kinds.includes(kind))return '';
      const duration=ends[i]-starts[i];
      const interval=timed?(i===run.steps.length-1?'末条记录，未记录后续时长':`到下一条记录 ${(duration).toFixed(3)} 秒`):'时间戳不足，按步骤排列';
      const title=`步骤 ${s.id} · ${label}${timed?' · '+preciseClock(s.t):''} · ${interval}`;
      return `<span class="lane-mark ${kind} has-data ${duration===0?'instant':''}" data-timeline-step="${i}" data-start="${starts[i]}" data-duration="${duration}" style="left:${starts[i]/total*100}%;width:${duration/total*100}%" title="${esc(title)}" aria-hidden="true"></span>`;
    }).join('');
    const ticks=Array.from({length:5},(_,i)=>`<span style="left:${i*25}%">${timed?clock(origin+total*i/4):'步骤 '+(1+Math.round((run.steps.length-1)*i/4))}</span>`).join('');
    return `<section class="timeline" aria-label="执行步骤时间轴">
      <div class="timeline-head"><div><h2>${timed?'Agent 墙钟时间':'Agent 执行步骤'}</h2><p>${timed?'每段从当前记录延伸至下一条，包含期间的推理与等待。':'这条轨迹缺少完整时间戳，按步骤顺序显示。'}</p></div><div class="wall-controls">
      <button class="square-button" id="step-prev" aria-label="上一步">←</button><button class="square-button" id="step-play" aria-label="播放执行记录">▶</button><button class="square-button" id="step-next" aria-label="下一步">→</button>
      ${timed?'<select id="wall-speed" aria-label="执行记录播放倍速"><option value="1">1×</option><option value="4">4×</option><option value="16" selected>16×</option><option value="64">64×</option></select>':''}</div></div><div class="timeline-axis" aria-hidden="true">${ticks}</div>${lanes.map(([k,l])=>`<div class="timeline-lane"><span class="lane-label">${l}</span><div class="lane-track" data-time-track="${k}">${marks(k,l)}<span class="timeline-playhead" aria-hidden="true"></span></div></div>`).join('')}<input id="step-range" class="timeline-range" type="range" min="0" max="${total}" step="${timed?'.001':'1'}" value="0" aria-label="${timed?'按 Agent 记录时间定位':'选择执行步骤'}"><div class="timeline-bottom"><span id="timeline-clock" class="timeline-clock"></span><span>点击轨道定位 · ← → 切换步骤</span></div></section>`;
  }

  function stepHTML(s,i) {
    const source={system:'系统',user:'任务',agent:'Agent'}[s.source]||s.source;
    return `<article class="step ${s.error?'has-error':''}" data-step-index="${i}" id="step-${s.id}"><div class="step-top"><button class="step-number" data-select-step="${i}">STEP ${String(s.id).padStart(2,'0')}</button><span>${esc(source)}</span>${s.error?'<span class="status issue">工具异常</span>':''}<span class="step-time">${clock(s.t)}</span></div>${s.message?`<div class="step-text">${esc(s.message)}</div>`:''}${s.calls.map(c=>`<details class="tool-call"><summary><span class="tool-name">${esc(c.name)}</span><span class="tool-label">${esc(c.code.trim().split('\n')[0].slice(0,100))}</span></summary><pre>${esc(c.code)}</pre></details>`).join('')}${s.outputs.map(o=>`<details class="tool-output ${o.error?'bad':''}"><summary><span>工具返回</span><span class="exit">${o.exit_code!=null?`exit ${esc(o.exit_code)}`:o.session_id!=null?'进程仍在运行':''}</span></summary>${o.text?`<div class="output-preview">${esc(o.text.slice(0,240))}</div><pre>${esc(o.text)}</pre>`:''}</details>`).join('')}${s.images.length?`<div class="step-pictures">${s.images.map((p,j)=>`<button data-image-src="${esc(p)}" data-image-caption="步骤 ${s.id} · 第 ${j+1} 张观察图" aria-label="放大步骤 ${s.id} 的第 ${j+1} 张观察图"><img src="${esc(p)}" alt="步骤 ${s.id} 观察 ${j+1}" loading="lazy"></button>`).join('')}</div>`:''}${s.tokens.prompt_tokens!=null?`<div class="step-tokens">${fmt(s.tokens.prompt_tokens)} input · ${fmt(s.tokens.completion_tokens)} output tokens</div>`:''}</article>`;
  }

  function filterSteps() {
    let count=0;
    main.querySelectorAll('.step').forEach(el=>{const s=run.steps[Number(el.dataset.stepIndex)];const text=[s.message,...s.calls.map(c=>c.name+' '+c.code),...s.outputs.map(o=>o.text)].join('\n').toLowerCase();const show=(logFilter==='all'||s.kinds.includes(logFilter))&&(!logQuery||text.includes(logQuery));el.hidden=!show;count+=show;});
    document.getElementById('no-steps').hidden=!!count;
  }

  function setStep(i, scroll=false, updateURL=true) {
    if(!run||!run.steps.length)return;
    i=Math.max(0,Math.min(run.steps.length-1,i));current=i;
    const s=run.steps[i];
    main.querySelectorAll('.step').forEach(el=>el.classList.toggle('active',Number(el.dataset.stepIndex)===i));
    main.querySelectorAll('.lane-mark').forEach(el=>el.classList.toggle('current',Number(el.dataset.timelineStep)===i));
    showWallPosition(timeline.starts[i]);
    document.getElementById('step-prev').disabled=i===0;
    document.getElementById('step-next').disabled=i===run.steps.length-1;
    if(updateURL){const params=new URLSearchParams(location.hash.slice(1));params.set('step',String(s.id));history.replaceState(null,'','#'+params);}
    let observationIndex=i;while(observationIndex>=0&&!run.steps[observationIndex].images.length)observationIndex--;
    const img=document.getElementById('observation-image');const none=document.getElementById('no-observation');const thumbs=document.getElementById('observation-thumbs');
    if(observationIndex<0){img.hidden=true;none.hidden=false;thumbs.innerHTML='';document.getElementById('observation-number').textContent='';document.getElementById('observation-caption').textContent='该步骤之前没有图像记录';}
    else{
      const observed=run.steps[observationIndex];img.hidden=false;none.hidden=true;
      const showImage=j=>{img.src=observed.images[j];document.getElementById('observation-number').textContent=`${j+1} / ${observed.images.length}`;thumbs.querySelectorAll('button').forEach((b,k)=>b.classList.toggle('active',k===j));};
      document.getElementById('observation-caption').textContent=`来自步骤 ${observed.id} · ${clock(observed.t)}${observationIndex<i?' · 最近一次观察':''}`;
      thumbs.innerHTML=observed.images.map((p,j)=>`<button aria-label="查看第 ${j+1} 张观察图"><img src="${esc(p)}" alt="观察图 ${j+1}"></button>`).join('');
      thumbs.querySelectorAll('button').forEach((b,j)=>b.addEventListener('click',()=>showImage(j)));showImage(0);
    }
    if(scroll){const el=document.getElementById(`step-${s.id}`);if(el.hidden){logFilter='all';logQuery='';document.getElementById('log-search').value='';main.querySelectorAll('[data-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.filter==='all');b.setAttribute('aria-pressed',String(b.dataset.filter==='all'));});filterSteps();}const pane=document.getElementById('log-scroll');pane.scrollTo({top:pane.scrollTop+el.getBoundingClientRect().top-pane.getBoundingClientRect().top,behavior:'instant'});}
  }

  function showWallPosition(position) {
    wallPosition = Math.max(0, Math.min(timeline.total,position));
    const step=run.steps[current];
    const elapsed=timeline.timed ? preciseClock(timeline.origin+wallPosition)+' / '+preciseClock(timeline.origin+timeline.total) : '按序号';
    document.getElementById('timeline-clock').textContent=`STEP ${step.id} / ${run.steps.at(-1).id} · ${elapsed}`;
    main.querySelectorAll('.timeline-playhead').forEach(el=>el.style.left=wallPosition/timeline.total*100+'%');
    const range=document.getElementById('step-range');
    range.value=wallPosition;
    range.setAttribute('aria-valuetext',`步骤 ${step.id}，${elapsed}`);
  }
  function seekWall(position) {
    const index=stepAtTime(position);
    if(index!==current) setStep(index,true);
    showWallPosition(position);
  }
  function play() {
    if(timer){stop();return;}
    if(current===run.steps.length-1)setStep(0,true);
    const button=document.getElementById('step-play');
    button.textContent='Ⅱ';
    button.setAttribute('aria-label','暂停执行记录');
    let last=performance.now();
    const advance=now=>{
      const speed=Number(document.getElementById('wall-speed')?.value||1);
      seekWall(Math.min(timeline.total,wallPosition+(now-last)*speed/1000));
      last=now;
      if(wallPosition>=timeline.total){stop();return;}
      timer=requestAnimationFrame(advance);
    };
    timer=requestAnimationFrame(advance);
  }
  document.addEventListener('keydown',e=>{
    if(!run||!run.steps.length||document.getElementById('pane-agent')?.hidden||document.querySelector('dialog[open]')||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();stop();setStep(current+(e.key==='ArrowRight'?1:-1),true);}
  });
  let resizeFrame;
  window.addEventListener('resize',()=>{
    cancelAnimationFrame(resizeFrame);
    resizeFrame=requestAnimationFrame(()=>{
      const pane=document.getElementById('log-scroll');
      const selected=pane?.querySelector('.step.active:not([hidden])');
      if(selected)pane.scrollTo({top:pane.scrollTop+selected.getBoundingClientRect().top-pane.getBoundingClientRect().top,behavior:'instant'});
    });
  });
  window.addEventListener('hashchange',route);
  route();
})();
