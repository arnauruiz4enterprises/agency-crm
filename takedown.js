/* Eleve Creators CRM · Variations → Videos Taken Down: herramientas (se carga después de index.html; usa sus funciones globales) */
/* Buscar ya los vídeos retirados de UNA cuenta en unas fechas (función takedown-check): acotado para gastar lo mínimo */
function tdCheckDlg(){const m=model();const accs=rows('accounts').filter(a=>a.platform==='Instagram'&&(!m||a.model===m.id)&&/^(Running|Managed By Model|Cooling|Warming|Backup Running|IG Posting Restriction)/i.test(a.status||'')).sort((x,y)=>String(x.name).localeCompare(String(y.name)));
  if(!accs.length)return toast('No hay cuentas activas de Instagram');const d={acc:accs[0].id,days:3,busy:false,res:null,err:''};const body=h('div');
  const range=()=>({from:iso(addDays(new Date(),-(d.days-1))),to:today()});
  const count=()=>{const a=S.d.accounts.get(d.acc);const {from,to}=range();const lab=accLabel(a);return rows('variations').filter(v=>v.platform==='Instagram'&&(v.removed||'Not Removed')==='Not Removed'&&v.ig_link&&(v.account_id===a.id||arr(v.accounts).includes(lab))&&String(v.posted||'').slice(0,10)>=from&&String(v.posted||'').slice(0,10)<=to).length};
  const run=async()=>{d.busy=true;d.err='';d.res=null;draw();let out=null,err=null;try{const r=await S.sb.functions.invoke('takedown-check',{body:{account_id:d.acc,...range()}});out=r.data;err=r.error;if(err&&err.context&&typeof err.context.json==='function'){try{out=await err.context.json()}catch(e){}}}catch(e){err=e}
    d.busy=false;if(out&&out.ok)d.res=out;else d.err=(out&&out.error)||(err&&err.message)||'No se pudo comprobar';draw();if(out&&out.ok&&out.marked){if(typeof sbCatchUp==='function')sbCatchUp();setTimeout(rerender,1500)}};
  const draw=()=>{const n=count();body.replaceChildren(...[
    h('div',{class:'hint'},'Comprueba ahora mismo en Instagram los vídeos de una cuenta publicados en los últimos días y pasa a Videos Taken Down los que ya no existen.'),
    h('div',{class:'f'},h('label',{for:'td_acc'},'Cuenta'),h('select',{id:'td_acc',disabled:d.busy,onchange:e=>{d.acc=e.target.value;d.res=null;draw()}},accs.map(a=>h('option',{value:a.id,selected:a.id===d.acc},a.name+(m?'':' · '+((S.d.models.get(a.model)||{}).name||'')))))),
    h('div',{class:'f'},h('label',null,'Publicados en'),h('div',{style:'display:flex;gap:6px;flex-wrap:wrap'},[[1,'Hoy'],[2,'2 días'],[3,'3 días'],[7,'7 días'],[14,'14 días'],[30,'30 días']].map(([k,l])=>h('button',{type:'button',class:d.days===k?'btn-acc':'',disabled:d.busy,onclick:()=>{d.days=k;d.res=null;draw()}},l)))),
    h('div',{class:'muted',style:'font-size:12px'},n?n+' vídeo'+(n===1?'':'s')+' a comprobar · coste aprox. '+(n*0.001).toFixed(3).replace('.',',')+' $':'No hay vídeos con link en esas fechas.'),
    d.busy?h('div',{class:'hint'},'⏳ Comprobando en Instagram… puede tardar hasta un minuto.'):null,
    d.err?h('div',{class:'hint',role:'alert',style:'color:var(--danger)'},d.err):null,
    d.res?h('div',{class:'hint'},h('b',null,d.res.removed.length?'🚫 '+d.res.removed.length+' vídeo'+(d.res.removed.length===1?' retirado':'s retirados')+':':'✓ Ningún vídeo retirado.'),d.res.removed.map(x=>h('div',null,'· '+x.name+' ('+String(x.posted||'').slice(0,10)+')')),h('div',{class:'muted',style:'margin-top:6px'},d.res.checked+' comprobados · '+d.res.still_up+' siguen publicados'+(d.res.errors?' · '+d.res.errors+' sin respuesta (vuelve a probar)':'')+(d.res.skipped?' · '+d.res.skipped+' sin comprobar por tiempo':'')+(d.res.stopped?' · '+d.res.stopped:''))):null,
    h('div',{class:'acts'},h('button',{type:'button',onclick:closeModal},'Cerrar'),h('button',{type:'button',class:'btn-acc',disabled:d.busy||!n,onclick:run},d.busy?'Comprobando…':'🔎 Buscar retirados'))].filter(Boolean))};
  draw();openModal(h('div',{class:'dlg',style:'width:min(560px,100%)'},h('h2',null,'Buscar vídeos retirados ahora',h('button',{type:'button',onclick:closeModal,'aria-label':'Cerrar'},'✕')),body))}

