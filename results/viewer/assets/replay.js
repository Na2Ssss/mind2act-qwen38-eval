/* The simulation recorder and the agent log have independent clocks. */
window.mountSimulationReplay = function mountSimulationReplay(section, run) {
  const names = {head:'头部相机',left_wrist:'左腕相机',right_wrist:'右腕相机'};
  const clock = run.clock || window.REPLAY_CLOCKS?.[run.trial];
  const time = seconds => {
    const tenths = Math.round(Math.max(0, seconds) * 10);
    return Math.floor(tenths / 600) + ':' + String(Math.floor(tenths / 10) % 60).padStart(2, '0') + '.' + tenths % 10;
  };
  const byId = id => section.querySelector('#' + id);
  if (!run.videos?.length) {
    section.innerHTML = '<div class="no-video">这次运行没有保存仿真录像。</div>';
    return () => {};
  }
  const batches = [];
  let ticks = 0;
  for (const length of clock?.batches || []) {
    batches.push({start:ticks / clock.hz, end:(ticks + length) / clock.hz});
    ticks += length;
  }
  const presses = clock?.presses || [];
  const axisTitle = clock ? '仿真物理时间' : '录像时间';
  section.innerHTML = `
    <div class="cinema">
      <div class="cinema-head"><h2>仿真回放</h2><span>${run.videos.length} 路相机同步</span></div>
      <div class="camera-grid"></div>
      <div class="transport">
        <button type="button" id="sim-play" class="play-button" aria-label="播放仿真录像" disabled>▶</button>
        <label for="sim-range">${axisTitle}</label>
        <output id="sim-time" for="sim-range">—</output>
        <select id="sim-speed" aria-label="录像播放倍速"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
      </div>
      <input type="range" id="sim-range" min="0" max="1" step="0.005" value="0" aria-label="${axisTitle}" disabled>
      <div class="sim-ruler" aria-hidden="true"></div>
      ${batches.length ? '<div class="action-track" aria-hidden="true" title="点击定位到该指令批次"></div>' : ''}
      ${presses.length ? '<div class="contact-track" aria-hidden="true" title="触键发生的物理时间"></div>' : ''}
      <div class="sim-footer">
        ${batches.length ? '<label>指令批次 <select id="sim-batch" aria-label="选择机器人指令批次"></select></label><button type="button" id="repeat-batch">重播本批</button>' : ''}
        ${presses.length ? '<label>触键记录 <select id="sim-press" aria-label="选择核验的触键记录"></select></label><button type="button" id="repeat-press">重播触键</button>' : ''}
        <span id="sim-caption" role="status"></span>
      </div>
    </div>`;
  const grid = section.querySelector('.camera-grid');
  const videos = run.videos.map((record, i) => {
    const figure = document.createElement('figure');
    const label = document.createElement('figcaption');
    label.textContent = names[record.camera] || record.camera;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('aria-label', label.textContent);
    video.dataset.camera = record.camera;
    if (i === 0) video.id = 'sim-video';
    video.src = record.src;
    figure.append(video, label);
    grid.append(figure);
    return video;
  });
  const range = byId('sim-range'), play = byId('sim-play'), speed = byId('sim-speed');
  const batch = byId('sim-batch'), press = byId('sim-press'), caption = byId('sim-caption');
  const track = section.querySelector('.action-track');
  const contacts = section.querySelector('.contact-track');
  if (track) {
    track.innerHTML = batches.map((b, i) =>
      `<i data-batch="${i}" style="width:${(b.end-b.start)*100/(ticks/clock.hz)}%"></i>`).join('');
    batches.forEach((b,i) => batch.add(new Option(`${i+1} / ${batches.length} · ${time(b.start)}–${time(b.end)}`, i)));
  }
  if (press) {
    contacts.innerHTML = presses.map(([tick, , key],i) =>
      `<i data-contact="${i}" style="left:${tick/ticks*100}%" title="第 ${i+1} 次触键 · 键 ${Number(key)}"></i>`).join('');
    press.add(new Option('选择触键…', ''));
    presses.forEach(([start, , key, arm],i) => press.add(new Option(`${i+1} · 键 ${key} · ${arm==='left'?'左':'右'}臂 · ${time(start/clock.hz)}`, i)));
  }
  let duration = 0, position = 0, playing = false, frame = 0, generation = 0, stopAt = null, disposed = false;
  let selectedBatch = -1;
  const initialURL = new URLSearchParams(location.hash.slice(1));
  let pendingLink = !initialURL.has('step') && !initialURL.has('view');
  function bookmark(kind,index) {
    const url = new URLSearchParams(location.hash.slice(1));
    url.delete('batch'); url.delete('press');
    if (kind) url.set(kind, index + 1);
    history.replaceState(null,'','#'+url);
  }
  function selectContact(index) {
    const tick = presses[index][0];
    press.value = index;
    contacts.querySelectorAll('i').forEach((el,i)=>el.classList.toggle('active',i===index));
    // Use the first encoded frame at or after the physical contact.
    seek(Math.ceil(tick / clock.hz * clock.videoHz) / clock.videoHz);
    caption.textContent = `触键 tick ${tick} · ${(tick/clock.hz).toFixed(3)} s`;
  }
  function selectBatch(index) {
    seek(batches[index].start);
    if (press) {
      press.value='';
      contacts.querySelector('.active')?.classList.remove('active');
      caption.textContent='';
    }
  }
  const available = () => videos.filter(v => !v.error && v.readyState >= 1 && Number.isFinite(v.duration));
  const showClock = t => {
    position = Math.max(0, Math.min(duration,t));
    range.value = position;
    range.style.setProperty('--progress', (duration ? position / duration * 100 : 0) + '%');
    byId('sim-time').textContent = time(position) + ' / ' + time(duration);
    range.setAttribute('aria-valuetext', time(position));
    if (!batch) return;
    const index = batches.findIndex(b => b.end > position + 1e-7);
    const active = index < 0 ? batches.length-1 : index;
    if (active !== selectedBatch) {
      track.children[selectedBatch]?.classList.remove('active');
      track.children[active].classList.add('active');
      batch.value = active;
      selectedBatch = active;
    }
  };
  const stop = () => {
    const wasPlaying = playing;
    playing = false;
    generation++;
    stopAt = null;
    cancelAnimationFrame(frame);
    videos.forEach(v => v.pause());
    const pausedVideos = available();
    if (wasPlaying && pausedVideos.length) {
      showClock(pausedVideos[0].currentTime);
      pausedVideos.forEach(v => setVideoTime(v,position));
    }
    play.textContent = '▶';
    play.setAttribute('aria-label','播放仿真录像');
  };
  const setVideoTime = (v,t) => { v.currentTime = Math.max(0,Math.min(t, v.duration)); };
  const seek = t => {
    stop();
    showClock(t);
    available().forEach(v => setVideoTime(v,position));
  };
  const animate = () => {
    if (!playing || disposed) return;
    const [leader,...followers] = available();
    if (!leader) {stop();return;}
    const t = leader.currentTime;
    if ((stopAt != null && t >= stopAt) || t >= duration || leader.ended) {
      const end = Math.min(stopAt ?? duration, duration);
      const batchAtEnd = batches.findIndex(b => b.end === stopAt);
      seek(end);
      if (batchAtEnd >= 0 && batch) {
        track.children[selectedBatch]?.classList.remove('active');
        selectedBatch = batchAtEnd;
        batch.value = batchAtEnd;
        track.children[batchAtEnd].classList.add('active');
      }
      return;
    }
    for (const other of followers) {
      if (!other.seeking && Math.abs(other.currentTime-t) > 0.12) setVideoTime(other,t);
    }
    showClock(t);
    frame = requestAnimationFrame(animate);
  };
  const start = async (until = null) => {
    const ready = available();
    if (!ready.length || disposed) return;
    if (position >= duration - .005) seek(0);
    stopAt = until;
    const ticket = ++generation;
    playing = true;
    play.textContent = 'Ⅱ';
    play.setAttribute('aria-label','暂停仿真录像');
    ready.forEach(v => {v.playbackRate = Number(speed.value);});
    const results = await Promise.allSettled(ready.map(v => v.play()));
    if (ticket !== generation || disposed) return;
    if (results.every(r=>r.status==='rejected')) {
      stop();
      caption.textContent = '暂时无法播放，请再试一次。';
      return;
    }
    animate();
  };
  function ready() {
    if (disposed) return;
    const availableVideos = available();
    const v = availableVideos[0];
    play.disabled = range.disabled = !v;
    section.querySelectorAll('.sim-footer select,.sim-footer button').forEach(el=>el.disabled=!v);
    if (!v) return;
    duration = clock?.ticks != null ? Math.min(clock.ticks/clock.hz,v.duration) : v.duration;
    range.max = duration;
    section.querySelector('.sim-ruler').innerHTML = [0,.25,.5,.75,1].map(frac=>`<span>${time(duration*frac)}</span>`).join('');
    showClock(position);
    if (pendingLink) {
      pendingLink = false;
      const p = Number(initialURL.get('press')) - 1, b = Number(initialURL.get('batch')) - 1;
      if (Number.isInteger(p) && presses[p]) selectContact(p);
      else if (Number.isInteger(b) && batches[b]) selectBatch(b);
    }
  }
  videos.forEach(v => {
    v.addEventListener('loadedmetadata', () => {
      ready();
      if(disposed)return;
      if (position) setVideoTime(v,position);
      if (playing) {v.playbackRate=Number(speed.value);v.play().catch(()=>{});}
    });
    v.addEventListener('error', () => {
      if(disposed)return;
      v.parentElement.classList.add('camera-error');
      caption.textContent = available().length ? '部分相机录像无法载入。' : '录像暂时无法载入。';
      ready();
    });
  });
  play.onclick = () => playing ? stop() : start();
  range.oninput = () => {seek(Number(range.value));bookmark(null);};
  speed.onchange = () => videos.forEach(v => {v.playbackRate = Number(speed.value);});
  if (batch) {
    batch.onchange = () => {const index=Number(batch.value);selectBatch(index);bookmark('batch',index);};
    byId('repeat-batch').onclick = () => {const b=batches[Number(batch.value)];seek(b.start);start(b.end);};
    track.onclick = e => {
      if (!duration) return;
      const index = e.target.dataset.batch;
      if (index != null) {selectBatch(Number(index));bookmark('batch',Number(index));}
    };
  }
  if (press) {
    const selected = () => presses[Number(press.value)];
    press.onchange = () => {
      if (!press.value) return;
      const index=Number(press.value);
      selectContact(index);bookmark('press',index);
    };
    contacts.onclick = e => {
      const index=e.target.dataset.contact;
      if (duration && index!=null) {selectContact(Number(index));bookmark('press',Number(index));}
    };
    byId('repeat-press').onclick = () => {
      if (!press.value) press.value = '0';
      const [pressTick,release] = selected();
      seek(pressTick / clock.hz - .75);
      start(Math.min(duration,(release ?? pressTick) / clock.hz + .75));
    };
  }
  ready();
  return (dispose = false) => {
    stop();
    if (dispose) {disposed = true; videos.forEach(v=>{v.removeAttribute('src');v.load();});}
  };
};
