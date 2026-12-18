// Both the archive and results page link to the same per-condition datasets.
window.trajectoryIndex = (base, current = '') => {
  const scores = window.M2A_CATALOG;
  const otherArchive = 'https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/results/';
  const cameras = ['纯 RGB','RGB + 内外参','RGB-D + 内外参'];
  const models = [
    ['6 Astra',       '6-rgb', 'astra6-cal', null],
    ['6.2 Astra',     '62-rgb', 'astra62-cal', 'validation'],
    ['6.2 Astra',     '62-reset-rgb', null, '62-reset-rgbd'],
    ['6.3 Astra',     'astra63-nocal', 'astra63', 'astra63-rgbd']
  ];
  const selected = id => current === id ? ' aria-current="page"' : '';
  function cell(id, name, camera) {
    if (!id) return '<td><span class="catalog-empty" aria-label="暂无实验">—</span></td>';
    const r = scores[id], pending = r.weighted == null;
    const top = pending ? r.total + '/90' : r.weighted.toFixed(2);
    const bottom = pending ? '已出分 · '+r.full+' 满分' : r.full+'/'+r.total;
    const label = name+' '+camera+' '+top+(pending?' 已出分，'+r.full+' 满分':' 分，满分 '+bottom);
    return `<td><a class="catalog-hit${pending?' catalog-active':''}" href="${base}#${id}" aria-label="${label}"${selected(id)}>
      <b>${pending?'<i></i>':''}${top}</b><small>${bottom}</small><span aria-hidden="true">↗</span></a></td>`;
  }
  const rows=models.map(([name,...ids],n)=>{
    const reset = n===2;
    return `<tr><th scope="row">${name}${reset?'<em>可 Reset</em>':''}</th>${ids.map((id,i)=>cell(id,name+(reset?' 可 Reset':''),cameras[i])).join('')}</tr>`;
  }).join('');
  const others=[
    ['Qwen3.8-27B','90 条本地回放','#qwen38'],
    ['Gemini Neon','验证集回放','#neon'],
    ['DeepSeek','M2 Easy · API',otherArchive+'deepseek/m2-easy.html'],
    ['Qwen3.8-27B','M2 Easy · API',otherArchive+'qwen/m2-easy.html'],
    ['Gemini Argon','官方参照','#official']
  ];
  const links = [
    ['CP04 · 三种模式回放','cp04/'],['换实例复测 · 19 题','#astra63-alt19'],
    ['三代自主标定','calibration/success/#runs'],['标定精度','calibration/'],['腕部测深提示','#strict'],
    ['历史复评','#legacy'],['同布局对照','#paired'],['跨布局对照','#compare'],['协议试跑','#pilots']
  ];
  const batches = [['astra6-cal','6 RGB 加标定'],['astra62-cal','6.2 RGB 加标定'],['astra63-rgbd','6.3 RGB-D']];
  const updating = batches.filter(([id])=>scores[id].total<90);
  return `<div class="catalog-group">
    <div class="catalog-head"><h2>GPT 系列</h2><span>点击单元格查看逐题回放</span></div>
    <table class="catalog-matrix" aria-label="GPT 系列按相机观测条件查看回放">
      <thead><tr><th scope="col">模型</th>${cameras.map(t=>'<th scope="col">'+t.replace(' + 内外参','<span> + 内外参</span>')+'</th>').join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="catalog-help">总分按 Mind、Act、Mind2Act 的 1∶1∶2 加权。小字为满分题数 / 已出分题数。6 和 6.2 的纯 RGB 历史组各有 90 条回放，84 题已复评。跨代实例和预算不同。横线表示暂无该组实验。</div>
    ${updating.length ? `<div class="catalog-update">进行中 · 已出分 / 90　｜　最近出分（北京）　${updating.map(([id,label])=>label+' '+scores[id].stamp).join('　·　')}</div>`:''}
    <div class="catalog-extras">${links.map(([text,path])=>`<a href="${base+path}"${selected(path.slice(1))}>${text}</a>`).join('')}</div>
  </div>
  <div class="catalog-group catalog-others" id="others">
    <div class="catalog-head"><h2>其他模型</h2></div>
    <div class="catalog-models">${others.map(([title,desc,path])=>`<a href="${path.startsWith('#')?base+path:path}"${selected(path.slice(1))}><b>${title}</b><small>${desc}</small><span aria-hidden="true">↗</span></a>`).join('')}</div>
  </div>`;
};