/* ---------- Apelaciones ----------
   Vídeos que Instagram ha retirado (últimos 30 días) con la apelación que prepara la IA: una tarea programada de Claude
   mira el vídeo y sus instrucciones y guarda el veredicto, el motivo a elegir y el texto (función appeal-queue).
   Quien apela solo copia el texto y marca «Ya he apelado»; si Instagram devuelve el vídeo, la revisión diaria lo pasa sola a «Devuelto». */
const TDV={f:'todo'};const AP_COL={'Lista':'#20c933','No recomendable':'#f82b60','Apelado':'#2d7ff9','Devuelto':'#20c933','Rechazado':'#444444','Preparando':'#fcb400','Escalar a Arnau':'#ff6f2c'};
const AP_VCOL={'Apelable':'#20c933','Dudoso':'#fcb400','No recomendable':'#f82b60'};
const apChip=(t,c)=>h('span',{class:'chip',style:'background:'+c+';color:'+ink(c)},t);
/* «Dudoso» sin apelar todavía no es una apelación lista: se enseña como «Escalar a Arnau» (solo presentación; el estado guardado no cambia) */
const apEsc=v=>v.appeal_verdict==='Dudoso'&&!!v.appeal_text&&(!v.appeal_status||v.appeal_status==='Lista');
const apSt=v=>apEsc(v)?'Escalar a Arnau':(v.appeal_status||(v.appeal_text?'Lista':'Preparando'));
function apSet(v,st){const cur=S.d.variations.get(v.id)||v;const back=st==='Devuelto'&&cur.removed==='Removed by IG';
  /* devuelto: el vídeo vuelve a estar publicado, así que sale de Videos Taken Down (queda en «Resueltos») */
  const nx={...cur,appeal_status:st,appeal_done_at:cur.appeal_done_at||today(),...(back?{removed:'Not Removed',restored_at:today(),last_removal_date:cur.removal_date||null,removal_date:null,views_miss:0}:{})};if(back)delete nx.removed_auto;
  put('variations',v.id,nx);toast(st==='Apelado'?'Marcado como apelado':back?'Devuelto: sale de Videos Taken Down':'Estado: '+st);closeModal();rerender()}
