/* Eleve Creators CRM · Revisión (beta) → Long Form (YouTube). Se carga antes del script principal.
   El editor entrega en «Edited Content» el vídeo y varias propuestas de miniatura (imágenes). Aquí se revisa cada vídeo largo:
   se elige la miniatura, se escriben título y descripción, y se aprueba o se devuelve al editor.
   Se guarda en la tarea: yt_thumb (archivo elegido), yt_title, yt_desc. Al aprobar, los tres se añaden a las instrucciones
   para que quien publique los tenga en su tarea de posting. */
const LF_TYPES=['Youtube','Youtube Long Form'];const LF_MARK='**PUBLICACIÓN EN YOUTUBE**';
const lf={on:false,play:{}};
const isLF=r=>!!r&&LF_TYPES.includes(r.type);
const lfList=()=>mine('content').filter(r=>r.status==='Edited'&&isLF(r)).sort((a,b)=>String(a.due_date||'9').localeCompare(String(b.due_date||'9'))||String(a.content_id||'').localeCompare(String(b.content_id||''),'es',{numeric:true}));
const lfVids=r=>anyFiles(r).filter(isVideo);const lfThumbs=r=>anyFiles(r).filter(a=>!isVideo(a)&&(/^image\//.test(a.type||'')||/\.(jpe?g|png|webp)$/i.test(a.name||'')));
function lfMissing(r){const m=[];if(!lfVids(r).length&&!String(r.edited_drive||'').trim())m.push('el vídeo editado');const T=lfThumbs(r);if(!T.length)m.push('las miniaturas');else if(!T.some(a=>fKey(a)===r.yt_thumb))m.push('elegir miniatura');
  if(!String(r.yt_title||'').trim())m.push('el título');if(!String(r.yt_desc||'').trim())m.push('la descripción');return m}
function lfApprove(id){const r=S.d.content.get(id);if(!r)return;const m=lfMissing(r);if(m.length)return toast('Falta: '+m.join(', '),5000);
  const th=lfThumbs(r).find(a=>fKey(a)===r.yt_thumb);const base=String(r.instructions||'').split('\n\n'+LF_MARK)[0].split(LF_MARK)[0].trimEnd();
  const blk=LF_MARK+'\nTítulo: '+String(r.yt_title).trim()+'\nMiniatura: '+(th?th.name:'—')+'\nDescripción:\n'+String(r.yt_desc).trim();
  const res=put('content',id,{...r,instructions:(base?base+'\n\n':'')+blk,status:'Approved',status_changed:today()});if(res&&res.blocked)return;toast('Vídeo aprobado');rerender()}
/* la llama reviewView: pinta el selector Short Form / Long Form y, si toca, la revisión de vídeos largos (devuelve true) */
function lfGate(root){if(S.role==='model'||isMgr())return false;const nL=lfList().length;const nS=mine('content').filter(r=>r.status==='Edited'&&!isLF(r)).length;
  root.append(h('div',{class:'seg',role:'group','aria-label':'Tipo de contenido',style:'margin-bottom:10px'},h('button',{type:'button',class:lf.on?'':'on','aria-pressed':String(!lf.on),onclick:()=>{lf.on=false;rerender()}},'Short Form · '+nS),h('button',{type:'button',class:lf.on?'on':'','aria-pressed':String(lf.on),onclick:()=>{lf.on=true;rerender()}},'📺 Long Form · '+nL)));
  if(!lf.on)return false;rvStop();const L=lfList();if(!L.length){root.append(h('div',{class:'empty'},'No hay vídeos largos de YouTube pendientes de revisar.'));return true}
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
      h('div',null,lab('1 · MINIATURA'+(T.length?' ('+T.length+' propuestas)':'')),grid,lab('2 · TÍTULO',c1),ti,lab('3 · DESCRIPCIÓN',c2),de)),
    h('div',{style:'display:flex;gap:8px;align-items:center;margin-top:12px'},miss,h('button',{type:'button',class:'rv-no',onclick:()=>rvReject([r.id])},'✕ No aprobar'),ok))}
