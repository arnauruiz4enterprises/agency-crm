/* Eleve Creators CRM · Carruseles: reparto de fotos en packs por cuenta (se carga antes del script principal; usa sus funciones al ejecutarse).
   Una tarea de vertical CARRUSELL con varias fotos editadas no se puede aprobar sin decidir qué fotos van a cada cuenta y en qué orden:
   - cada pack = una cuenta + sus fotos ordenadas → al aprobar se crea UNA variación por pack (file_keys = fotos en orden, file_key = portada);
   - una cuenta puede tener varios packs (p. ej. fotos sueltas para X o TikTok): cada pack es una publicación distinta;
   - una misma foto no puede estar en dos packs de la misma plataforma (nunca se repiten fotos entre cuentas de Instagram, ni entre las de X…);
     sí puede reutilizarse en otra plataforma.
   Se guarda en content.packs = [{acc:<id de cuenta>, files:[<clave de archivo>…]}]. */
const carImgs=r=>anyFiles(r).filter(a=>!isVideo(a));
const carNeeds=r=>!!r&&isCarousel(r)&&carImgs(r).length>=2&&arr(r.accounts).length>0;
const carAccs=r=>{const out=[];arr(r.accounts).forEach(l=>{const a=accFind(l);if(a&&!out.some(x=>x.id===a.id))out.push(a)});return out};
const carPlat=a=>(a&&a.platform)||'?';
const carPacks=r=>arr(r&&r.packs).filter(p=>p&&p.acc&&arr(p.files).length);
/* null si el reparto es válido; si no, el motivo */
function carProblem(r,packs){const P=packs||carPacks(r);const keys=new Set(carImgs(r).map(fKey));const accs=carAccs(r);if(!P.length)return 'Todavía no hay ningún pack.';
  const used=new Map();for(const p of P){const a=accs.find(x=>x.id===p.acc);if(!a)return 'Hay un pack de una cuenta que ya no está en la tarea.';if(!arr(p.files).length)return 'Hay un pack vacío ('+a.name+').';
    const u=used.get(carPlat(a))||new Set();used.set(carPlat(a),u);for(const k of p.files){if(!keys.has(k))return 'Un pack usa una foto que ya no está en la tarea.';if(u.has(k))return 'Una misma foto está en dos packs de '+carPlat(a)+'.';u.add(k)}}
  const miss=accs.filter(a=>!P.some(p=>p.acc===a.id));if(miss.length)return 'Falta el pack de: '+miss.map(a=>(PSHORT[a.platform]||a.platform)+' '+a.name).join(', ')+'.';return null}
/* id de la variación de cada pack: el 1º de una cuenta usa el id de siempre; los siguientes añaden -p2, -p3… */
function carVarIds(r,packs){const n=new Map();return (packs||carPacks(r)).map(p=>{const k=(n.get(p.acc)||0)+1;n.set(p.acc,k);return {p,k,id:'v-'+r.id+'-'+p.acc+(k>1?'-p'+k:'')}})}
/* la llama ensureVars: devuelve null si la tarea no es un carrusel con packs (sigue el reparto normal) */
function carEnsure(r,only){if(!carNeeds(r)||!carPacks(r).length)return null;if(carProblem(r))return 0;let n=0;const accs=carAccs(r);
  carVarIds(r).forEach(({p,k,id},i)=>{const a=accs.find(x=>x.id===p.acc);if(!a)return;const cur=S.d.variations.get(id);
    if(cur){/* ya existe: si aún no se ha usado, se le actualizan las fotos */
      const same=JSON.stringify(arr(cur.file_keys))===JSON.stringify(p.files);if(same)return;const used=cur.vstatus!=='Approved'||cur.ig_link||cur.posted||rows('actions').some(t=>t.variation_ref===id&&(isDone(t)||t.status==='Scheduled'));if(used)return;
      put('variations',id,{...cur,file_keys:p.files.slice(),file_key:p.files[0],pack_n:k},true);n++;return}
    n++;put('variations',id,{name:'Variation-'+(i+1)+'-'+(r.content_id||'')+(r.vertical?'-'+r.vertical:''),model:r.model,content_ref:r.id,content_id:r.content_id,accounts:[accLabel(a)],account_id:a.id,platform:a.platform,type:r.type,vertical:r.vertical||null,trial_reels:false,instructions:r.instructions||null,tags:arr(r.tags),edited_drive:r.edited_drive||null,file:null,file_keys:p.files.slice(),file_key:p.files[0],pack_n:k,vstatus:'Approved',seen:'Not Seen',trial_made:'No Trial',removed:'Not Removed'},true)});
  if(n)VA_CACHE=new Map();return n}