/* no lo tiró Instagram: lo archivamos o borramos nosotros → «Removed by us» (sale de la cola de apelaciones) */
function apOurs(v){const cur=S.d.variations.get(v.id)||v;put('variations',v.id,{...cur,removed:'Removed by us'});toast('Marcado como retirado por nosotros');closeModal();rerender()}
function apDlg(v0){const v=S.d.variations.get(v0.id)||v0;const st=apSt(v);const ready=!!v.appeal_text;const bad=v.appeal_verdict==='No recomendable';const dud=v.appeal_verdict==='Dudoso';const esc=apEsc(v);
  const box=(t,n)=>h('div',{style:'margin:10px 0'},h('div',{style:'font-size:11px;letter-spacing:.06em;font-weight:700;margin-bottom:4px'},t),n);
  const txt=ready&&!bad?h('textarea',{rows:7,readonly:true,'aria-label':'Texto de apelación',style:'width:100%'},v.appeal_text):null;
  openModal(h('div',{class:'dlg',style:'width:min(680px,100%)'},h('h2',null,h('span',null,'Apelar · '+String(v.name||'').replace(/^Variation-/,'')),h('button',{type:'button',onclick:closeModal,'aria-label':'Cerrar'},'✕')),
    h('div',{class:'row',style:'gap:8px;flex-wrap:wrap;align-items:center'},apChip(st,AP_COL[st]||'#888'),v.appeal_verdict?apChip(v.appeal_verdict,AP_VCOL[v.appeal_verdict]||'#888'):null,arr(v.accounts).map(l=>accChip(l)),h('span',{class:'muted'},'Retirado el '+(v.removal_date||'—')),
      varHas(v)?h('button',{type:'button',class:'plain',onclick:()=>playVar(v)},'▶ Ver vídeo'):null,v.ig_link?h('a',{href:v.ig_link,target:'_blank',rel:'noopener'},'Link del post ↗'):null),
    !ready?h('div',{class:'hint',style:'margin-top:12px'},'⏳ La IA todavía no ha preparado esta apelación. Se revisa cada hora: mira el vídeo y sus instrucciones y escribe un texto específico. Vuelve en un rato.'):null,
    esc?h('div',{class:'hint',role:'alert',style:'margin-top:12px;border-left:4px solid #ff6f2c;padding-left:10px;font-weight:600'},'ESCALAR A ARNAU ANTES DE APELAR. Requiere revisión humana del vídeo completo con audio. El texto de abajo es un borrador, no una apelación lista.'):null,
    ready?box('QUÉ HA VISTO LA IA EN EL VÍDEO',h('div',{style:'white-space:pre-wrap'},v.appeal_analysis||'—')):null,
    ready&&bad?h('div',{class:'hint',role:'alert',style:'color:var(--danger)'},'La IA no recomienda apelar este vídeo: apelar contenido que sí incumple puede perjudicar a la cuenta. Coméntalo con Arnau antes de hacer nada.'):null,
    ready&&!bad?box(dud?'MOTIVO PROPUESTO (pendiente del visto bueno de Arnau)':'1 · MOTIVO A ELEGIR EN INSTAGRAM',h('div',{style:'font-weight:600'},v.appeal_reason||'—')):null,
    ready&&!bad?box(dud?(esc?'BORRADOR · NO ENVIAR sin el visto bueno de Arnau':'TEXTO DEL BORRADOR (registro)'):'2 · TEXTO PARA PEGAR',h('div',null,txt,dud?null:h('button',{type:'button',class:'btn-acc',style:'margin-top:6px',onclick:()=>copyText(v.appeal_text,'Texto copiado')},'📋 Copiar texto'))):null,
    v.instructions?h('details',{style:'margin-top:8px'},h('summary',null,'Ver instrucciones del vídeo'),h('div',{style:'white-space:pre-wrap;font-size:12px;margin-top:6px'},v.instructions)):null,
    h('div',{class:'acts'},h('span',{style:'display:flex;gap:8px;flex-wrap:wrap'},h('button',{type:'button',onclick:closeModal},'Cerrar'),v.removed==='Removed by IG'&&st!=='Apelado'?h('button',{type:'button',title:'El vídeo no lo tiró Instagram: lo archivamos o lo borramos nosotros',onclick:()=>apOurs(v)},'Lo archivamos nosotros'):null),h('span',{style:'display:flex;gap:8px;flex-wrap:wrap'},
      st==='Apelado'?h('button',{type:'button',onclick:()=>apSet(v,'Rechazado')},'Instagram la ha rechazado'):null,
      st==='Apelado'?h('button',{type:'button',class:'rv-ok',onclick:()=>apSet(v,'Devuelto')},'✓ Me lo han devuelto'):null,
      ready&&!bad&&st!=='Apelado'&&st!=='Devuelto'?h('button',{type:'button',class:esc?'':'btn-acc',title:esc?'Solo si Arnau dio el visto bueno y la apelación ya está enviada en Instagram':null,onclick:()=>apSet(v,'Apelado')},esc?'✓ Ya he apelado (con visto bueno de Arnau)':'✓ Ya he apelado'):null))))}
