/* Eleve Creators CRM · Revisión (beta) → Long Form (YouTube). Se carga antes del script principal.
   El editor entrega en «Edited Content» el vídeo y varias propuestas de miniatura (imágenes). Aquí se revisa cada vídeo largo:
   se elige la miniatura, se escriben título y descripción, y se aprueba o se devuelve al editor.
   Se guarda en la tarea: yt_thumb (archivo elegido), yt_title, yt_desc, yt_date (día de publicación). Al aprobar se copian a las variaciones del vídeo
   y salen como columnas propias en Posting → YouTube → Long Form. */
const LF_TYPES=['Youtube','Youtube Long Form'];const LF_MARK='**PUBLICACIÓN EN YOUTUBE**';
const lf={on:false,play:{}};
const isLF=r=>!!r&&LF_TYPES.includes(r.type);
const lfList=()=>mine('content').filter(r=>r.status==='Edited'&&isLF(r)).sort((a,b)=>String(a.due_date||'9').localeCompare(String(b.due_date||'9'))||String(a.content_id||'').localeCompare(String(b.content_id||''),'es',{numeric:true}));
const lfVids=r=>anyFiles(r).filter(isVideo);const lfThumbs=r=>anyFiles(r).filter(a=>!isVideo(a)&&(/^image\//.test(a.type||'')||/\.(jpe?g|png|webp)$/i.test(a.name||'')));
function lfMissing(r){const m=[];if(!lfVids(r).length&&!String(r.edited_drive||'').trim())m.push('el vídeo editado');const T=lfThumbs(r);if(!T.length)m.push('las miniaturas');else if(!T.some(a=>fKey(a)===r.yt_thumb))m.push('elegir miniatura');
  if(!String(r.yt_title||'').trim())m.push('el título');if(!String(r.yt_desc||'').trim())m.push('la descripción');
  if(!arr(r.accounts).map(accFind).filter(Boolean).length)m.push('asignar la cuenta de YouTube');
  if(!lfDateOk(r.yt_date))m.push(r.yt_date?'una fecha de publicación de hoy en adelante':'la fecha de publicación');return m}
const lfDateOk=d=>/^\d{4}-\d\d-\d\d$/.test(d||'')&&d>=today();
const lfDay=d=>{const p=String(d||'').split('-');return p.length===3?p[2]+'/'+p[1]+'/'+p[0]:''};
/* variaciones de un vídeo largo que todavía no tienen tarea de publicación viva */
function lfOpenVars(c){return rows('variations').filter(v=>(v.content_ref===c.id||(v.model===c.model&&v.content_id&&v.content_id===c.content_id))&&v.vstatus==='Approved'&&S.d.accounts.get(v.account_id)&&!rows('actions').some(t=>t.variation_ref===v.id&&!POST_FAILED.includes(t.status)))}
/* crea la tarea de publicación (Posting → YT → Long Form) de cada cuenta del vídeo, con la fecha elegida: el account manager la ve al momento */
function lfMakeTasks(id,date){const c=S.d.content.get(id);if(!c||!isLF(c)||!lfDateOk(date))return 0;let n=0;
  lfOpenVars(c).forEach(v=>{const a=S.d.accounts.get(v.account_id);const tid=S.d.actions.has('lf-'+v.id)?uid():'lf-'+v.id;const res=saveTask({id:tid,long_form:true,status:'To Do'},a,'NR',v.id,date);if(!(res&&res.blocked))n++});return n}
/* vídeos largos ya aprobados que se quedaron sin tarea de publicación (p. ej. aprobados antes de existir la fecha) */
const lfPending=()=>mine('content').filter(c=>c.status==='Approved'&&isLF(c)&&lfOpenVars(c).length);
function lfSchedule(id,date){if(!lfDateOk(date))return toast('Pon una fecha de publicación de hoy en adelante.',5000);const c=S.d.content.get(id);if(!c)return;if(c.yt_date!==date)put('content',id,{...c,yt_date:date},true);lfSyncVars(id);const n=lfMakeTasks(id,date);toast(n?'Tarea de publicación creada para el '+lfDay(date):'No se pudo crear la tarea.',5000);rerender()}
function lfApprove(id){const r=S.d.content.get(id);if(!r)return;const m=lfMissing(r);if(m.length)return toast('Falta: '+m.join(', '),5000);
  /* si una versión anterior dejó el bloque en las instrucciones, se quita: título, descripción y miniatura van en sus propios campos */
  const ins=String(r.instructions||'');const base=ins.includes(LF_MARK)?ins.split(LF_MARK)[0].trimEnd():ins;
  const res=put('content',id,{...r,instructions:base||null,status:'Approved',status_changed:today()});if(res&&res.blocked)return;lfSyncVars(id);const n=lfMakeTasks(id,r.yt_date);
  toast(n?'Vídeo aprobado. Tarea de publicación creada para el '+lfDay(r.yt_date):'Vídeo aprobado, pero no se pudo crear la tarea de publicación: ponle fecha desde esta misma pestaña.',6000);rerender()}
/* copia título, descripción y miniatura a las variaciones del vídeo: quien publica los ve en su tarea aunque no tenga acceso a la tarea de contenido */
function lfSyncVars(id){const c=S.d.content.get(id);if(!c||!isLF(c))return 0;const th=lfThumbs(c).find(a=>fKey(a)===c.yt_thumb)||null;let n=0;
  rows('variations').filter(v=>v.content_ref===id||(v.model===c.model&&v.content_id&&v.content_id===c.content_id)).forEach(v=>{if(v.yt_title===c.yt_title&&v.yt_desc===c.yt_desc&&fKey(v.yt_thumb_file)===fKey(th))return;put('variations',v.id,{...v,yt_title:c.yt_title||null,yt_desc:c.yt_desc||null,yt_thumb_file:th},true);n++});return n}
/* ---------- Posting → YouTube → Long Form ---------- */
const lfIsVar=v=>!!v&&LF_TYPES.includes(v.type);
const lfIsTask=t=>!!t&&(!!t.long_form||lfIsVar(t.variation_ref&&S.d.variations.get(t.variation_ref)));
function lfInfo(t){const v=t&&t.variation_ref&&S.d.variations.get(t.variation_ref);if(!v)return {};const c=srcOf(v);const th=(c&&lfThumbs(c).find(a=>fKey(a)===c.yt_thumb))||v.yt_thumb_file||null;return {title:(c&&c.yt_title)||v.yt_title||'',desc:(c&&c.yt_desc)||v.yt_desc||'',thumb:th}}
function lfTextCell(txt,what){if(!txt)return h('span',{class:'muted'},'—');const stop=e=>e.stopPropagation();
  return h('span',{style:'display:flex;gap:6px;align-items:flex-start;min-width:0'},
    h('button',{type:'button',class:'plain',title:'Copiar '+what,'aria-label':'Copiar '+what,style:'flex:none',onclick:e=>{stop(e);copyText(txt,what[0].toUpperCase()+what.slice(1)+' copiado')},ondblclick:stop},'📋'),
    h('span',{role:'button',tabindex:'0',title:'Clic para ver entero',style:'cursor:pointer;min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:pre-wrap',ondblclick:stop,onclick:e=>{stop(e);pop(e.currentTarget,[h('div',{style:'white-space:pre-wrap;max-width:460px;max-height:60vh;overflow:auto;padding:8px;user-select:text'},txt),h('div',{class:'opt',onclick:()=>{copyText(txt,'Copiado');closePop()}},'📋 Copiar '+what)])}},txt))}
function lfThumbCell(f){if(!f)return h('span',{class:'muted'},'—');const stop=e=>e.stopPropagation();const im=h('img',{alt:'Miniatura elegida',loading:'lazy',style:'height:44px;aspect-ratio:16/9;object-fit:cover;border-radius:4px;display:block;background:#0003'});
  const dl=h('a',{download:f.name||'miniatura.jpg',target:'_blank',rel:'noopener',title:'Descargar miniatura','aria-label':'Descargar miniatura',onclick:stop,style:'text-decoration:none'},'⬇');fileSrc(f).then(u=>{if(u){im.src=u;dl.href=u}});
  return h('span',{style:'display:inline-flex;gap:6px;align-items:center'},h('button',{type:'button',class:'plain',style:'padding:0',title:'Ver en grande','aria-label':'Ver miniatura en grande',onclick:e=>{stop(e);viewFiles([f],0)},ondblclick:stop},im),dl)}
const lfCols=()=>({_ytthumb:C('_ytthumb','Miniatura','text',{ro:1,w:120,view:t=>lfThumbCell(lfInfo(t).thumb)}),_yttitle:C('_yttitle','Título del vídeo','text',{ro:1,w:240,calc:t=>lfInfo(t).title||null,view:t=>lfTextCell(lfInfo(t).title,'título')}),_ytdesc:C('_ytdesc','Descripción','text',{ro:1,w:300,calc:t=>lfInfo(t).desc||null,view:t=>lfTextCell(lfInfo(t).desc,'descripción')})});
/* la llama reviewView: pinta el selector Short Form / Long Form y, si toca, la revisión de vídeos largos (devuelve true) */
function lfGate(root){if(S.role==='model'||isMgr())return false;const P=lfPending();const nL=lfList().length+P.length;const nS=mine('content').filter(r=>r.status==='Edited'&&!isLF(r)).length;
  root.append(h('div',{class:'seg',role:'group','aria-label':'Tipo de contenido',style:'margin-bottom:10px'},h('button',{type:'button',class:lf.on?'':'on','aria-pressed':String(!lf.on),onclick:()=>{lf.on=false;rerender()}},'Short Form · '+nS),h('button',{type:'button',class:lf.on?'on':'','aria-pressed':String(lf.on),onclick:()=>{lf.on=true;rerender()}},'📺 Long Form · '+nL)));
  if(!lf.on)return false;rvStop();const L=lfList();
  if(P.length)root.append(h('section',{class:'card',style:'padding:14px;margin-bottom:14px;cursor:default'},h('b',null,'Aprobados sin fecha de publicación · '+P.length),h('div',{class:'muted',style:'font-size:12px;margin:2px 0 10px'},'Ponles fecha y se crea su tarea en Posting → YT → Long Form.'),
    P.map(c=>{const accs=lfOpenVars(c).map(v=>S.d.accounts.get(v.account_id));const d=h('input',{type:'date',min:today(),value:lfDateOk(c.yt_date)?c.yt_date:'','aria-label':'Fecha de publicación de '+(c.content_id||'')});
      return h('div',{style:'display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--line)'},h('div',{style:'flex:1;min-width:220px'},h('div',{style:'font-weight:600'},c.content_id||'(sin nombre)'),h('div',{class:'muted',style:'font-size:12px'},[accs.map(a=>(PSHORT[a.platform]||a.platform||'')+' '+a.name).join(', '),c.yt_title].filter(Boolean).join(' · '))),d,h('button',{type:'button',class:'btn-acc',onclick:()=>lfSchedule(c.id,d.value)},'Crear tarea'))})));
  if(!L.length){if(!P.length)root.append(h('div',{class:'empty'},'No hay vídeos largos de YouTube pendientes de revisar.'));return true}
  L.forEach(r=>root.append(lfCard(r)));return true}
function lfCard(r){const V=lfVids(r),T=lfThumbs(r);const m=S.d.models.get(r.model);const accs=arr(r.accounts).map(accFind).filter(Boolean);
  const save=(k,v)=>{const cur=S.d.content.get(r.id)||r;if((cur[k]||'')===v)return;put('content',r.id,{...cur,[k]:v},true);upd()};
  const stage=h('div',{style:'background:#000;border-radius:10px;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;overflow:hidden'});
  const load=a=>{stage.replaceChildren(h('span',{class:'muted'},'Cargando…'));fileSrc(a).then(u=>{if(!u)return stage.replaceChildren(h('span',{class:'muted'},'No se pudo cargar el vídeo.'));const id=a.url&&!a.path&&!/dropbox/i.test(u)?driveId(u):null;
    stage.replaceChildren(id?h('iframe',{src:'https://drive.google.com/file/d/'+id+'/preview',allow:'autoplay; fullscreen',title:a.name||'Vídeo',style:'width:100%;height:100%;border:0'}):h('video',{src:u,controls:true,autoplay:true,playsinline:true,style:'width:100%;height:100%'}))})};
  if(V.length)stage.append(h('button',{type:'button',class:'btn-acc',onclick:()=>load(V[0])},'▶ Ver vídeo'+(V[0].size?' · '+Math.round(V[0].size/1048576)+' MB':'')));
  else stage.append(r.edited_drive?h('a',{href:r.edited_drive,target:'_blank',rel:'noopener',style:'color:#fff'},'Abrir el vídeo editado (enlace) ↗'):h('span',{class:'muted'},'El editor todavía no ha subido el vídeo.'));
  const ti=h('input',{value:r.yt_title||'',maxlength:'100',placeholder:'Título del vídeo','aria-label':'Título del vídeo',style:'width:100%',oninput:()=>cnt(),onchange:e=>save('yt_title',e.target.value.trim())});
  const de=h('textarea',{rows:7,maxlength:'5000',placeholder:'Descripción del vídeo','aria-label':'Descripción del vídeo',style:'width:100%',oninput:()=>cnt(),onchange:e=>save('yt_desc',e.target.value.trim())},r.yt_desc||'');
  const da=h('input',{type:'date',min:today(),value:r.yt_date||'','aria-label':'Fecha de publicación',onchange:e=>save('yt_date',e.target.value)});
  const c1=h('span',{class:'muted',style:'font-size:11px'}),c2=h('span',{class:'muted',style:'font-size:11px'});const cnt=()=>{c1.textContent=ti.value.length+' / 100';c2.textContent=de.value.length+' / 5000'};cnt();
  const miss=h('span',{class:'muted',style:'font-size:12px;flex:1'});const ok=h('button',{type:'button',class:'rv-ok',onclick:()=>{save('yt_title',ti.value.trim());save('yt_desc',de.value.trim());lfApprove(r.id)}},'✓ Aprobar');
  const grid=h('div',{style:'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px'});
  const drawT=()=>{const cur=S.d.content.get(r.id)||r;grid.replaceChildren(...(T.length?T.map((a,i)=>{const on=fKey(a)===cur.yt_thumb;const im=h('img',{alt:'Miniatura '+(i+1),loading:'lazy',style:'width:100%;aspect-ratio:16/9;object-fit:cover;display:block;border-radius:6px;background:#0003'});fileSrc(a).then(u=>{if(u)im.src=u});
    return h('div',{style:'position:relative'},h('button',{type:'button',class:'plain','aria-pressed':String(on),title:a.name||'',onclick:()=>{save('yt_thumb',fKey(a));drawT()},style:'display:block;width:100%;padding:2px;border-radius:8px;border:3px solid '+(on?'var(--accent)':'transparent')},im),
      on?h('span',{style:'position:absolute;left:8px;top:8px;background:var(--accent);color:#fff;font-size:11px;font-weight:700;border-radius:4px;padding:1px 6px'},'✓ Elegida'):null,
      h('button',{type:'button',class:'plain','aria-label':'Ver miniatura '+(i+1)+' en grande',style:'position:absolute;right:8px;top:8px;background:#000a;color:#fff;border-radius:4px;padding:0 6px',onclick:()=>viewFiles(T,i)},'⤢'))}):[h('span',{class:'muted'},'El editor todavía no ha subido miniaturas.')]))};
  const upd=()=>{const x=lfMissing(S.d.content.get(r.id)||r);miss.textContent=x.length?'Falta: '+x.join(', '):'Listo para aprobar';ok.disabled=!!x.length};
  drawT();upd();const lab=(t,extra)=>h('div',{style:'display:flex;justify-content:space-between;align-items:baseline;font-size:11px;letter-spacing:.06em;font-weight:700;margin:12px 0 4px'},h('span',null,t),extra||null);
  return h('section',{class:'card','data-id':r.id,style:'padding:14px;margin-bottom:14px;cursor:default'},
    h('div',{style:'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px'},h('b',{style:'font-size:15px'},r.content_id||'(sin nombre)'),m?h('span',{class:'chip g'},m.name):null,r.vertical?h('span',{class:'chip g'},r.vertical):null,accs.map(a=>h('span',{class:'muted',style:'font-size:12px'},(PSHORT[a.platform]||a.platform||'')+' '+a.name)),r.due_date?h('span',{class:'muted',style:'font-size:12px'},'· '+r.due_date):null),
    h('div',{style:'display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px;align-items:start'},
      h('div',null,stage,V.length>1?h('div',{style:'display:flex;gap:6px;flex-wrap:wrap;margin-top:6px'},V.map((a,i)=>h('button',{type:'button',onclick:()=>load(a)},'Vídeo '+(i+1)))):null,
        r.ai_note?h('div',{class:'hint',style:'margin-top:8px;white-space:pre-wrap'},h('b',null,'Nota del editor: '),r.ai_note):null,
        r.instructions?h('details',{style:'margin-top:8px'},h('summary',null,'Ver instrucciones'),h('div',{style:'white-space:pre-wrap;font-size:12px;margin-top:6px'},r.instructions)):null),
      h('div',null,lab('1 · MINIATURA'+(T.length?' ('+T.length+' propuestas)':'')),grid,lab('2 · TÍTULO',c1),ti,lab('3 · DESCRIPCIÓN',c2),de,lab('4 · FECHA DE PUBLICACIÓN'),h('div',{style:'display:flex;gap:10px;align-items:center;flex-wrap:wrap'},da,h('span',{class:'muted',style:'font-size:12px'},'Al aprobar se crea la tarea para quien publica, con esta fecha.')))),
    h('div',{style:'display:flex;gap:8px;align-items:center;margin-top:12px'},miss,h('button',{type:'button',class:'rv-no',onclick:()=>rvReject([r.id])},'✕ No aprobar'),ok))}