/* fotos (en orden) de una variación de pack */
function carFiles(v){const ks=arr(v&&v.file_keys);if(!ks.length)return [];const c=srcOf(v);if(!c)return [];const M=new Map(anyFiles(c).map(a=>[fKey(a),a]));return ks.map(k=>M.get(k)).filter(Boolean)}
const carIsPack=t=>{const v=t&&t.variation_ref&&S.d.variations.get(t.variation_ref);return !!v&&arr(v.file_keys).length>0};
/* la llama playVar: abre la galería del pack, en orden */
function carPlay(v){const L=carFiles(v);if(L.length<2)return false;viewFiles(L.map((a,i)=>({...a,name:(i+1)+' / '+L.length+' · '+(a.name||'foto')})),0);return true}
/* la llama la descarga del plan de posteo: baja todas las fotos del pack numeradas en orden */
async function carDl(x){const v=pvOf(x.t);const L=carFiles(v).filter(a=>a.path);if(L.length<2||!S.sb)return false;const base=String(x.name||'carrusel').replace(/\.[a-z0-9]+$/i,'');
  for(let i=0;i<L.length;i++){const ext=((L[i].name||'').match(/\.[a-z0-9]+$/i)||['.jpg'])[0];const nm=base+'-'+String(i+1).padStart(2,'0')+ext;const {data}=await S.sb.storage.from(FILE_BUCKET).createSignedUrl(L[i].path,600,{download:nm});
    if(data&&data.signedUrl){const l=h('a',{href:data.signedUrl,download:nm,style:'display:none'});document.body.append(l);l.click();setTimeout(()=>l.remove(),0);await new Promise(r=>setTimeout(r,700))}}return true}
/* la llama ruleErr: sin reparto válido no se aprueba; se abre el reparto */
function carRuleErr(row,prev){if(row.status!=='Approved'||(prev&&prev.status==='Approved')||S.role==='model'||isMgr()||!carNeeds(row))return null;const e=carProblem(row);if(!e)return null;
  setTimeout(()=>carDlg(row.id),60);return 'Carrusel: reparte las fotos entre las cuentas antes de aprobar. '+e}
/* reparto propuesto: Instagram → las fotos a partes iguales y en orden entre sus cuentas; resto de plataformas → cada foto suelta, alternando cuentas */
function carAuto(r){const F=carImgs(r).map(fKey);const accs=carAccs(r);const out=[];const by=new Map();accs.forEach(a=>{const p=carPlat(a);if(!by.has(p))by.set(p,[]);by.get(p).push(a)});
  by.forEach((L,p)=>{if(p==='Instagram'){const per=Math.floor(F.length/L.length)||1;L.forEach((a,i)=>{const fs=F.slice(i*per,i===L.length-1?Math.max((i+1)*per,F.length):(i+1)*per);if(fs.length)out.push({acc:a.id,files:fs})})}
    else F.forEach((k,i)=>out.push({acc:L[i%L.length].id,files:[k]}))});return out}