function appealsView(root){if(!canPost()){root.append(h('div',{class:'empty'},'Sin acceso.'));return}
  const from=iso(addDays(new Date(),-30));const closed=v=>['Devuelto','Rechazado'].includes(v.appeal_status);
  const isAp=v=>v.platform==='Instagram'&&((v.removed==='Removed by IG'&&v.removal_date&&v.removal_date>=from)||(v.appeal_status&&v.removed!=='Removed by us'&&(v.appeal_done_at||'')>=from));const all=rows('variations').filter(isAp);const hist=rows('variations').filter(v=>v.removed==='Removed by IG'||isAp(v));
  const F={todo:['Por apelar',v=>!closed(v)&&v.appeal_status!=='Apelado'],apelado:['Apelados',v=>v.appeal_status==='Apelado'],fin:['Resueltos',closed],all:['Histórico',()=>true]};
  const L=(TDV.f==='all'?hist:all).filter(F[TDV.f][1]).sort((a,b)=>String(b.removal_date||'').localeCompare(String(a.removal_date||''))||String(b.posted||'').localeCompare(String(a.posted||'')));
  const won=all.filter(v=>v.appeal_status==='Devuelto').length,lost=all.filter(v=>v.appeal_status==='Rechazado').length;
  root.append(h('div',{class:'row',style:'gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px'},
    Object.entries(F).map(([k,[l,fn]])=>h('button',{type:'button',class:TDV.f===k?'btn-acc':'','aria-pressed':String(TDV.f===k),onclick:()=>{TDV.f=k;rerender()}},l+' · '+(k==='all'?hist:all).filter(fn).length)),
    h('span',{style:'flex:1'}),h('span',{class:'muted',style:'font-size:12px'},'Últimos 30 días · devueltos '+won+' · rechazados '+lost),
    S.sb?h('button',{type:'button',class:'fbtn',onclick:tdCheckDlg},'🔎 Buscar retirados ahora'):null));
  root.append(h('div',{class:'hint',style:'margin-bottom:10px'},'Si acaban de tirar un vídeo y no sale aquí, pulsa «Buscar retirados ahora» y elige la cuenta. La IA prepara cada apelación en menos de una hora.'));
  if(!L.length){root.append(h('div',{class:'empty'},TDV.f==='todo'?'No hay vídeos pendientes de apelar. 🎉':'Nada en esta lista.'));return}
  const mn=v=>(S.d.models.get(v.model)||{}).name||'';
  root.append(h('div',{style:'overflow:auto'},h('table',{class:'simple',style:'min-width:860px;width:100%'},h('thead',null,h('tr',null,['Vídeo','Variación','Cuenta','Publicado','Retirado','Views','IA','Estado',''].map(x=>h('th',null,x)))),
    h('tbody',null,L.map(v=>{const st=apSt(v);return h('tr',null,
      h('td',null,varHas(v)?h('button',{type:'button',class:'plain vprev',onclick:()=>playVar(v),'aria-label':'Ver vídeo de '+(v.name||'')},thumb(v)):h('span',{class:'muted'},'—')),
      h('td',null,h('b',null,String(v.name||'').replace(/^Variation-/,'')),v.trial_reels?h('span',{class:'chip g',style:'margin-left:6px'},'Trial'):null,h('div',{class:'muted',style:'font-size:12px'},mn(v))),
      h('td',null,arr(v.accounts).map(l=>accChip(l))),h('td',null,String(v.posted||'—').slice(0,10)),h('td',null,v.removal_date||'—'),h('td',null,v.views!=null?Number(v.views).toLocaleString('es-ES'):'—'),
      h('td',null,v.appeal_verdict?apChip(v.appeal_verdict,AP_VCOL[v.appeal_verdict]||'#888'):h('span',{class:'muted'},'—')),h('td',null,apChip(st,AP_COL[st]||'#888')),
      h('td',null,h('button',{type:'button',class:st==='Lista'?'btn-acc':'',onclick:()=>apDlg(v)},st==='Lista'?'Apelar':st==='Preparando'||st==='Escalar a Arnau'?'Ver':'Abrir')))})))))}
