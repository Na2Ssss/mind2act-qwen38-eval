// Both the archive and results page link to the same per-condition datasets.
window.trajectoryIndex = (base, current = '') => {
  const scores = window.M2A_CATALOG;
  const otherArchive = 'https://mind2act-protocol-trajectories-20261117.na2ss.chatgpt.site/results/';
  const cameras = ['纯 RGB','RGB + 内外参','RGB-D + 内外参'];
  const models = [
    ['6 Astra',       '6-rgb', 'astra6-cal', 'astra6-rgbd'],
    ['6.2 Astra',     '62-rgb', 'astra62-cal', 'validation'],
    ['6.3 Astra',     'astra63-nocal', 'astra63', 'astra63-rgbd']
  ];
  const selected = id => current === id ? ' aria-current="page"' : '';
  // A shared 0–100 scale keeps the colors comparable across all three models.
  const palette = ['#f0f8f6','#c8eae3','#80cbbd','#16766b','#083d42'];
  function scoreTint(score) {
    const t = Math.max(0, Math.min(100,score)) / 25;
    const i = Math.min(palette.length - 2, Math.floor(t));
    const fraction = t - i;
    const rgb = [1,3,5].map(offset => {
      const channel = color => parseInt(color.slice(offset,offset+2),16);
      return Math.round(channel(palette[i]) * (1 - fraction) + channel(palette[i+1]) * fraction);
    });
    return 'rgb('+rgb.join(',')+')';
  }
  function cell(id, name, camera) {
    if (!id) return '<td><span class="catalog-empty">未评测</span></td>';
    const r = scores[id], pending = r.weighted == null;
    const top = pending ? r.total + '/90' : r.weighted.toFixed(2);
    const bottom = pending ? '已出分 · '+r.full+' 满分' : '满分 '+r.full+'/'+r.total;
    const label = name+' '+camera+' '+top+(pending?' 已出分，'+r.full+' 满分':' 分，'+bottom);
    const tone = pending ? ' catalog-active' : r.weighted >= 68 ? ' catalog-deep' : '';
    const tint = pending ? '' : ` style="--cell:${scoreTint(r.weighted)}"`;
    return `<td><a class="catalog-hit${tone}"${tint} href="${base}#${id}" aria-label="${label}"${selected(id)}>
      <b>${pending?'<i></i>':''}${top}</b><small>${bottom}</small><span aria-hidden="true">↗</span></a></td>`;
  }
  const rows=models.map(([name,...ids])=>
    `<tr><th scope="row">${name}</th>${ids.map((id,i)=>cell(id,name,cameras[i])).join('')}</tr>`
  ).join('');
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
    ['历史复评','#legacy'],['跨布局对照','#compare'],['协议试跑','#pilots']
  ];
  const batches = [['astra6-rgbd','6 RGB-D'],['astra6-cal','6 RGB 加标定'],['astra62-cal','6.2 RGB 加标定'],['astra63-rgbd','6.3 RGB-D']];
  const updating = batches.filter(([id])=>scores[id].total<90);
  return `<div class="catalog-group">
    <figure class="catalog-figure">
    <div class="catalog-head"><h2>GPT 系列</h2>
      <span class="catalog-key">加权总分 <span>0</span><i style="background:linear-gradient(90deg,${palette.join(',')})"></i>100</span>
    </div>
    <table class="catalog-matrix" aria-label="三代 Astra 在三种相机输入下的加权总分与满分题数" aria-describedby="catalog-note">
      <thead><tr><th scope="col">模型</th>${cameras.map(t=>'<th scope="col">'+t.replace(' + 内外参','<span> + 内外参</span>')+'</th>').join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <figcaption id="catalog-note" class="catalog-help">
      <span>总分按 Mind、Act、Mind2Act 的 1∶1∶2 加权。小字为满分题数 / 已出分题数。</span>
      <span>6 和 6.2 的纯 RGB 组各有 90 条回放，其中 84 题已复评。各组的验证实例和预算可能不同。</span>
      <span>6.2 Astra 的 RGB-D 组保留首轮 54 题满分，其余 36 题中已有 ${scores.validation.harbor} 题按新版 Harbor 更新。</span>
    </figcaption>
    ${updating.length ? `<div class="catalog-update">进行中 · 已出分 / 90　｜　最近出分（北京）　${updating.map(([id,label])=>label+' '+scores[id].stamp).join('　·　')}</div>`:''}
    </figure>
    <div class="catalog-actions"><span>点击分数查看逐题回放</span><a href="${base}data/astra-matrix.png?v=d62-${scores.validation.harbor}" download="Mind2Act-Astra.png">下载九宫格图 ↓</a></div>
    <div class="catalog-extras">${links.map(([text,path])=>`<a href="${base+path}"${selected(path.slice(1))}>${text}</a>`).join('')}</div>
  </div>
  <div class="catalog-group catalog-others" id="others">
    <div class="catalog-head"><h2>其他模型</h2></div>
    <div class="catalog-models">${others.map(([title,desc,path])=>`<a href="${path.startsWith('#')?base+path:path}"${selected(path.slice(1))}><b>${title}</b><small>${desc}</small><span aria-hidden="true">↗</span></a>`).join('')}</div>
  </div>`;
};