function carDlg(id){const r0=S.d.content.get(id);if(!r0)return;if(!carNeeds(r0))return toast('Esta tarea no es un carrusel con varias fotos y cuentas.');
  const live=LIVE_ST.includes(r0.status);const imgs=carImgs(r0);const accs=carAccs(r0);const num=new Map(imgs.map((a,i)=>[fKey(a),i+1]));const byKey=new Map(imgs.map(a=>[fKey(a),a]));
  let packs=carPacks(r0).map(p=>({acc:p.acc,files:p.files.filter(k=>byKey.has(k))})).filter(p=>accs.some(a=>a.id===p.acc));if(!packs.length&&!live)packs=carAuto(r0);let act=0;
  const body=h('div');const accOf=p=>accs.find(a=>a.id===p.acc);const lab=a=>(PSHORT[a.platform]||a.platform||'')+' '+a.name;
  const im=(k,sz)=>{const el=h('img',{alt:'Foto '+num.get(k),style:'width:'+sz+'px;height:'+Math.round(sz*1.25)+'px;object-fit:cover;border-radius:6px;display:block;background:#0003'});const a=byKey.get(k);if(a)fileSrc(a).then(u=>{if(u)el.src=u});return el};
  const tag=(t)=>h('span',{style:'position:absolute;left:3px;top:3px;background:#000c;color:#fff;font-size:11px;font-weight:700;border-radius:4px;padding:0 5px'},t);
  const usedIn=(k,plat,skip)=>packs.findIndex((p,i)=>i!==skip&&carPlat(accOf(p))===plat&&p.files.includes(k));
  const add=k=>{if(live)return;const p=packs[act];if(!p)return toast('Crea primero un pack con los botones «＋».');if(p.files.includes(k)){p.files=p.files.filter(x=>x!==k);return draw()}
    const plat=carPlat(accOf(p));const j=usedIn(k,plat,act);if(j>=0)return toast('Esa foto ya está en el pack de '+lab(accOf(packs[j]))+'. No se repiten fotos entre cuentas de '+plat+'.',5000);p.files.push(k);draw()};
  const mv=(i,j,d)=>{const f=packs[i].files;const t=j+d;if(t<0||t>=f.length)return;[f[j],f[t]]=[f[t],f[j]];draw()};
  const save=(approve)=>{const clean=packs.filter(p=>p.files.length);const cur=S.d.content.get(id)||r0;
    if(approve){const e=carProblem(cur,clean);if(e)return toast(e,6000)}
    const res=put('content',id,{...cur,packs:clean.map(p=>({acc:p.acc,files:p.files.slice()})),...(approve?{status:'Approved',status_changed:today()}:{})});
    if(res&&res.blocked)return;closeModal();toast(approve?'Carrusel aprobado: '+clean.length+' pack'+(clean.length===1?'':'s')+' repartidos':'Reparto guardado');rerender()};
  function draw(){const prob=carProblem(r0,packs.filter(p=>p.files.length));
    body.replaceChildren(...[
      h('div',{class:'hint'},live?'Esta tarea ya está aprobada: el reparto se muestra solo para consulta. Para cambiarlo, devuélvela a Edited y vuelve a aprobarla.':'Elige un pack (clic en él) y pulsa las fotos para añadirlas o quitarlas. El orden del pack es el orden del carrusel. Una foto no puede estar en dos cuentas de la misma plataforma.'),
      h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0'},imgs.map(a=>{const k=fKey(a);const inAct=packs[act]&&packs[act].files.includes(k);const where=packs.map((p,i)=>p.files.includes(k)?(PSHORT[carPlat(accOf(p))]||'?'):null).filter(Boolean);
        return h('button',{type:'button',class:'plain',disabled:live,'aria-pressed':String(!!inAct),title:a.name||'',onclick:()=>add(k),style:'position:relative;padding:2px;border-radius:8px;border:2px solid '+(inAct?'var(--accent,#e8507a)':'transparent')},im(k,84),tag(String(num.get(k))),where.length?h('span',{style:'position:absolute;right:3px;bottom:3px;background:#000c;color:#fff;font-size:10px;border-radius:4px;padding:0 4px'},[...new Set(where)].join(' · ')):null)})),
      h('div',{style:'display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow:auto'},packs.map((p,i)=>{const a=accOf(p);return h('div',{onclick:()=>{if(act!==i){act=i;draw()}},style:'border:2px solid '+(i===act&&!live?'var(--accent,#e8507a)':'var(--border)')+';border-radius:8px;padding:8px;cursor:pointer'},
        h('div',{style:'display:flex;gap:8px;align-items:center;margin-bottom:6px'},h('b',null,'Pack '+(i+1)),h('span',{class:'chip g'},a?lab(a):'—'),h('span',{class:'muted',style:'font-size:12px'},p.files.length+' foto'+(p.files.length===1?'':'s')+(a&&a.platform==='Instagram'&&p.files.length===1?' · una sola foto no es carrusel':'')),h('span',{style:'flex:1'}),
          live?null:h('button',{type:'button','aria-label':'Quitar pack '+(i+1),onclick:e=>{e.stopPropagation();packs.splice(i,1);act=Math.max(0,Math.min(act,packs.length-1));draw()}},'✕ Quitar')),
        h('div',{style:'display:flex;gap:6px;flex-wrap:wrap'},p.files.length?p.files.map((k,j)=>h('div',{style:'position:relative'},im(k,60),tag(String(j+1)),live?null:h('div',{style:'display:flex;justify-content:center;gap:2px;margin-top:2px'},
          h('button',{type:'button',class:'plain','aria-label':'Mover antes',disabled:j===0,onclick:e=>{e.stopPropagation();mv(i,j,-1)}},'◀'),h('button',{type:'button',class:'plain','aria-label':'Quitar del pack',onclick:e=>{e.stopPropagation();p.files.splice(j,1);draw()}},'✕'),h('button',{type:'button',class:'plain','aria-label':'Mover después',disabled:j===p.files.length-1,onclick:e=>{e.stopPropagation();mv(i,j,1)}},'▶')))):h('span',{class:'muted'},'Vacío: pulsa las fotos de arriba.')))})),
      live?null:h('div',{style:'display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;align-items:center'},h('span',{class:'muted',style:'font-size:12px'},'Añadir pack:'),accs.map(a=>h('button',{type:'button',onclick:()=>{packs.push({acc:a.id,files:[]});act=packs.length-1;draw()}},'＋ '+lab(a))),h('span',{style:'flex:1'}),h('button',{type:'button',onclick:()=>{packs=carAuto(r0);act=0;draw()}},'↺ Reparto automático')),
      prob&&!live?h('div',{class:'hint',role:'status',style:'margin-top:8px;color:var(--danger)'},prob):null,
      h('div',{class:'acts'},h('button',{type:'button',onclick:closeModal},live?'Cerrar':'Cancelar'),live?null:h('span',{style:'display:flex;gap:8px'},h('button',{type:'button',onclick:()=>save(false)},'Guardar reparto'),r0.status==='Edited'?h('button',{type:'button',class:'btn-acc',disabled:!!prob,onclick:()=>save(true)},'✓ Guardar y aprobar'):null))].filter(Boolean))}
  draw();openModal(h('div',{class:'dlg',style:'width:min(860px,100%)'},h('h2',null,h('span',null,'Repartir fotos · '+(r0.content_id||'')),h('button',{type:'button',onclick:closeModal,'aria-label':'Cerrar'},'✕')),body))}
